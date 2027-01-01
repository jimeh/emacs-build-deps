import { mkdir, readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { z } from "zod";
import type { Recipe } from "../recipe.ts";
import { type Download, fetchSource } from "../source.ts";
import type { RunIsolated } from "./build.ts";
import { capture } from "./run.ts";

/** The directory of the unpacked crates, in the work directory. */
const vendorDirectory = "crates";

const registry = "registry+https://github.com/rust-lang/crates.io-index";

const lockSchema = z.object({
  package: z.array(
    z.object({
      // These become paths.
      name: z.string().regex(/^[A-Za-z0-9_-]+$/),
      version: z.string().regex(/^\d[\w.+-]*$/),
      source: z.string().optional(),
      checksum: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .optional(),
    }),
  ),
});

/** A downloaded Rust package. */
export type Crate = Download & { file: string };

/** The crates that Cargo.lock lists, except for those that are in the source itself. */
export function lockedCrates(lock: string): Download[] {
  return lockSchema.parse(Bun.TOML.parse(lock)).package.flatMap((entry) => {
    const { name, version, source, checksum } = entry;
    if (source === undefined) return [];
    if (source !== registry || checksum === undefined) {
      throw new Error(`Cargo.lock has ${name} ${version} from ${source}, not from crates.io`);
    }
    const url = `https://static.crates.io/crates/${name}/${name}-${version}.crate`;
    return [{ url, sha256: checksum }];
  });
}

/** Downloads what Cargo.lock in the source lists. The checksum of the source covers that file. */
export async function fetchCrates(
  { cargoLock, source }: Recipe,
  sourceFile: string,
  cache: string,
): Promise<Crate[]> {
  if (cargoLock === undefined) return [];
  const file = `${source.directory}/${cargoLock}`;
  const pending = lockedCrates(await capture(["/usr/bin/tar", "-xOf", sourceFile, file]));
  const crates: Crate[] = [];
  const download = async () => {
    for (let crate = pending.pop(); crate; crate = pending.pop()) {
      crates.push({ ...crate, file: await fetchSource(crate, cache) });
    }
  };
  await Promise.all(Array.from({ length: 8 }, download));
  return crates;
}

/**
 * Unpacks the crates, and makes Cargo use them instead of the network. The tests of the
 * package find the dependencies in the directories `libraries`, because Cargo ignores LDFLAGS.
 */
export async function vendorCrates(
  crates: readonly Crate[],
  work: string,
  home: string,
  libraries: readonly string[],
  runIsolated: RunIsolated,
): Promise<void> {
  if (crates.length === 0) return;
  const vendor = join(work, vendorDirectory);
  for (const { file, sha256 } of crates) {
    await Bun.write(join(vendor, basename(file)), Bun.file(file));
    // Cargo wants this file. It can also have a checksum for each file of the crate.
    await Bun.write(
      join(vendor, basename(file, ".crate"), ".cargo-checksum.json"),
      JSON.stringify({ files: {}, package: sha256 }),
    );
  }
  const unpack = 'for file in *.crate; do /usr/bin/tar -xf "$file"; done; rm *.crate';
  await runIsolated(["/bin/sh", "-ec", unpack], vendor);
  // Messages of Rust have the path of the code, and the library must not contain this directory.
  const remap = `--remap-path-prefix=${work}/=`;
  const rpaths = libraries.map((path) => `-Clink-arg=-Wl,-rpath,${path}`);
  await mkdir(join(home, ".cargo"));
  await Bun.write(
    join(home, ".cargo/config.toml"),
    `[source.crates-io]
replace-with = "vendored"

[source.vendored]
directory = ${JSON.stringify(vendor)}

[net]
offline = true

[build]
rustflags = ${JSON.stringify([remap, ...rpaths])}
rustdocflags = ${JSON.stringify(rpaths)}
`,
  );
}

const manifestSchema = z.object({
  package: z.object({
    name: z.string(),
    version: z.string(),
    license: z.string(),
    authors: z.array(z.string()).default([]),
  }),
});

const licenseFile = /^(?:licen[sc]e|copying|copyright|notice|unlicense)(?!.*\.rs$)/i;

/**
 * Writes the licenses of everything in Rust that becomes part of the library into the source:
 * RUST-CRATES.txt with the notices of the crates, and RUST-STANDARD-LIBRARY.html, which Rust
 * has for its standard library.
 */
export async function writeCrateLicenses(
  { name, features }: { name: string; features: readonly string[] },
  source: string,
  work: string,
  run: (argv: readonly string[]) => Promise<void>,
): Promise<void> {
  const list = join(source, "RUST-CRATES.txt");
  const mit = join(source, "RUST-MIT.txt");
  await run([
    "/bin/sh",
    "-ec",
    `cargo tree --locked --package "$1" --features "$2" --edges normal,no-proc-macro \\
  --prefix none --no-dedupe --format '{p}' >"$3"
documents=$(rustc --print sysroot)/share/doc/rust
cp "$documents/COPYRIGHT-library.html" RUST-STANDARD-LIBRARY.html
cp "$documents/licenses/MIT.txt" "$4"`,
    "sh",
    name,
    features.join(","),
    list,
    mit,
  ]);
  const crates = linkedCrates(await Bun.file(list).text());
  const notices = crates.map((crate) => readNotice(join(work, vendorDirectory, crate)));
  await Bun.write(list, formatNotices(await Promise.all(notices), await Bun.file(mit).text()));
}

/** The directories of the crates in the output of `cargo tree`, without those of the source. */
export function linkedCrates(tree: string): string[] {
  const crates = tree.split("\n").flatMap((line) => {
    const [, name, version, path] = /^(\S+) v(\S+)( \(\/.*\))?$/.exec(line) ?? [];
    if (line !== "" && !name) throw new Error(`cargo tree has an unknown line: ${line}`);
    return name && !path ? [`${name}-${version}`] : [];
  });
  return [...new Set(crates)].toSorted();
}

export interface CrateNotice {
  name: string;
  version: string;
  license: string;
  authors: readonly string[];
  /** The content of its license files, in any of its directories. */
  texts: readonly string[];
  /** The comments with a copyright at the start of its code, if it has no license file. */
  comments: readonly string[];
}

/** Reads what the unpacked crate in this directory says about its license. */
export async function readNotice(directory: string): Promise<CrateNotice> {
  const manifest = Bun.TOML.parse(await Bun.file(join(directory, "Cargo.toml")).text());
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const read = (matches: (name: string) => boolean): Promise<string[]> => {
    const files = entries
      .filter((entry) => entry.isFile() && matches(entry.name))
      .map((entry) => join(entry.parentPath, entry.name));
    return Promise.all(files.toSorted().map((file) => Bun.file(file).text()));
  };
  const texts = await read((name) => licenseFile.test(name));
  const code = texts.length > 0 ? [] : await read((name) => name.endsWith(".rs"));
  const comments = code
    .map((text) => /^(?:\/\/.*\n)+|^\/\*[^]*?\*\//.exec(text)?.[0].trim() ?? "")
    .filter((comment) => /copyright/i.test(comment));
  return {
    ...manifestSchema.parse(manifest).package,
    texts,
    comments: [...new Set(comments)],
  };
}

/** Some crates only name their license. They get the text of it. */
export function formatNotices(notices: readonly CrateNotice[], mit: string): string {
  // The text of Rust has a line for the year and the owner that nobody filled in.
  const mitWithoutOwner = mit.replace(/^Copyright .*<.*>.*\n+/m, "");
  const standardText = ({ name, version, license }: CrateNotice): string => {
    // Every license with a choice has MIT as one of them.
    if (/\bMIT\b/.test(license) && !/\bAND\b/.test(license)) return mitWithoutOwner;
    const same = notices.find((other) => other.license === license && other.texts.length > 0);
    // That text names nobody, unlike most others.
    if (license !== "MPL-2.0" || !same) {
      throw new Error(
        `${name} ${version} has no license file, and there is no text for ${license}`,
      );
    }
    return same.texts[0]!;
  };
  const sections = notices.map((notice) => {
    const { name, version, license, authors, texts, comments } = notice;
    return [
      `${name} ${version}`,
      `License: ${license}`,
      ...(authors.length > 0 ? [`Authors: ${authors.join(", ")}`] : []),
      `Source: https://static.crates.io/crates/${name}/${name}-${version}.crate`,
      "",
      ...(texts.length > 0 ? texts : [...comments, standardText(notice)]).map(
        (text) => `${text.trim()}\n`,
      ),
    ].join("\n");
  });
  return [
    "The library contains these Rust packages, without changes to their source.\n",
    ...sections,
  ].join(`\n${"=".repeat(80)}\n\n`);
}
