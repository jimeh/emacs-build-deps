import type { PackageRecipe } from "../index.ts";

export const lcms2: PackageRecipe = {
  name: "lcms2",
  version: "2.20",
  revision: 1,
  source: {
    url: "https://github.com/mm2/Little-CMS/releases/download/lcms2.20/lcms2-2.20.tar.gz",
    sha256: "18ff5504fa9cc8a2b1f3591180d90ead16c8a2ea78e530523b46eab70e1ca6b9",
    directory: "lcms2-2.20",
  },
  patches: [],
  licenses: ["LICENSE"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  libraries: [{ file: "liblcms2.2.dylib", links: ["liblcms2.dylib"] }],
  headers: ["lcms2.h", "lcms2_plugin.h"],
  pkgConfig: ["lcms2.pc"],
  async build({ prefix, jobs, run }) {
    await run([
      "./configure",
      `--prefix=${prefix}`,
      "--disable-static",
      // These are only for the programs of Little CMS.
      "--without-jpeg",
      "--without-tiff",
      "--without-zlib",
    ]);
    await run(["make", `-j${jobs}`]);
    // The program of the tests loads the installed library.
    await run(["make", "install"]);
    await run(["make", `-j${jobs}`, "check"]);
  },
};
