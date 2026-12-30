import { compare, sha256 } from "./files.ts";
import type { Asset, GitHub, Release } from "./github.ts";
import { type Manifest, parseManifest, releaseFiles } from "./manifest.ts";

/** The names of files and their SHA-256 digests. */
export type Digests = ReadonlyMap<string, string>;

export function formatChecksums(files: Digests): string {
  return [...files]
    .toSorted(([a], [b]) => compare(a, b))
    .map(([file, digest]) => `${digest}  ${file}\n`)
    .join("");
}

export function parseChecksums(text: string): Digests {
  const lines = text.split("\n").filter((line) => line !== "");
  return new Map(
    lines.map((line) => {
      const [, digest, file] = /^([0-9a-f]{64}) {2}([^/]+)$/.exec(line) ?? [];
      if (!digest || !file) throw new Error(`bad line in SHA256SUMS: ${line}`);
      return [file, digest];
    }),
  );
}

/** SHA256SUMS of a release, from the text of its manifest. */
export function checksumFile(manifest: Manifest, text: string): string {
  return formatChecksums(releaseFiles(manifest).set("manifest.json", sha256(text)));
}

/** Every asset of a release, from the text of its manifest. */
export function releaseAssets(manifest: Manifest, text: string): Digests {
  const checksums = checksumFile(manifest, text);
  return new Map(parseChecksums(checksums)).set("SHA256SUMS", sha256(checksums));
}

/** What is wrong with the assets that GitHub has. */
export function assetProblems(assets: readonly Asset[], expected: Digests): string[] {
  const problems: string[] = [];
  const names = new Set(assets.map(({ name }) => name));
  for (const name of expected.keys()) {
    if (!names.has(name)) problems.push(`${name} is missing`);
  }
  for (const { name, digest, state } of assets) {
    const wanted = expected.get(name);
    if (!wanted) problems.push(`${name} does not belong to it`);
    else if (state !== "uploaded") problems.push(`${name} is ${state}`);
    else if (digest !== `sha256:${wanted}`) {
      problems.push(`${name} has the digest ${digest}, not sha256:${wanted}`);
    }
  }
  return problems;
}

export function requireImmutable(release: Release): void {
  if (!release.immutable) {
    throw new Error(
      `${release.tag_name} is published, but not immutable. See "Repair a failed release" in docs/releasing.md`,
    );
  }
}

/** Reads the manifest of a published release, and checks the release with it. */
export async function readPublished(
  github: GitHub,
  release: Release,
): Promise<{ manifest: Manifest; text: string }> {
  requireImmutable(release);
  const tag = release.tag_name;
  const asset = release.assets.find(({ name }) => name === "manifest.json");
  if (!asset) throw new Error(`${tag} has no manifest.json`);
  const text = new TextDecoder().decode(await github.download(asset));
  const manifest = parseManifest(text);
  const problems = assetProblems(release.assets, releaseAssets(manifest, text));
  if (manifest.tag !== tag) problems.push(`the manifest is of ${manifest.tag}`);
  if (problems.length > 0) {
    throw new Error(`${tag} is published, but ${problems.join(", and ")}`);
  }
  return { manifest, text };
}
