import type { PackageRecipe } from "../index.ts";

export const mpc: PackageRecipe = {
  name: "mpc",
  version: "1.4.1",
  revision: 1,
  source: {
    url: "https://ftpmirror.gnu.org/mpc/mpc-1.4.1.tar.xz",
    sha256: "91204cd32f164bd3b7c992d4a6a8ce6519511aadab30f78b6982d0bf8d73e931",
    directory: "mpc-1.4.1",
  },
  patches: [],
  licenses: ["COPYING.LESSER"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: ["gmp", "mpfr"],
  systemLibraries: [],
  libraries: [{ file: "libmpc.3.dylib", links: ["libmpc.dylib"] }],
  headers: ["mpc.h"],
  pkgConfig: ["mpc.pc"],
  async build({ configureMake }) {
    await configureMake({ configure: ["--disable-static"], check: "check" });
  },
};
