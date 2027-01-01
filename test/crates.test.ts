import { expect, test } from "bun:test";
import {
  type CrateNotice,
  formatNotices,
  linkedCrates,
  lockedCrates,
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

test("gives a crate without a license file the text of its license", () => {
  const notice = (crate: string, license: string, ...texts: string[]): CrateNotice => ({
    crate,
    license,
    authors: ["Author"],
    texts,
  });
  const mozilla = notice("a-1.0.0", "MPL-2.0", "text of a");
  const format = (...notices: CrateNotice[]) => formatNotices([mozilla, ...notices], "text of MIT");

  expect(format(notice("b-c-2.0.0", "MPL-2.0"))).toContain(`b-c 2.0.0
License: MPL-2.0
Authors: Author
Source: https://static.crates.io/crates/b-c/b-c-2.0.0.crate

text of a
`);
  expect(format(notice("b-2.0.0", "MIT/Apache-2.0"))).toContain("text of MIT");
  for (const license of ["Apache-2.0", "MIT AND BSD-3-Clause"]) {
    expect(() => format(notice("b-2.0.0", license))).toThrow(
      `b-2.0.0 has no license file, and there is no text for ${license}`,
    );
  }
});
