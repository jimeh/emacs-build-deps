import type { PackageRecipe } from "../index.ts";

export const libpng: PackageRecipe = {
  name: "libpng",
  version: "1.6.59",
  revision: 2,
  source: {
    url: "https://download.sourceforge.net/libpng/libpng-1.6.59.tar.xz",
    sha256: "d80dd2a38a37f803cb9b6ac7b14bd6e74ddc3b654780a8380bdf93523fdb4389",
    directory: "libpng-1.6.59",
  },
  patches: ["apng.patch"],
  licenses: ["LICENSE"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: ["zlib"],
  systemLibraries: [],
  libraries: [{ file: "libpng16.16.dylib", links: ["libpng16.dylib", "libpng.dylib"] }],
  headers: ["libpng16", "png.h", "pngconf.h", "pnglibconf.h"],
  pkgConfig: ["libpng16.pc", "libpng.pc"],
  async build({ configureMake }) {
    await configureMake({ configure: ["--disable-static"], check: "check" });
  },
};
