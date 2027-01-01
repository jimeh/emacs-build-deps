import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

const code = /\.(?:[chmS]|cc|hh|cpp|asm|inc|rs)$/;

// One between /* and */, or lines that each start with the sign of C++, Rust, or an assembler.
const comment = /\/\*[^]*?\*\/|(?:^[ \t]*(?:\/\/|;|@|#(?= )).*(?:\n|$))+/gm;

const separator = `\n\n${"=".repeat(80)}\n\n`;

/** Every different comment about a copyright in the code of the directory. */
export async function copyrightComments(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && code.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
  // Many files have the same comment with other spaces.
  const comments = new Map<string, string>();
  for (const file of files.toSorted()) {
    for (const [text] of (await Bun.file(file).text()).matchAll(comment)) {
      if (!/\bcopyright\b/i.test(text)) continue;
      const words = text.replace(/[\s*/;@#]+/g, " ");
      if (!comments.has(words)) comments.set(words, text.trim());
    }
  }
  return [...comments.values()];
}

/** Writes the comments of these directories into the source, as NOTICES.txt. */
export async function writeNotices(directories: readonly string[], source: string): Promise<void> {
  const found = await Promise.all(
    directories.map((directory) => copyrightComments(resolve(source, directory))),
  );
  const comments = [...new Set(found.flat())];
  if (comments.length === 0) throw new Error(`no copyright in ${directories.join(", ")}`);
  const introduction =
    "These are the comments about copyright in the source of this package. Parts of it can have\n" +
    "another license than the whole package, and then the comment names it.";
  await Bun.write(join(source, "NOTICES.txt"), `${[introduction, ...comments].join(separator)}\n`);
}
