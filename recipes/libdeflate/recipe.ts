import type { PackageRecipe } from "../index.ts";

export const libdeflate: PackageRecipe = {
  name: "libdeflate",
  version: "1.27",
  revision: 1,
  source: {
    url: "https://github.com/ebiggers/libdeflate/releases/download/v1.27/libdeflate-1.27.tar.gz",
    sha256: "fd87458fadf2cbac51d66762c81f41ed7c7a2bb42047f3c4e6cb74675bae9c72",
    directory: "libdeflate-1.27",
  },
  patches: [],
  licenses: ["COPYING"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  downloadedTools: { "macos-arm64": ["cmake"], "macos-x86_64": ["cmake"] },
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  libraries: [{ file: "libdeflate.0.dylib", links: ["libdeflate.dylib"] }],
  headers: ["libdeflate.h"],
  pkgConfig: ["libdeflate.pc"],
  async build({ cmake }) {
    await cmake({
      configure: [
        "-DLIBDEFLATE_BUILD_STATIC_LIB=OFF",
        "-DLIBDEFLATE_BUILD_GZIP=OFF",
        // The tests compare the results with the zlib of macOS.
        "-DLIBDEFLATE_BUILD_TESTS=ON",
      ],
    });
  },
};
