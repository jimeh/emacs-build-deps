import type { PackageRecipe } from "../index.ts";

export const zstd: PackageRecipe = {
  name: "zstd",
  version: "1.6.0",
  revision: 1,
  source: {
    url: "https://github.com/facebook/zstd/releases/download/v1.6.0/zstd-1.6.0.tar.gz",
    sha256: "2ba599ae2a257976278e7e71e998433a387bfd18aa7b78678229fd5d84f5e9b8",
    directory: "zstd-1.6.0",
  },
  patches: [],
  // The others name more owners of the copyright, and some have their own terms.
  licenses: [
    "LICENSE",
    "lib/common/threading.c",
    "lib/common/xxhash.c",
    "lib/dictBuilder/divsufsort.c",
  ],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  downloadedTools: { "macos-arm64": ["cmake"], "macos-x86_64": ["cmake"] },
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  libraries: [{ file: "libzstd.1.dylib", links: ["libzstd.dylib"] }],
  headers: ["zdict.h", "zstd.h", "zstd_errors.h"],
  pkgConfig: ["libzstd.pc"],
  async build({ cmake }) {
    await cmake({
      // The file at the top does not turn the tests on.
      directory: "build/cmake",
      configure: [
        // The tests need the static library. That and the program are not shipped.
        "-DZSTD_BUILD_PROGRAMS=OFF",
        "-DZSTD_BUILD_TESTS=ON",
        // The first test measures each function, and once is enough. The others try random
        // input. Without a limit they take many minutes, and without a seed every build would
        // test something else.
        "-DZSTD_FULLBENCH_FLAGS=-i1",
        "-DZSTD_FUZZER_FLAGS=-s1;-T30s",
        "-DZSTD_ZSTREAM_FLAGS=-s1;-T30s",
      ],
    });
  },
};
