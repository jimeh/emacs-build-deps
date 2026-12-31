import { beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { TemporaryError } from "../src/github.ts";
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
let waits: number[];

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
  waits = [];
  await writeFiles(join(dist, "a-1.0-r1"), filesOf("a"));
  await writeFiles(join(dist, "b-1.0-r1"), filesOf("b"));
  await Bun.write(join(dist, "set.json"), JSON.stringify({ tags: ["a-1.0-r1", "b-1.0-r1"] }));
});

function run(dryRun = false): Promise<void> {
  const log = (message: string) => output.push(message);
  const wait = async (milliseconds: number) => void waits.push(milliseconds);
  return publish({ github, directory: dist, dryRun, log, wait });
}

/** Lets GitHub create the tag, but not publish the draft, as it once did. */
function breakPublish(times: number): void {
  const original = github.publish.bind(github);
  github.publish = async (id) => {
    if (times-- <= 0) return original(id);
    const { tag_name, target_commitish } = github.releases.find((r) => r.id === id)!;
    github.tags.set(tag_name, target_commitish);
    throw new TemporaryError("status 500");
  };
}

/** The writes of a run without any failure. */
async function writesWithoutFailure(): Promise<string[]> {
  await run();
  const { writes } = github;
  github = new FakeGitHub();
  output = [];
  return writes;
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
    { tag_name: "a-1.0-r1", draft: true },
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

test("does not publish when the tag appears at another commit during the upload", async () => {
  const upload = github.upload.bind(github);
  github.upload = async (...args) => {
    await upload(...args);
    github.tags.set("a-1.0-r1", "c".repeat(40));
  };
  await expect(run()).rejects.toThrow(`the tag is at ${"c".repeat(40)}`);
  expect(github.releases).toMatchObject([{ draft: true }]);
});

test.each<[string, () => void, string]>([
  [
    "a tag without a release",
    () => github.tags.set("a-1.0-r1", github.main),
    "a-1.0-r1 has a tag, but no published release",
  ],
  [
    "a tag with an incomplete draft",
    () => {
      const { SHA256SUMS: _, ...files } = filesOf("a");
      github.addRelease("a-1.0-r1", files, { draft: true, immutable: false });
      github.tags.set("a-1.0-r1", github.main);
    },
    "a-1.0-r1 has a tag, but no published release and no complete draft",
  ],
  [
    "a tag with a draft for another commit",
    () => {
      github.addRelease("a-1.0-r1", filesOf("a"), {
        draft: true,
        immutable: false,
        target_commitish: "c".repeat(40),
      });
      github.tags.set("a-1.0-r1", github.main);
    },
    "a-1.0-r1 has a tag, but no published release and no complete draft",
  ],
  [
    "a tag at another commit with a complete draft",
    () => {
      github.addRelease("a-1.0-r1", filesOf("a"), { draft: true, immutable: false });
      github.tags.set("a-1.0-r1", "c".repeat(40));
    },
    `a-1.0-r1 has a tag, but no published release, and the tag is at ${"c".repeat(40)}`,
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

/** Makes the first request fail, before or after it takes effect. */
function failOnce<Args extends unknown[], Result>(
  request: (...args: Args) => Promise<Result>,
  tookEffect: boolean,
): (...args: Args) => Promise<Result> {
  let failed = false;
  return async (...args) => {
    if (failed) return request(...args);
    failed = true;
    if (tookEffect) await request(...args);
    throw new TemporaryError("status 500");
  };
}

const failures: Record<string, (tookEffect: boolean) => void> = {
  createDraft: (tookEffect) => {
    github.createDraft = failOnce(github.createDraft.bind(github), tookEffect);
  },
  upload: (tookEffect) => {
    github.upload = failOnce(github.upload.bind(github), tookEffect);
  },
  publish: (tookEffect) => {
    github.publish = failOnce(github.publish.bind(github), tookEffect);
  },
};

test.each<[string, string, () => void]>(
  Object.entries(failures).flatMap(([method, prepare]) => [
    [method, "had no effect", () => prepare(false)],
    [method, "took effect", () => prepare(true)],
  ]),
)("continues after a failed %s that %s", async (_method, _effect, prepare) => {
  prepare();
  await run();
  expect(waits).toEqual([2000]);
  expect(output).toContain("a-1.0-r1 is tried again after a temporary error: status 500");
  expect(github.releases.filter((r) => !r.draft)).toMatchObject([
    { tag_name: "a-1.0-r1", immutable: true, assets: { length: 5 } },
    { tag_name: "b-1.0-r1", immutable: true, assets: { length: 5 } },
  ]);
  expect(github.writes.filter((write) => write.startsWith("publish"))).toEqual([
    "publish a-1.0-r1",
    "publish b-1.0-r1",
  ]);
});

test.each([
  ["had no effect", () => failures["publish"]!(false)],
  ["only created the tag", () => breakPublish(1)],
])("does not change a complete draft after a publish request that %s", async (_, prepare) => {
  const writes = await writesWithoutFailure();
  prepare();
  await run();
  expect(waits).toEqual([2000]);
  expect(github.releases).toMatchObject([{ draft: false }, { draft: false }]);
  expect(github.writes).toEqual(writes);
});

// GitHub can finish a request after it answered with an error.
test.each(
  ["commitOf", "listReleases", "publishedRelease", "release"].flatMap((read) => [
    [read, "had no effect until then", false] as const,
    [read, "already created the tag", true] as const,
  ]),
)("continues if a draft is published late, before %s, and the request %s", async (read, _, tag) => {
  const original = github.publish.bind(github);
  let failed = false;
  github.publish = async (id) => {
    if (failed) return original(id);
    failed = true;
    if (tag) github.tags.set("a-1.0-r1", github.main);
    let pending = true;
    github.beforeRead = async (method) => {
      if (method !== read || !pending) return;
      pending = false;
      await original(id);
    };
    throw new TemporaryError("status 500");
  };
  await run();
  expect(waits).toEqual([2000]);
  expect(github.releases).toMatchObject([
    { tag_name: "a-1.0-r1", draft: false, assets: { length: 5 } },
    { tag_name: "b-1.0-r1", draft: false, assets: { length: 5 } },
  ]);
  expect(github.writes.filter((write) => write.startsWith("createDraft"))).toHaveLength(2);
  expect(github.writes.filter((write) => write.startsWith("publish"))).toHaveLength(2);
});

test("uses the complete draft, and leaves the others as they are", async () => {
  const draft = { draft: true, immutable: false };
  github.addRelease("a-1.0-r1", {}, draft);
  github.addRelease("a-1.0-r1", { ...filesOf("a"), SHA256SUMS: "another build" }, draft);
  const others = structuredClone(github.releases);
  github.addRelease("a-1.0-r1", filesOf("a"), draft);
  github.tags.set("a-1.0-r1", github.main);
  await run();
  expect(github.releases.slice(0, 2)).toEqual(others);
  expect(github.releases.slice(2)).toMatchObject([
    { tag_name: "a-1.0-r1", draft: false },
    { tag_name: "b-1.0-r1", draft: false },
  ]);
  expect(github.writes[0]).toBe("publish a-1.0-r1");
});

test("does not mix two builds if the draft of the other one is published late", async () => {
  const files = { ...filesOf("a"), SHA256SUMS: "another build" };
  const other = github.addRelease("a-1.0-r1", files, { draft: true, immutable: false });
  const before = structuredClone(other.assets);
  const upload = github.upload.bind(github);
  github.upload = async (...args) => {
    if (other.draft) await github.publish(other.id);
    return upload(...args);
  };
  await expect(run()).rejects.toThrow("a-1.0-r1 is published already");
  expect(other).toMatchObject({ draft: false, assets: before });
  await expect(run()).rejects.toThrow("a-1.0-r1 is already published, but SHA256SUMS has");
});

test("stops if GitHub published with a tag at another commit", async () => {
  const original = github.publish.bind(github);
  github.publish = async (id) => {
    github.tags.set("a-1.0-r1", "c".repeat(40));
    return original(id);
  };
  await expect(run()).rejects.toThrow(`but its tag is at ${"c".repeat(40)}`);
});

test("a second run publishes the draft of a run that gave up", async () => {
  const writes = await writesWithoutFailure();
  breakPublish(4);
  await expect(run()).rejects.toThrow("status 500");
  expect(waits).toEqual([2000, 8000, 20_000]);
  expect(github.releases).toMatchObject([{ tag_name: "a-1.0-r1", draft: true }]);
  expect(github.tags.get("a-1.0-r1")).toBe(github.main);

  await run();
  expect(github.releases).toMatchObject([{ draft: false }, { draft: false }]);
  expect(github.writes).toEqual(writes);
});

test("does not try again after an error that is not temporary", async () => {
  let requests = 0;
  github.publish = async () => {
    requests++;
    throw new Error("status 422");
  };
  await expect(run()).rejects.toThrow("status 422");
  expect(requests).toBe(1);
  expect(waits).toEqual([]);
});

test.each<[string, () => void]>([
  ["before", () => (github.main = "c".repeat(40))],
  [
    "during",
    () => {
      const release = github.release.bind(github);
      github.release = async (id) => {
        github.main = "c".repeat(40);
        return release(id);
      };
    },
  ],
])("does not publish when main moves %s the next try", async (_, move) => {
  breakPublish(1);
  const broken = github.publish.bind(github);
  github.publish = async (id) => {
    move();
    return broken(id);
  };
  await expect(run()).rejects.toThrow(`but main is at ${"c".repeat(40)}`);
  expect(waits).toEqual([2000]);
  expect(github.releases).toMatchObject([{ draft: true }]);
});

test("a dry run accepts a tag without a release only at this commit", async () => {
  github.tags.set("a-1.0-r1", github.main);
  await run(true);
  expect(output).toContainEqual(expect.stringContaining("needs the complete draft"));
  expect(output).toContainEqual(expect.stringContaining("would publish a-1.0-r1"));

  github.tags.set("a-1.0-r1", "c".repeat(40));
  await expect(run(true)).rejects.toThrow("a-1.0-r1 has a tag, but no published release");
  expect(github.writes).toEqual([]);
});
