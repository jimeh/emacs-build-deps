import { appendFile, mkdir, rename } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { sha256, sha256File } from "./files.ts";
import type { Recipe } from "./recipe.ts";

/** Returns the file, after loading it if it is not there with this digest. */
export async function loadOnce(
  file: string,
  digest: string,
  load: () => Promise<Uint8Array>,
): Promise<string> {
  if ((await Bun.file(file).exists()) && (await sha256File(file)) === digest) {
    return file;
  }
  const data = await load();
  const found = sha256(data);
  if (found !== digest) {
    throw new Error(`${basename(file)} has the digest ${found} instead of ${digest}`);
  }
  await mkdir(dirname(file), { recursive: true });
  // Another process may load the same file, so it must appear complete.
  const partial = `${file}.${crypto.randomUUID()}`;
  await Bun.write(partial, data);
  await rename(partial, file);
  return file;
}

/** A file that everyone gets with the same content. */
export type Download = Pick<Recipe["source"], "url" | "sha256">;

export function sourceFileName(source: Download): string {
  return basename(new URL(source.url).pathname);
}

/** Returns the downloaded file. The file `log` gets a line if it was not in the cache. */
export async function fetchSource(source: Download, cache: string, log: string): Promise<string> {
  const file = join(cache, source.sha256, sourceFileName(source));
  return loadOnce(file, source.sha256, async () => {
    await appendFile(log, `downloading ${source.url}\n`);
    const response = await fetch(source.url);
    if (!response.ok) {
      throw new Error(`${source.url}: status ${response.status}`);
    }
    return response.bytes();
  });
}
