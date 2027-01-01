import type { PackageRecipe } from "../index.ts";

export const pcre2: PackageRecipe = {
  name: "pcre2",
  version: "10.50",
  revision: 1,
  source: {
    url: "https://github.com/PCRE2Project/pcre2/releases/download/pcre2-10.50/pcre2-10.50.tar.bz2",
    sha256: "7fab184d17d8f24f52deb4eb3782af7484541913cbc75295c5d292b1cf9e1a1d",
    directory: "pcre2-10.50",
  },
  patches: [],
  // The second one is that of the compiler for the processor, which is a part of the library.
  licenses: ["LICENCE.md", "deps/sljit/LICENSE", "NOTICES.txt"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  // GLib only uses the library for UTF-8, and so it is the only one that is built.
  libraries: [{ file: "libpcre2-8.0.dylib", links: ["libpcre2-8.dylib"] }],
  headers: ["pcre2.h"],
  pkgConfig: ["libpcre2-8.pc"],
  async build({ configureMake, writeNotices }) {
    await writeNotices(["deps", "src"], { unicode: true });
    await configureMake({
      configure: ["--disable-static", "--enable-jit"],
      check: "check",
    });
  },
};
