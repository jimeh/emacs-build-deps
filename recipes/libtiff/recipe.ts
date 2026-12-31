import type { PackageRecipe } from "../index.ts";

export const libtiff: PackageRecipe = {
  name: "libtiff",
  version: "4.7.2",
  revision: 1,
  source: {
    url: "https://download.osgeo.org/libtiff/tiff-4.7.2.tar.gz",
    sha256: "672bd7d10aee4606171afb864f3570b83340f6a33e2c186dc0512f7145ffdf6a",
    directory: "tiff-4.7.2",
  },
  patches: [],
  licenses: ["LICENSE.md"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: ["libjpeg-turbo", "zlib"],
  systemLibraries: [],
  libraries: [{ file: "libtiff.6.dylib", links: ["libtiff.dylib"] }],
  headers: ["tiff.h", "tiffconf.h", "tiffio.h", "tiffvers.h"],
  pkgConfig: ["libtiff-4.pc"],
  async build({ configureMake }) {
    await configureMake({
      configure: [
        "--disable-static",
        "--disable-cxx",
        "--disable-opengl",
        "--disable-docs",
        "--disable-contrib",
        // docs/design.md says what these are for, and why they are missing.
        "--disable-jbig",
        "--disable-lerc",
        "--disable-libdeflate",
        "--disable-lzma",
        "--disable-webp",
        "--disable-zstd",
      ],
      check: "check",
    });
  },
};
