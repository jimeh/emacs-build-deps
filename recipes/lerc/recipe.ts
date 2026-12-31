import type { PackageRecipe } from "../index.ts";

export const lerc: PackageRecipe = {
  name: "lerc",
  version: "4.3.1",
  revision: 1,
  source: {
    url: "https://github.com/Esri/lerc/archive/refs/tags/v4.3.1.tar.gz",
    sha256: "38daedd29f8ad4648fe7176a5a0a846b6b9472d26ada08c626dde899cece0806",
    directory: "lerc-4.3.1",
  },
  patches: ["add-test.patch"],
  licenses: ["LICENSE", "NOTICE"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  downloadedTools: { "macos-arm64": ["cmake"], "macos-x86_64": ["cmake"] },
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [{ path: "/usr/lib/libc++.1.dylib", headers: [] }],
  libraries: [{ file: "libLerc.4.dylib", links: ["libLerc.dylib"] }],
  headers: ["Lerc_c_api.h", "Lerc_types.h"],
  pkgConfig: ["Lerc.pc"],
  async build({ cmake }) {
    await cmake({ configure: [] });
  },
};
