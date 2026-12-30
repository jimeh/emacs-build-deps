import { readdir, rename, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { canonicalJson, listFiles, sha256, sha256File } from "./files.ts";
import { type BuildEnvironment, type Manifest, parseManifest, releaseFiles } from "./manifest.ts";
import { digestFiles, type Platform, type RecipeDigests } from "./recipe.ts";

// The store has a directory <name>-<key> for each build, with the archive, the
// source archive, and a manifest that has only the platform of the build.

/** A digest of the code that can change the result of a build. */
export async function buildCodeDigest(root: string): Promise<string> {
  const files = await listFiles(join(root, "src/build"));
  return digestFiles(root, [...files.map((file) => join("src/build", file)), "src/manifest.ts"]);
}

/** Equal keys mean that a build would give an equivalent archive. */
export function buildKey(inputs: {
  recipe: RecipeDigests;
  platform: Platform;
  deploymentTarget: string;
  environment: BuildEnvironment;
  code: string;
  /** The digests of the archives that the build unpacks. */
  archives: Readonly<Record<string, string>>;
}): string {
  return sha256(canonicalJson(inputs));
}

/** Returns the manifest of a complete entry. A damaged entry is deleted. */
export async function readEntry(entry: string): Promise<Manifest | undefined> {
  const manifestFile = Bun.file(join(entry, "manifest.json"));
  if (!(await manifestFile.exists())) return undefined;
  try {
    const manifest = parseManifest(await manifestFile.text());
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
    await rm(entry, { recursive: true });
    return undefined;
  }
}

/**
 * Moves a finished build into the store. If another process was faster, its
 * entry stays, because dependents may already be built against that archive.
 */
export async function addEntry(finished: string, entry: string): Promise<Manifest> {
  try {
    await rename(finished, entry);
  } catch (error) {
    const code = error instanceof Error && "code" in error && error.code;
    if (code !== "ENOTEMPTY" && code !== "EEXIST") throw error;
    const existing = await readEntry(entry);
    if (existing) return existing;
    await rename(finished, entry);
  }
  const manifest = await readEntry(entry);
  if (!manifest) throw new Error(`the build of ${basename(entry)} is damaged`);
  return manifest;
}

/** Deletes all entries except these. */
export async function pruneStore(store: string, keep: ReadonlySet<string>): Promise<void> {
  for (const name of await readdir(store)) {
    if (!keep.has(name)) await rm(join(store, name), { recursive: true });
  }
}
