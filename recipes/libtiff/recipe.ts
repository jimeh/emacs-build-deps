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
  // The others name more owners of the copyright, and some have their own terms.
  licenses: [
    "LICENSE.md",
    "libtiff/tif_fax3.h",
    "libtiff/tif_hash_set.c",
    "libtiff/tif_lerc.c",
    "libtiff/tif_luv.c",
    "libtiff/tif_lzma.c",
    "libtiff/tif_lzw.c",
    "libtiff/tif_ojpeg.c",
    "libtiff/tif_pixarlog.c",
    "libtiff/tif_webp.c",
    "libtiff/tif_zstd.c",
  ],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: ["lerc", "libdeflate", "libjpeg-turbo", "libwebp", "xz", "zlib", "zstd"],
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
        "--disable-jbig",
      ],
      check: "check",
    });
  },
};
