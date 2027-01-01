import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { unicodeLicense } from "./unicode-license.ts";

const licenseFile = /^(?:licen[sc]e|copying|copyright|notice|unlicense)(?!.*\.rs$)/i;

// One between /* and */, one of XML, or lines that each start with the sign of C++, Rust, an
// assembler, or a script.
const comment = /\/\*[^]*?\*\/|<!--[^]*?-->|(?:^[ \t]*(?:\/\/|;|@|#(?= )).*(?:\n|$))+/gm;

// Unicode writes only the sign, and some owners only the letter.
const owner = /copyright|©|\(c\)\s*\d{4}/i;

const separator = `\n\n${"=".repeat(80)}\n\n`;

export interface Notices {
  /** The content of the license files. */
  texts: string[];
  /** Every different comment about a copyright in the other files. */
  comments: string[];
}

/** Reads all files of the directory, because code can also come from a template or from data. */
export async function readNotices(directory: string): Promise<Notices> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map(({ name, parentPath }) => ({ name, path: join(parentPath, name) }))
    .toSorted((a, b) => (a.path < b.path ? -1 : 1));
  const texts: string[] = [];
  // Many files have the same comment with other spaces.
  const comments = new Map<string, string>();
  for (const { name, path } of files) {
    const content = (await Bun.file(path).text()).replaceAll("\r\n", "\n");
    if (licenseFile.test(name)) {
      texts.push(content);
      continue;
    }
    for (const [text] of content.matchAll(comment)) {
      if (!owner.test(text)) continue;
      const words = text.replace(/[\s*/;@#]+/g, " ");
      if (!comments.has(words)) comments.set(words, text.trim());
    }
  }
  return { texts, comments: [...comments.values()] };
}

/** Writes the notices of these directories into the source, as NOTICES.txt. */
export async function writeNotices(
  directories: readonly string[],
  unicode: boolean,
  source: string,
): Promise<void> {
  const found = await Promise.all(
    directories.map((directory) => readNotices(resolve(source, directory))),
  );
  const notices = new Set([
    ...found.flatMap(({ texts }) => texts.map((text) => text.trim())),
    ...found.flatMap(({ comments }) => comments),
  ]);
  if (notices.size === 0) throw new Error(`no copyright in ${directories.join(", ")}`);
  // The generated tables often do not name their owner.
  if (unicode) notices.add(`Some tables are made from data of Unicode.\n\n${unicodeLicense}`);
  const introduction =
    "These are the license files and the comments about copyright in the source of this package.\n" +
    "Parts of it can have another license than the whole package, and then the comment names it.";
  await Bun.write(join(source, "NOTICES.txt"), `${[introduction, ...notices].join(separator)}\n`);
}
