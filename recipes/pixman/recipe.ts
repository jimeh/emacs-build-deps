import type { PackageRecipe } from "../index.ts";

export const pixman: PackageRecipe = {
  name: "pixman",
  version: "0.46.4",
  revision: 1,
  source: {
    url: "https://cairographics.org/releases/pixman-0.46.4.tar.xz",
    sha256: "a098c33924754ad43f981b740f6d576c70f9ed1006e12221b1845431ebce1239",
    directory: "pixman-0.46.4",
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
  libraries: [{ file: "libpixman-1.0.dylib", links: ["libpixman-1.dylib"] }],
  headers: ["pixman-1"],
  pkgConfig: ["pixman-1.pc"],
  async build({ meson, writeNotices }) {
    await writeNotices(["pixman"]);
    await meson({
      // The first three are only for the tests and the examples.
      configure: ["-Dgtk=disabled", "-Dlibpng=disabled", "-Dopenmp=disabled", "-Dtests=enabled"],
    });
  },
};
