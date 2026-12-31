import { beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { assemble, writeBuildSet } from "../src/assemble.ts";
import { listFiles } from "../src/files.ts";
import { formatManifest, type Manifest } from "../src/manifest.ts";
import { inOrder } from "../src/graph.ts";
import { publish } from "../src/publish.ts";
import { type Platform, platforms, recipeDigests, type Registry } from "../src/recipe.ts";
import type { Package } from "../src/resolve.ts";
import {
  archiveText,
  FakeGitHub,
  makeManifest,
  makeRecipe,
  temporaryDirectory,
  writeFiles,
} from "./helpers.ts";

const deploymentTargets = { "macos-arm64": "12.0", "macos-x86_64": "12.0" };
const commit = "b".repeat(40);
const recipes: Registry = {
  a: makeRecipe("a"),
  b: makeRecipe("b", { runtimeDependencies: ["a"] }),
};
let root: string;

beforeEach(async () => {
  root = await temporaryDirectory();
  await writeFiles(root, { "recipes/a/recipe.ts": "a", "recipes/b/recipe.ts": "b" });
});

/** Writes the output of a build job, where a 1.0 can already be published. */
async function build(
  platform: Platform,
  options: { state?: Package["state"]; xcode?: string; registry?: Registry } = {},
): Promise<void> {
  const state = options.state ?? "built";
  const packages: Package[] = [];
  const dependencies: Manifest[] = [];
  const { registry = recipes } = options;
  for (const recipe of inOrder(registry, Object.keys(registry))) {
    const isPublished = recipe.name === "a" && recipe.version === "1.0" && state === "published";
    const manifest = makeManifest(recipe, {
      platforms: isPublished ? platforms : [platform],
      dependencies,
      recipe: await recipeDigests(recipe, join(root, "recipes", recipe.name)),
      ...(options.xcode ? { xcode: options.xcode } : {}),
    });
    dependencies.push(manifest);
    const directory = join(root, "store", platform, manifest.tag);
    await writeFiles(directory, {
      "manifest.json": formatManifest(manifest),
      [manifest.platforms[platform]!.archive.file]: archiveText(manifest.tag, platform),
      ...(isPublished ? {} : { [manifest.source.file]: `source of ${recipe.name}` }),
    });
    packages.push({
      recipe,
      state: isPublished ? "published" : "built",
      manifest,
      directory,
    });
  }
  await writeBuildSet(packages, root, join(root, "out", platform), platform, "12.0");
}

async function run(changes: Partial<Parameters<typeof assemble>[0]> = {}): Promise<string[]> {
  const output = join(root, "dist");
  await assemble({
    registry: recipes,
    root,
    builds: join(root, "out"),
    output,
    commit,
    deploymentTargets,
    ...changes,
  });
  return listFiles(output);
}

test("merges the platforms into complete releases", async () => {
  await build("macos-arm64");
  await build("macos-x86_64");
  expect(await run()).toEqual([
    ...["a", "b"].flatMap((name) => [
      `${name}-1.0-r1/SHA256SUMS`,
      `${name}-1.0-r1/${name}-1.0-r1-macos-arm64.tar.xz`,
      `${name}-1.0-r1/${name}-1.0-r1-macos-x86_64.tar.xz`,
      `${name}-1.0-r1/${name}-1.0.tar.xz`,
      `${name}-1.0-r1/manifest.json`,
    ]),
    "new-archives.sha256",
    "set.json",
  ]);
  const dist = join(root, "dist");
  expect(await Bun.file(join(dist, "set.json")).json()).toEqual({
    tags: ["a-1.0-r1", "b-1.0-r1"],
  });
  const manifest = await Bun.file(join(dist, "b-1.0-r1/manifest.json")).json();
  expect(manifest.commit).toBe(commit);
  expect(Object.keys(manifest.platforms)).toEqual([...platforms]);
});

test("a published release keeps its manifest and is not attested again", async () => {
  await build("macos-arm64", { state: "published" });
  await build("macos-x86_64", { state: "published" });
  const files = await run();
  expect(files).toContain("a-1.0-r1/a-1.0-r1-macos-x86_64.tar.xz");
  expect(files).not.toContain("a-1.0-r1/a-1.0.tar.xz");
  const dist = join(root, "dist");
  const manifest = await Bun.file(join(dist, "a-1.0-r1/manifest.json")).json();
  expect(manifest.commit).not.toBe(commit);
  const archives = await Bun.file(join(dist, "new-archives.sha256")).text();
  expect(archives).toContain("b-1.0-r1-macos-arm64.tar.xz");
  expect(archives).not.toContain("a-1.0-r1");
});

test("one version of a package can be published while another one is new", async () => {
  const registry = { a: [makeRecipe("a"), makeRecipe("a", { version: "2.0" })] };
  for (const platform of platforms) await build(platform, { state: "published", registry });
  expect(await run({ registry })).toEqual([
    "a-1.0-r1/SHA256SUMS",
    "a-1.0-r1/a-1.0-r1-macos-arm64.tar.xz",
    "a-1.0-r1/a-1.0-r1-macos-x86_64.tar.xz",
    "a-1.0-r1/manifest.json",
    "a-2.0-r1/SHA256SUMS",
    "a-2.0-r1/a-2.0-r1-macos-arm64.tar.xz",
    "a-2.0-r1/a-2.0-r1-macos-x86_64.tar.xz",
    "a-2.0-r1/a-2.0.tar.xz",
    "a-2.0-r1/manifest.json",
    "new-archives.sha256",
    "set.json",
  ]);

  const directory = join(root, "dist");
  const github = new FakeGitHub();
  const files = await listFiles(join(directory, "a-1.0-r1"));
  github.addRelease("a-1.0-r1", {
    "a-1.0.tar.xz": "source of a",
    ...Object.fromEntries(
      await Promise.all(
        files.map(async (file) => [file, await Bun.file(join(directory, "a-1.0-r1", file)).text()]),
      ),
    ),
  });
  github.main = commit;
  const output: string[] = [];
  await publish({ github, directory, dryRun: false, log: (message) => output.push(message) });
  expect(output).toEqual(["a-1.0-r1 is already published with these files", "published a-2.0-r1"]);
});

test("the platforms must agree on what is published", async () => {
  await build("macos-arm64", { state: "published" });
  await build("macos-x86_64");
  await expect(run()).rejects.toThrow("the platforms do not agree on a-1.0-r1");
});

test("the platforms must use the same Xcode", async () => {
  await build("macos-arm64");
  await build("macos-x86_64", { xcode: "27.0" });
  await expect(run()).rejects.toThrow("a-1.0-r1: the platforms used Xcode");
});

test("both platforms must be there", async () => {
  await build("macos-arm64");
  await expect(run()).rejects.toThrow("macos-x86_64");
});

test("the builds must be of the current revision", async () => {
  await build("macos-arm64");
  await build("macos-x86_64");
  const registry = { ...recipes, a: makeRecipe("a", { revision: 2 }) };
  await expect(run({ registry })).rejects.toThrow(
    "the builds have a-1.0-r1, but the recipe is a-1.0-r2",
  );
});

test("the builds must be from the current recipe", async () => {
  await build("macos-arm64");
  await build("macos-x86_64");
  const registry = { ...recipes, a: makeRecipe("a", { headers: ["other.h"] }) };
  await expect(run({ registry })).rejects.toThrow("the builds of a-1.0-r1 are from another recipe");
  await writeFiles(root, { "recipes/a/recipe.ts": "changed" });
  await expect(run()).rejects.toThrow("the builds of a-1.0-r1 are from another recipe");
});

test("a published release only needs the same data of the recipe", async () => {
  await build("macos-arm64", { state: "published" });
  await build("macos-x86_64", { state: "published" });
  await writeFiles(root, { "recipes/a/recipe.ts": "a comment" });
  await run();
  const registry = { ...recipes, a: makeRecipe("a", { headers: ["other.h"] }) };
  await expect(run({ registry })).rejects.toThrow("the builds of a-1.0-r1 are from another recipe");
});

test("the builds must have the configured deployment target", async () => {
  await build("macos-arm64");
  await build("macos-x86_64");
  await expect(
    run({ deploymentTargets: { ...deploymentTargets, "macos-x86_64": "13.0" } }),
  ).rejects.toThrow("a-1.0-r1 has the deployment target 12.0 for macos-x86_64, not 13.0");
});
