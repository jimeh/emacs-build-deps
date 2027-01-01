import { expect, onTestFinished, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CrateNotice,
  formatNotices,
  linkedCrates,
  lockedCrates,
  readNotice,
} from "../src/build/crates.ts";

const registry = "registry+https://github.com/rust-lang/crates.io-index";
const checksum = "0".repeat(64);

function locked(name: string, fields: Record<string, string>): string {
  const lines = Object.entries(fields).map(([key, value]) => `${key} = "${value}"`);
  return ["version = 4", "[[package]]", `name = "${name}"`, ...lines].join("\n");
}

test("takes the crates of crates.io from Cargo.lock, but not those of the source", () => {
  const lock = `${locked("own", { version: "1.0.0" })}
[[package]]
name = "image-webp"
version = "0.2.4+extra"
source = "${registry}"
checksum = "${checksum}"`;
  expect(lockedCrates(lock)).toEqual([
    {
      url: "https://static.crates.io/crates/image-webp/image-webp-0.2.4+extra.crate",
      sha256: checksum,
    },
  ]);
});

test.each([
  ["another source", "a", { version: "1.0.0", source: "git+https://example.com/a", checksum }],
  ["no checksum", "a", { version: "1.0.0", source: registry }],
  ["a name that is a path", "../a", { version: "1.0.0", source: registry, checksum }],
  ["a version that is a path", "a", { version: "1/../..", source: registry, checksum }],
])("rejects a crate with %s", (_, name, fields) => {
  expect(() => lockedCrates(locked(name, fields))).toThrow();
});

test("finds the linked crates in the output of cargo tree", () => {
  const tree = "own v1.0.0 (/work/source/own)\nb v1.2.3+4\na-b v0.1.0\nb v1.2.3+4\n";
  expect(linkedCrates(tree)).toEqual(["a-b-0.1.0", "b-1.2.3+4"]);
  expect(() => linkedCrates("a v1.0.0 (proc-macro)\n")).toThrow("unknown line");
});

async function unpackedCrate(manifest: string, files: Record<string, string>): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "crate-"));
  onTestFinished(() => rm(directory, { recursive: true }));
  await Bun.write(join(directory, "Cargo.toml"), `[package]\n${manifest}`);
  for (const [file, text] of Object.entries(files)) await Bun.write(join(directory, file), text);
  return directory;
}

test("finds the licenses of a crate in all of its directories", async () => {
  const directory = await unpackedCrate(
    'name = "utf-8"\nversion = "0.7.6"\nlicense = "MIT"\nauthors = ["Author"]',
    {
      "LICENSE-MIT": "own",
      "src/tables/LICENSE-UNICODE": "tables",
      "src/license.rs": "// Copyright of code",
    },
  );
  expect(await readNotice(directory)).toEqual({
    name: "utf-8",
    version: "0.7.6",
    license: "MIT",
    authors: ["Author"],
    texts: ["own", "tables"],
    comments: ["// Copyright of code"],
  });
});

test("finds the owners of parts of the code of a crate", async () => {
  const comment = "// Copyright 2015 Owner\n// More about the license";
  const directory = await unpackedCrate('name = "a"\nversion = "1.0.0"\nlicense = "MIT"', {
    LICENSE: "own",
    "src/a.rs": `${comment}\n\n// About the code\n`,
    "src/b.rs": `use a;\n  ${comment.replace("\n", "\n  ")}\n`,
    "src/c.S": "; Copyright 2016 Other",
    "src/d.h": "/* Copyright Third\n * Permission */\n#define A 1\n/* Code */",
    "README.md": "// Copyright of no code",
  });
  const { texts, comments } = await readNotice(directory);
  expect(texts).toEqual(["own"]);
  expect(comments).toEqual([
    comment,
    "; Copyright 2016 Other",
    "/* Copyright Third\n * Permission */",
  ]);
});

test("gives a crate without a license file the text of its license", () => {
  const notice = (name: string, license: string, parts: Partial<CrateNotice>): CrateNotice => ({
    name,
    version: "2.0.0",
    license,
    authors: ["Author"],
    texts: [],
    comments: [],
    ...parts,
  });
  const mozilla = notice("a", "MPL-2.0", { texts: ["text of a, without warranty"] });
  const mit = "MIT License\n\nCopyright (c) <year> <copyright holders>\n\nPermission\n";
  const format = (...notices: CrateNotice[]) => formatNotices([mozilla, ...notices], mit);

  expect(format(notice("utf-8", "MPL-2.0", {}))).toContain(`utf-8 2.0.0
License: MPL-2.0
Authors: Author
Source: https://static.crates.io/crates/utf-8/utf-8-2.0.0.crate

text of a, without warranty
`);
  const points = notice("b", "MIT", { texts: ["See LICENSE-MIT"] });
  expect(format(points)).toContain("\nSee LICENSE-MIT\n\nMIT License\n\nPermission\n");
  expect(format(notice("b", "MIT/Apache-2.0", { comments: ["// Copyright"] }))).toContain(
    "\n// Copyright\n\nMIT License\n\nPermission\n",
  );
  for (const license of ["Apache-2.0", "MIT AND BSD-3-Clause"]) {
    expect(() => format(notice("b", license, {}))).toThrow(
      `b 2.0.0 has no license file, and there is no text for ${license}`,
    );
  }
});
