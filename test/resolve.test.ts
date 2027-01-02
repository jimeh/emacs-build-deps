import { beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { appendFile, chmod, cp, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { compare, listFiles, sha256 } from "../src/files.ts";
import { formatManifest, type Manifest } from "../src/manifest.ts";
import { recipesOf } from "../src/graph.ts";
import { type Recipe, recipeDigests, releaseTag } from "../src/recipe.ts";
import { checksumFile } from "../src/release.ts";
import { type Builder, type BuildRequest, type Package, resolve } from "../src/resolve.ts";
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
let report: (message: string) => unknown;
let logs: [tag: string, text: string][];
let printLog: (tag: string, text: string) => unknown;
let sdk: string;
/** What the build of a package does before it ends, by name. */
let during: Record<string, (request: BuildRequest) => Promise<unknown>>;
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
  report = () => {};
  logs = [];
  printLog = (...log) => logs.push(log);
  during = {};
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
  build: async (request) => {
    const { recipe, inputs, key, work } = request;
    built.push(recipe.name);
    await during[recipe.name]?.(request);
    return finishBuild(
      recipe,
      work,
      archiveContent(),
      key,
      inputs.map(({ manifest }) => manifest),
    );
  },
};

function run(names = Object.keys(registry), builds = 2): Promise<Package[]> {
  return resolve({
    registry,
    names,
    platform,
    deploymentTarget: "12.0",
    root,
    cache: join(root, ".build"),
    github,
    builder,
    builds,
    report: (message) => report(message),
    printLog: (...log) => printLog(...log),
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

/** Replaces the packages of the other tests. */
async function setPackages(...recipes: Recipe[]): Promise<void> {
  registry = Object.fromEntries(recipes.map((recipe) => [recipe.name, recipe]));
  await writeFiles(
    root,
    Object.fromEntries(recipes.map(({ name }) => [`recipes/${name}/recipe.ts`, name])),
  );
}

test("packages are built at the same time up to the limit, and keep their order", async () => {
  await setPackages(makeRecipe("a"), makeRecipe("b"), makeRecipe("c"));
  const aStarted = Promise.withResolvers<void>();
  const cStarted = Promise.withResolvers<void>();
  let lookups: string[] = [];
  during = {
    a: async () => {
      aStarted.resolve();
      await cStarted.promise;
    },
    b: async () => {
      await aStarted.promise;
      // The work on a package begins with this.
      lookups = github.lookups.toSorted();
    },
    c: async () => cStarted.resolve(),
  };
  expect(await states()).toEqual(["a built", "b built", "c built"]);
  expect(lookups).toEqual(["a-1.0-r1", "b-1.0-r1"]);
});

test("a dependent waits until its dependency is in the store, also with a free slot", async () => {
  await setPackages(
    makeRecipe("a"),
    makeRecipe("b", { runtimeDependencies: ["a"] }),
    makeRecipe("c"),
  );
  const aStarted = Promise.withResolvers<void>();
  const cStarted = Promise.withResolvers<void>();
  let stored: string[] = [];
  during = {
    a: async () => {
      aStarted.resolve();
      await cStarted.promise;
    },
    b: async ({ inputs }) => (stored = await listFiles(inputs[0]!.directory)),
    c: async () => {
      cStarted.resolve();
      await aStarted.promise;
    },
  };
  await run();
  // Either of the other two can be the first.
  expect(built).toHaveLength(3);
  expect(built.at(-1)).toBe("b");
  expect(stored).toContain("manifest.json");
});

test("after a failure nothing new starts, and the running builds are stored", async () => {
  await setPackages(
    makeRecipe("a"),
    makeRecipe("b", { runtimeDependencies: ["a"] }),
    ...["c", "d", "e", "f"].map((name) => makeRecipe(name)),
  );
  const [cStarted, dLookedUp, eStarted, aFailed] = Array.from({ length: 4 }, () =>
    Promise.withResolvers<void>(),
  );
  during = {
    a: async () => {
      await Promise.all([cStarted!.promise, dLookedUp!.promise, eStarted!.promise]);
      throw new Error("the first problem");
    },
    c: async () => {
      cStarted!.resolve();
      await aFailed!.promise;
    },
    e: async () => {
      eStarted!.resolve();
      await aFailed!.promise;
      throw new Error("the second problem");
    },
  };
  const lookUp = github.publishedRelease.bind(github);
  github.publishedRelease = async (tag) => {
    if (tag === "d-1.0-r1") {
      dLookedUp!.resolve();
      await aFailed!.promise;
    }
    return lookUp(tag);
  };
  report = (message) => message.startsWith("a-1.0-r1 failed") && aFailed!.resolve();

  await expect(run(undefined, 4)).rejects.toThrow(
    "a-1.0-r1 failed: the first problem\ne-1.0-r1 failed: the second problem",
  );
  expect(built.toSorted()).toEqual(["a", "c", "e"]);
  expect(github.lookups).not.toContain("f-1.0-r1");

  during = {};
  expect(await states()).toEqual([
    "a built",
    "b built",
    "c reused",
    "d built",
    "e built",
    "f built",
  ]);
});

test("no build starts while the log of a failed one is printed", async () => {
  await setPackages(makeRecipe("a"), makeRecipe("b"));
  const bLookedUp = Promise.withResolvers<void>();
  const aPrints = Promise.withResolvers<void>();
  during["a"] = async ({ log }) => {
    await appendFile(log, "a\n");
    await bLookedUp.promise;
    throw new Error("a problem");
  };
  const lookUp = github.publishedRelease.bind(github);
  github.publishedRelease = async (tag) => {
    if (tag === "b-1.0-r1") {
      bLookedUp.resolve();
      await aPrints.promise;
    }
    return lookUp(tag);
  };
  printLog = () => aPrints.resolve();
  await expect(run()).rejects.toThrow("a-1.0-r1 failed: a problem");
  expect(built).toEqual(["a"]);
});

test("no build starts after a failed lookup, also if it was about to start", async () => {
  await setPackages(makeRecipe("a"), makeRecipe("b"));
  const bLookedUp = Promise.withResolvers<void>();
  const aContinues = Promise.withResolvers<void>();
  github.publishedRelease = async (tag) => {
    if (tag === "a-1.0-r1") {
      await bLookedUp.promise;
      // This runs after everything that `a` does before it has to wait for the disk.
      setImmediate(aContinues.resolve);
      return undefined;
    }
    bLookedUp.resolve();
    await aContinues.promise;
    throw new Error("status 500");
  };
  let builtBefore: string[] | undefined;
  report = (message) => {
    if (message.startsWith("b-1.0-r1 failed")) builtBefore = [...built];
  };
  await expect(run()).rejects.toThrow("b-1.0-r1 failed: status 500");
  expect(builtBefore).toEqual(built);
  expect(await readdir(join(root, ".build/work"))).toEqual([]);
});

test.each<[string, (log: string) => void]>([
  [
    "printed",
    () => {
      throw new Error("no terminal");
    },
  ],
  ["deleted", (log) => rmSync(log)],
])("a log that cannot be %s only leads to a warning", async (_, breakLog) => {
  await setPackages(makeRecipe("a"), makeRecipe("b"));
  const aStarted = Promise.withResolvers<void>();
  const files: Record<string, string> = {};
  during = {
    a: async ({ log }) => {
      await appendFile(log, "a");
      files["a-1.0-r1"] = log;
      aStarted.resolve();
    },
    b: async ({ log }) => {
      await appendFile(log, "b");
      files["b-1.0-r1"] = log;
      await aStarted.promise;
      throw new Error("a problem");
    },
  };
  printLog = (tag) => breakLog(files[tag]!);
  await expect(run()).rejects.toThrow(/^b-1.0-r1 failed: a problem$/);
  expect(warnings.toSorted(compare)).toEqual([
    expect.stringContaining("a-1.0-r1: there was a problem with the log"),
    expect.stringContaining("b-1.0-r1: there was a problem with the log"),
  ]);
  during = {};
  printLog = () => {};
  expect(await states()).toEqual(["a reused", "b built"]);
});

test("the log of each build is printed in one piece, also after a failure", async () => {
  await setPackages(makeRecipe("a"), makeRecipe("b"));
  const aWrote = Promise.withResolvers<void>();
  const bWrote = Promise.withResolvers<void>();
  during = {
    a: async ({ log }) => {
      await appendFile(log, "a 1\n");
      aWrote.resolve();
      await bWrote.promise;
      await appendFile(log, "a 2\n");
    },
    b: async ({ log }) => {
      await aWrote.promise;
      await appendFile(log, "b 1\n");
      bWrote.resolve();
      throw new Error("a problem");
    },
  };
  await expect(run()).rejects.toThrow("b-1.0-r1 failed: a problem");
  expect(logs.toSorted(([a], [b]) => compare(a, b))).toEqual([
    ["a-1.0-r1", "a 1\na 2\n"],
    ["b-1.0-r1", "b 1\n"],
  ]);
  // CI takes a log that is still there for that of a build that never ended.
  expect(await listFiles(join(root, ".build/work"))).toEqual([]);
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
