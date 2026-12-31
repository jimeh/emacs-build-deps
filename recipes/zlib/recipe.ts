import type { PackageRecipe } from "../index.ts";

export const zlib: PackageRecipe = {
  name: "zlib",
  version: "1.4",
  revision: 1,
  source: {
    url: "https://github.com/madler/zlib/releases/download/v1.4/zlib-1.4.tar.xz",
    sha256: "4f11c512053d7bab8d9e9b89bde3575add3e4c50a383b42ef6cb837035fc5a7c",
    directory: "zlib-1.4",
  },
  patches: [],
  licenses: ["LICENSE"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  libraries: [{ file: "libz.1.dylib", links: ["libz.dylib"] }],
  headers: ["zconf.h", "zlib.h"],
  pkgConfig: ["zlib.pc"],
  async build({ configureMake }) {
    // This configure is not from Autoconf, and only warns about unknown options.
    await configureMake({ configure: [], check: "check" });
  },
};
