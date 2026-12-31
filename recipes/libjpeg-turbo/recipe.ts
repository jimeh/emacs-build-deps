import type { PackageRecipe } from "../index.ts";

export const libjpegTurbo: PackageRecipe = {
  name: "libjpeg-turbo",
  version: "3.2.2",
  revision: 1,
  source: {
    url: "https://github.com/libjpeg-turbo/libjpeg-turbo/releases/download/3.2.2/libjpeg-turbo-3.2.2.tar.gz",
    sha256: "6d47c2b56790451c118a7a5d6a905c7a0f0ca51ba7adeaf5321f576d95ed385a",
    directory: "libjpeg-turbo-3.2.2",
  },
  patches: [],
  licenses: ["LICENSE.md", "README.ijg"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  // Only the code for x86_64 is in the language of NASM.
  downloadedTools: { "macos-arm64": ["cmake"], "macos-x86_64": ["cmake", "nasm"] },
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  libraries: [{ file: "libjpeg.62.dylib", links: ["libjpeg.dylib"] }],
  headers: ["jconfig.h", "jerror.h", "jmorecfg.h", "jpeglib.h"],
  pkgConfig: ["libjpeg.pc"],
  async build({ cmake }) {
    await cmake({
      configure: [
        "-DENABLE_STATIC=OFF",
        "-DWITH_TURBOJPEG=OFF",
        // Without this, a missing assembler gives a slow library and only a warning.
        "-DREQUIRE_SIMD=ON",
      ],
    });
  },
};
