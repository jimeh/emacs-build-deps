import type { PackageRecipe } from "../index.ts";

export const libtasn1: PackageRecipe = {
  name: "libtasn1",
  version: "4.21.0",
  revision: 1,
  source: {
    url: "https://ftpmirror.gnu.org/libtasn1/libtasn1-4.21.0.tar.gz",
    sha256: "1d8a444a223cc5464240777346e125de51d8e6abf0b8bac742ac84609167dc87",
    directory: "libtasn1-4.21.0",
  },
  patches: [],
  // COPYING is only for the programs and the tests.
  licenses: ["COPYING.LESSERv2"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  libraries: [{ file: "libtasn1.6.dylib", links: ["libtasn1.dylib"] }],
  headers: ["libtasn1.h"],
  pkgConfig: ["libtasn1.pc"],
  async build({ configureMake }) {
    await configureMake({ configure: ["--disable-static", "--disable-doc"], check: "check" });
  },
};
