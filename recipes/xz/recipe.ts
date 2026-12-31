import type { PackageRecipe } from "../index.ts";

export const xz: PackageRecipe = {
  name: "xz",
  version: "5.8.5",
  revision: 1,
  source: {
    url: "https://github.com/tukaani-project/xz/releases/download/v5.8.5/xz-5.8.5.tar.gz",
    sha256: "7393bd41ebac79c9817547f27b599a55db5574978f5902453f5a9e6665fec789",
    directory: "xz-5.8.5",
  },
  patches: [],
  // The programs have other licenses, but only the library is shipped.
  licenses: ["COPYING", "COPYING.0BSD"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  libraries: [{ file: "liblzma.5.dylib", links: ["liblzma.dylib"] }],
  headers: ["lzma", "lzma.h"],
  pkgConfig: ["liblzma.pc"],
  async build({ configureMake }) {
    await configureMake({
      configure: ["--disable-static", "--disable-nls", "--disable-doc", "--disable-scripts"],
      check: "check",
    });
  },
};
