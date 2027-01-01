import type { PackageRecipe } from "../index.ts";

export const libdatrie: PackageRecipe = {
  name: "libdatrie",
  version: "0.2.14",
  revision: 1,
  source: {
    url: "https://github.com/tlwg/libdatrie/releases/download/v0.2.14/libdatrie-0.2.14.tar.xz",
    sha256: "f04095010518635b51c2313efa4f290b7db828d6273e39b2b8858f859dfe81d5",
    directory: "libdatrie-0.2.14",
  },
  patches: [],
  licenses: [
    "COPYING",
    // COPYING does not name the owners of the copyright, but this does.
    "datrie/trie.c",
  ],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  libraries: [{ file: "libdatrie.1.dylib", links: ["libdatrie.dylib"] }],
  headers: ["datrie"],
  pkgConfig: ["datrie-0.2.pc"],
  async build({ configureMake }) {
    await configureMake({
      configure: ["--disable-static", "--disable-doxygen-doc"],
      check: "check",
    });
  },
};
