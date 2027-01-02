import { existsSync } from "node:fs";
import { readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { canonicalJson, compare, sha256, sha256File } from "./files.ts";
import { type BuildEnvironment, type Manifest, parseManifest, releaseFiles } from "./manifest.ts";
import { digestFiles, type Platform, type RecipeDigests } from "./recipe.ts";

// The store has a directory <name>-<key> for each build, with the archive, the
// source archive, and a manifest that has only the platform of the build. Entries appear
// and disappear with one rename, so the store is complete whenever a run is stopped. The
// directory `trash` is on the same disk, and gets what is deleted.

/**
 * The files of the code that can change the result of a build: the entry point,
 * and everything of this repository that it imports while it runs.
 */
export async function buildCodeFiles(root: string): Promise<string[]> {
  const transpiler = new Bun.Transpiler({ loader: "ts" });
  const files = new Set(["src/build/build.ts"]);
  for (const file of files) {
    const text = await Bun.file(join(root, file)).text();
    for (const { path } of transpiler.scanImports(text)) {
      if (path.startsWith(".")) files.add(join(dirname(file), path));
    }
  }
  return [...files].toSorted(compare);
}

export async function buildCodeDigest(root: string): Promise<string> {
  return digestFiles(root, await buildCodeFiles(root));
}

/** Equal keys mean that the archives and manifests of two builds are interchangeable. */
export function buildKey(inputs: {
  recipe: RecipeDigests;
  platform: Platform;
  deploymentTarget: string;
  environment: BuildEnvironment;
  code: string;
  /** The releases that the build unpacks, by name, with the digests of their archives. */
  dependencies: Readonly<Record<string, { tag: string; archiveSha256: string }>>;
}): string {
  return sha256(canonicalJson(inputs));
}

/**
 * Returns the manifest of a complete entry with this key for this platform.
 * Anything else that is there is damaged, and is deleted.
 */
export async function readEntry(
  entry: string,
  key: string,
  platform: Platform,
  trash: string,
): Promise<Manifest | undefined> {
  if (!existsSync(entry)) return undefined;
  try {
    const manifest = parseManifest(await Bun.file(join(entry, "manifest.json")).text());
    if (Object.keys(manifest.platforms).join() !== platform) {
      throw new Error(`the manifest is not for ${platform}`);
    }
    if (manifest.platforms[platform]?.build.key !== key) {
      throw new Error("the manifest has another build key");
    }
    for (const [file, digest] of releaseFiles({ ...manifest, patches: [] })) {
      if ((await sha256File(join(entry, file))) !== digest) {
        throw new Error(`${file} has another digest`);
      }
    }
    return manifest;
  } catch (error) {
    console.warn(
      `the stored build ${basename(entry)} is damaged:`,
      error instanceof Error ? error.message : error,
    );
    await removeEntry(entry, trash);
    return undefined;
  }
}

/**
 * Moves a finished build into the store. If another process was faster, its
 * entry stays, because dependents may already be built against that archive.
 */
export async function addEntry(
  finished: string,
  entry: string,
  key: string,
  platform: Platform,
  trash: string,
): Promise<Manifest> {
  try {
    await rename(finished, entry);
  } catch (error) {
    const code = error instanceof Error && "code" in error && error.code;
    if (code !== "ENOTEMPTY" && code !== "EEXIST") throw error;
    const existing = await readEntry(entry, key, platform, trash);
    if (existing) return existing;
    await rename(finished, entry);
  }
  const manifest = await readEntry(entry, key, platform, trash);
  if (!manifest) throw new Error(`the build of ${basename(entry)} is damaged`);
  return manifest;
}

/** Deletes all entries except these. */
export async function pruneStore(
  store: string,
  keep: ReadonlySet<string>,
  trash: string,
): Promise<void> {
  for (const name of await readdir(store)) {
    if (!keep.has(name)) await removeEntry(join(store, name), trash);
  }
}

async function removeEntry(entry: string, trash: string): Promise<void> {
  const removed = join(trash, `${basename(entry)}-${crypto.randomUUID()}`);
  await rename(entry, removed);
  await rm(removed, { recursive: true });
}
