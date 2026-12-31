import type { PackageRecipe } from "../index.ts";

export const gmp: PackageRecipe = {
  name: "gmp",
  version: "6.3.0",
  revision: 1,
  source: {
    url: "https://ftpmirror.gnu.org/gmp/gmp-6.3.0.tar.xz",
    sha256: "a3c2b80201b89e68616f4ad30bc66aee4927c3ce50e33929ca819d5c43538898",
    directory: "gmp-6.3.0",
  },
  patches: ["no-build-paths.patch"],
  licenses: ["COPYING", "COPYING.LESSERv3", "COPYINGv2", "COPYINGv3"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make", "m4"],
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  libraries: [{ file: "libgmp.10.dylib", links: ["libgmp.dylib"] }],
  headers: ["gmp.h"],
  pkgConfig: ["gmp.pc"],
  async build({ configureMake }) {
    // Without this, GMP uses every instruction of the processor that builds it.
    // The option only does something for x86, where the library then chooses the
    // code for the processor when it starts.
    await configureMake({
      configure: ["--disable-static", "--enable-fat"],
      check: "check",
    });
  },
};
