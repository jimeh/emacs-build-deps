import { beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { formatManifest } from "../src/manifest.ts";
import { platforms } from "../src/recipe.ts";
import { publish } from "../src/publish.ts";
import { checksumFile } from "../src/release.ts";
import {
  archiveText,
  FakeGitHub,
  makeManifest,
  makeRecipe,
  temporaryDirectory,
  writeFiles,
} from "./helpers.ts";

const a = makeRecipe("a");
const b = makeRecipe("b", { runtimeDependencies: ["a"] });
const manifests = {
  a: makeManifest(a),
  b: makeManifest(b, { dependencies: [makeManifest(a)] }),
};

let dist: string;
let github: FakeGitHub;
let output: string[];

/** The files of a release, by name. */
function filesOf(name: "a" | "b"): Record<string, string> {
  const manifest = manifests[name];
  const text = formatManifest(manifest);
  return {
    "manifest.json": text,
    SHA256SUMS: checksumFile(manifest, text),
    [manifest.source.file]: `source of ${name}`,
    ...Object.fromEntries(
      platforms.map((platform) => [
        `${manifest.tag}-${platform}.tar.xz`,
        archiveText(manifest.tag, platform),
      ]),
    ),
  };
}

beforeEach(async () => {
  dist = await temporaryDirectory();
  github = new FakeGitHub();
  output = [];
  await writeFiles(join(dist, "a-1.0-r1"), filesOf("a"));
  await writeFiles(join(dist, "b-1.0-r1"), filesOf("b"));
  await Bun.write(join(dist, "set.json"), JSON.stringify({ tags: ["a-1.0-r1", "b-1.0-r1"] }));
});

function run(dryRun = false): Promise<void> {
  const log = (message: string) => output.push(message);
  return publish({ github, directory: dist, dryRun, log });
}

test("publishes in order, and an identical second run changes nothing", async () => {
  await run();
  expect(github.releases.map((r) => [r.tag_name, r.draft, r.assets.length])).toEqual([
    ["a-1.0-r1", false, 5],
    ["b-1.0-r1", false, 5],
  ]);
  expect(output).toEqual(["published a-1.0-r1", "published b-1.0-r1"]);

  const writes = github.writes.length;
  await run();
  expect(github.writes).toHaveLength(writes);
  expect(output.slice(2)).toEqual([
    "a-1.0-r1 is already published with these files",
    "b-1.0-r1 is already published with these files",
  ]);
});

test("a dry run on another commit reports what a real run refuses", async () => {
  github.main = "c".repeat(40);
  await run(true);
  // b needs a, which only this run would publish.
  expect(output).toEqual([
    expect.stringContaining("nothing is written"),
    expect.stringContaining(`a-1.0-r1 is from ${"a".repeat(40)}`),
    expect.stringContaining("would publish a-1.0-r1 with SHA256SUMS, "),
    expect.stringContaining("b-1.0-r1 is from"),
    expect.stringContaining("would publish b-1.0-r1"),
  ]);
  await expect(run()).rejects.toThrow("but main is at cccc");
  expect(github.writes).toEqual([]);
});

test("does not publish a build of uncommitted changes", async () => {
  const manifest = makeManifest(a, { buildCommit: `${"b".repeat(40)}-dirty` });
  const text = formatManifest(manifest);
  await writeFiles(join(dist, "a-1.0-r1"), {
    "manifest.json": text,
    SHA256SUMS: checksumFile(manifest, text),
  });
  const problem = `a-1.0-r1 has uncommitted changes from ${"b".repeat(40)}-dirty`;
  await run(true);
  expect(output).toContainEqual(expect.stringContaining(problem));
  await expect(run()).rejects.toThrow(problem);
  expect(github.writes).toEqual([]);
});

test("a dry run does not look for drafts", async () => {
  github.listReleases = async () => {
    throw new Error("listed the releases");
  };
  await run(true);
  expect(output.at(-1)).toContain("would publish b-1.0-r1");
  await expect(run()).rejects.toThrow("listed the releases");
});

test("does not publish what needs an unpublished release", async () => {
  await Bun.write(join(dist, "set.json"), JSON.stringify({ tags: ["b-1.0-r1"] }));
  for (const dryRun of [true, false]) {
    await expect(run(dryRun)).rejects.toThrow("b-1.0-r1 needs a-1.0-r1, which is not published");
  }
  expect(github.writes).toEqual([]);
});

test("does not publish what was built against another archive", async () => {
  const changed = structuredClone(manifests.a);
  changed.platforms["macos-arm64"]!.archive.sha256 = "0".repeat(64);
  const manifest = makeManifest(b, { dependencies: [changed] });
  const text = formatManifest(manifest);
  await writeFiles(join(dist, "b-1.0-r1"), {
    "manifest.json": text,
    SHA256SUMS: checksumFile(manifest, text),
  });
  await expect(run()).rejects.toThrow("b-1.0-r1 was built against another archive of a-1.0-r1");
});

test("continues after an upload that was cut off", async () => {
  const upload = github.upload.bind(github);
  github.upload = async (release, name, file) => {
    await upload(release, name, file);
    if (!name.endsWith("x86_64.tar.xz")) return;
    const asset = github.releases[0]!.assets.at(-1)!;
    asset.state = "starter";
    throw new Error("connection lost");
  };
  await run().catch((error: Error) => output.push(error.message));
  expect(output).toEqual(["connection lost"]);
  expect(github.releases).toMatchObject([{ draft: true }]);

  github.upload = upload;
  await run();
  expect(github.releases).toMatchObject([
    { tag_name: "a-1.0-r1", draft: false },
    { tag_name: "b-1.0-r1", draft: false },
  ]);
});

test("does not publish assets that GitHub received damaged", async () => {
  const upload = github.upload.bind(github);
  github.upload = async (release, name, file) => {
    await upload(release, name, file);
    github.releases[0]!.assets.at(-1)!.digest = "sha256:0";
  };
  await expect(run()).rejects.toThrow("has the digest sha256:0");
  expect(github.releases).toMatchObject([{ draft: true }]);
});

test("does not publish when main moves during the upload", async () => {
  const upload = github.upload.bind(github);
  github.upload = async (...args) => {
    await upload(...args);
    github.main = "c".repeat(40);
  };
  await expect(run()).rejects.toThrow("a-1.0-r1 is from");
  expect(github.releases).toMatchObject([{ draft: true }]);
});

test.each<[string, () => void, string]>([
  [
    "a tag without a release",
    () => github.tags.set("a-1.0-r1", github.main),
    "a-1.0-r1 has a tag, but no published release",
  ],
  [
    "two drafts",
    () => {
      github.addRelease("a-1.0-r1", {}, { draft: true });
      github.addRelease("a-1.0-r1", {}, { draft: true });
    },
    "a-1.0-r1 has more than one draft",
  ],
  [
    "a release with other files",
    () => github.addRelease("a-1.0-r1", { ...filesOf("a"), SHA256SUMS: "other" }),
    "a-1.0-r1 is already published, but SHA256SUMS has the digest",
  ],
  [
    "a release that is not immutable",
    () => github.addRelease("a-1.0-r1", filesOf("a"), { immutable: false }),
    "a-1.0-r1 is published, but not immutable",
  ],
  [
    "a tag at another commit",
    () => {
      github.addRelease("a-1.0-r1", filesOf("a"));
      github.tags.set("a-1.0-r1", "c".repeat(40));
    },
    `a-1.0-r1 is published, but its tag is at ${"c".repeat(40)}`,
  ],
])("stops at %s", async (_, prepare, message) => {
  prepare();
  await expect(run()).rejects.toThrow(message);
  expect(github.writes).toEqual([]);
});

test("stops after the first release if the repository allows changes", async () => {
  github.immutableReleases = false;
  await expect(run()).rejects.toThrow("a-1.0-r1 is published, but not immutable");
  expect(github.releases).toHaveLength(1);
});
