import type { PackageRecipe } from "../index.ts";

export const fribidi: PackageRecipe = {
  name: "fribidi",
  version: "1.0.18",
  revision: 1,
  source: {
    url: "https://github.com/fribidi/fribidi/releases/download/v1.0.18/fribidi-1.0.18.tar.xz",
    sha256: "1de5e8073d035388b71d0b2d452b1da1f8caeea8a7702997b401fe1b6250727f",
    directory: "fribidi-1.0.18",
  },
  patches: [],
  licenses: ["COPYING", "NOTICES.txt"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["python3"],
  downloadedTools: {
    "macos-arm64": ["meson", "ninja"],
    "macos-x86_64": ["meson", "ninja"],
  },
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  libraries: [{ file: "libfribidi.0.dylib", links: ["libfribidi.dylib"] }],
  headers: ["fribidi"],
  pkgConfig: ["fribidi.pc"],
  async build({ meson, writeNotices }) {
    await writeNotices(["lib"]);
    // The tests need the program, which is not shipped.
    await meson({ configure: ["-Ddocs=false"] });
  },
};
