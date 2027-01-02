import { beforeEach, expect, test } from "bun:test";
import { chmod, cp, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { sha256 } from "../src/files.ts";
import { formatManifest, type Manifest } from "../src/manifest.ts";
import { recipesOf } from "../src/graph.ts";
import { type Recipe, recipeDigests, releaseTag } from "../src/recipe.ts";
import { checksumFile } from "../src/release.ts";
import { type Builder, type Package, resolve } from "../src/resolve.ts";
import { addEntry, buildCodeFiles, pruneStore } from "../src/store.ts";
import {
  archiveText,
  FakeGitHub,
  makeManifest,
  makeRecipe,
  temporaryDirectory,
  writeFiles,
} from "./helpers.ts";

const platform = "macos-arm64";
let root: string;
let github: FakeGitHub;
let built: string[];
let warnings: string[];
let sdk: string;
/** Each build gives another archive, as real ones can. */
let archiveContent: () => string;
let registry: Record<string, Recipe | Recipe[]>;

beforeEach(async () => {
  root = await temporaryDirectory();
  await writeFiles(root, {
    "recipes/a/recipe.ts": "a",
    "recipes/b/recipe.ts": "b",
    "src/build/build.ts": 'import { parse } from "../manifest.ts";\nparse();',
    "src/manifest.ts": "manifest",
  });
  github = new FakeGitHub();
  built = [];
  warnings = [];
  sdk = "26.5";
  archiveContent = () => crypto.randomUUID();
  registry = {
    a: makeRecipe("a"),
    b: makeRecipe("b", { runtimeDependencies: ["a"] }),
  };
});

/** Writes what a build of the recipe leaves in its work directory. */
async function finishBuild(
  recipe: Recipe,
  work: string,
  content: string,
  key: string,
  dependencies: readonly Manifest[] = [],
): Promise<string> {
  const manifest = makeManifest(recipe, { platforms: [platform], key, dependencies });
  const { archive } = manifest.platforms[platform]!;
  archive.sha256 = sha256(content);
  const finished = join(work, "finished");
  await writeFiles(finished, {
    "manifest.json": formatManifest(manifest),
    [archive.file]: content,
    [manifest.source.file]: `source of ${recipe.name}`,
  });
  return finished;
}

const builder: Builder = {
  environment: async () => ({
    compiler: "clang",
    xcode: "26.6",
    sdk,
    hostTools: {},
  }),
  build: async ({ recipe, inputs, key, work }) => {
    built.push(recipe.name);
    return finishBuild(
      recipe,
      work,
      archiveContent(),
      key,
      inputs.map(({ manifest }) => manifest),
    );
  },
};

function run(names = Object.keys(registry)): Promise<Package[]> {
  return resolve({
    registry,
    names,
    platform,
    deploymentTarget: "12.0",
    root,
    cache: join(root, ".build"),
    github,
    builder,
    warn: (message) => warnings.push(message),
  });
}

async function states(names?: string[]): Promise<string[]> {
  const packages = await run(names);
  return packages.map(({ recipe, state }) => `${recipe.name} ${state}`);
}

/** Publishes a package as it is in the registry now, or its oldest version. */
async function publishRelease(name: string, immutable = true): Promise<void> {
  const recipe = recipesOf(registry, name)[0]!;
  const manifest = makeManifest(recipe, {
    recipe: await recipeDigests(recipe, join(root, "recipes", name)),
  });
  const text = formatManifest(manifest);
  github.addRelease(
    manifest.tag,
    {
      "manifest.json": text,
      SHA256SUMS: checksumFile(manifest, text),
      [manifest.source.file]: `source of ${name}`,
      ...Object.fromEntries(
        recipe.platforms.map((p) => [`${manifest.tag}-${p}.tar.xz`, archiveText(manifest.tag, p)]),
      ),
    },
    { immutable },
  );
}

test("an unchanged second run builds nothing", async () => {
  expect(await states()).toEqual(["a built", "b built"]);
  expect(await states()).toEqual(["a reused", "b reused"]);
  expect(built).toEqual(["a", "b"]);
  expect(github.lookups).toHaveLength(4);
});

test("named packages bring only their dependencies", async () => {
  expect(await states(["a"])).toEqual(["a built"]);
});

test("a change of one package also rebuilds its dependents", async () => {
  await run();
  await writeFiles(root, { "recipes/a/recipe.ts": "changed" });
  expect(await states()).toEqual(["a built", "b built"]);
  await writeFiles(root, { "recipes/b/recipe.ts": "changed" });
  expect(await states()).toEqual(["a reused", "b built"]);
});

test.each(["src/build/build.ts", "src/manifest.ts"])(
  "a change of %s rebuilds everything that is not published",
  async (file) => {
    await publishRelease("a");
    await run();
    await writeFiles(root, { [file]: "changed" });
    expect(await states()).toEqual(["a published", "b built"]);
  },
);

test("the code of a build is what its entry point imports", async () => {
  const files = await buildCodeFiles(join(import.meta.dir, ".."));
  expect(files).toContain("src/build/macos/macho.ts");
  expect(files).toContain("src/build/macos/archives.ts");
  expect(files).toContain("src/build/macos/cxx.ts");
  expect(files).toContain("src/files.ts");
  expect(files).toContain("src/versions.ts");
  // Only a type comes from here.
  expect(files).not.toContain("src/resolve.ts");
  expect(files).not.toContain("src/publish.ts");
  expect(files).not.toContain("src/set.ts");
});

test("another release of a dependency rebuilds the dependent, even with the same archive", async () => {
  archiveContent = () => "always the same";
  await run();
  registry["a"] = makeRecipe("a", { revision: 2 });
  const [, b] = await run();
  expect(built).toEqual(["a", "b", "a", "b"]);
  expect(b!.manifest.platforms[platform]!.dependencies).toMatchObject([{ tag: "a-1.0-r2" }]);
});

test("another SDK rebuilds everything that is not published", async () => {
  await publishRelease("a");
  await run();
  sdk = "27.0";
  expect(await states()).toEqual(["a published", "b built"]);
});

test.each<[string, (entry: string, archive: string) => Promise<unknown>]>([
  ["another archive", (entry, archive) => Bun.write(join(entry, archive), "damaged")],
  ["no manifest", (entry) => rm(join(entry, "manifest.json"))],
  [
    "the build of another key",
    async (entry) => {
      sdk = "27.0";
      const [other] = await run(["a"]);
      sdk = "26.5";
      await rm(entry, { recursive: true });
      await cp(other!.directory, entry, { recursive: true });
    },
  ],
])("an entry of the store with %s is built again", async (_, damage) => {
  const [a] = await run(["a"]);
  await damage(a!.directory, a!.manifest.platforms[platform]!.archive.file);
  expect(await states(["a"])).toEqual(["a built"]);
  expect(await states(["a"])).toEqual(["a reused"]);
});

test("the first of two builds with the same key stays", async () => {
  const key = sha256("key");
  const entry = join(root, "store/a-key");
  const [first, second] = await Promise.all(
    ["first", "second"].map((text) => finishBuild(makeRecipe("a"), join(root, text), text, key)),
  );
  await mkdir(join(root, "store"));
  const stored = await addEntry(first!, entry, key, platform, root);
  expect(await addEntry(second!, entry, key, platform, root)).toEqual(stored);
  expect(stored.platforms[platform]!.archive.sha256).toBe(sha256("first"));
});

test("an entry leaves the store as a whole before it is deleted", async () => {
  const [store, trash] = [join(root, "store"), join(root, "trash")];
  await writeFiles(root, { "store/a-key/locked/file": "", "trash/other": "" });
  // The file in it cannot be deleted, so the deletion stops in the middle.
  await chmod(join(store, "a-key/locked"), 0o500);
  try {
    await expect(pruneStore(store, new Set(), trash)).rejects.toThrow();
    expect(await readdir(store)).toEqual([]);
  } finally {
    for await (const file of new Bun.Glob("**/locked").scan({ cwd: root, onlyFiles: false })) {
      await chmod(join(root, file), 0o700);
    }
  }
});

test("a published package is used and never built", async () => {
  await publishRelease("a");
  const [a, b] = await run();
  expect(built).toEqual(["b"]);
  expect(a!.state).toBe("published");
  const { archive } = a!.manifest.platforms[platform]!;
  expect(await Bun.file(join(a!.directory, archive.file)).text()).toBe(
    archiveText(releaseTag(makeRecipe("a")), platform),
  );
  expect(b!.manifest.platforms[platform]!.dependencies).toMatchObject([
    { tag: "a-1.0-r1", archiveSha256: archive.sha256 },
  ]);
});

test("the versions of a package are published and built independently", async () => {
  registry["a"] = [makeRecipe("a", { version: "2.0" }), makeRecipe("a")];
  delete registry["b"];
  await publishRelease("a");
  const releases = async () =>
    (await run()).map(({ manifest, state }) => `${manifest.tag} ${state}`);
  expect(await releases()).toEqual(["a-1.0-r1 published", "a-2.0-r1 built"]);
  expect(await releases()).toEqual(["a-1.0-r1 published", "a-2.0-r1 reused"]);
});

test("a failed request is not taken for a missing release", async () => {
  github.publishedRelease = async () => {
    throw new Error("status 500");
  };
  await expect(run()).rejects.toThrow("status 500");
  expect(built).toEqual([]);
});

test("a changed recipe of a published package needs a new revision", async () => {
  await publishRelease("a");
  registry["a"] = makeRecipe("a", { headers: ["other.h"] });
  await expect(run()).rejects.toThrow("Raise the revision in recipes/a/recipe.ts");
});

test("a changed patch of a published package needs a new revision", async () => {
  await writeFiles(root, { "recipes/a/fix.patch": "1" });
  registry["a"] = makeRecipe("a", { patches: ["fix.patch"] });
  await publishRelease("a");
  await writeFiles(root, { "recipes/a/fix.patch": "2" });
  await expect(run()).rejects.toThrow("Raise the revision");
});

test("other changes in the recipe of a published package only warn", async () => {
  await publishRelease("a");
  await writeFiles(root, { "recipes/a/recipe.ts": "a comment" });
  expect(await states(["a"])).toEqual(["a published"]);
  expect(warnings).toEqual([expect.stringContaining("a: the files of")]);
});

test("a published release must be immutable", async () => {
  await publishRelease("a", false);
  await expect(run()).rejects.toThrow("a-1.0-r1 is published, but not immutable");
});

test("a published release must have the files of its manifest", async () => {
  await publishRelease("a");
  const { assets } = github.releases[0]!;
  const archive = assets.find(({ name }) => name.includes(platform))!;
  archive.digest = `sha256:${"0".repeat(64)}`;
  await expect(run()).rejects.toThrow(`${archive.name} has the digest`);
});
