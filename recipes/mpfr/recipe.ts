import type { PackageRecipe } from "../index.ts";

export const mpfr: PackageRecipe = {
  name: "mpfr",
  version: "4.2.2",
  revision: 1,
  source: {
    url: "https://ftpmirror.gnu.org/mpfr/mpfr-4.2.2.tar.xz",
    sha256: "b67ba0383ef7e8a8563734e2e889ef5ec3c3b898a01d00fa0a6869ad81c6ce01",
    directory: "mpfr-4.2.2",
  },
  patches: [],
  licenses: ["COPYING", "COPYING.LESSER"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: ["gmp"],
  systemLibraries: [],
  libraries: [{ file: "libmpfr.6.dylib", links: ["libmpfr.dylib"] }],
  headers: ["mpf2mpfr.h", "mpfr.h"],
  pkgConfig: ["mpfr.pc"],
  async build({ configureMake }) {
    await configureMake({ configure: ["--disable-static"], check: "check" });
  },
};
