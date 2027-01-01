import type { PackageRecipe } from "../index.ts";

const frameworks = "/System/Library/Frameworks";

export const harfbuzz: PackageRecipe = {
  name: "harfbuzz",
  version: "15.2.0",
  revision: 1,
  source: {
    url: "https://github.com/harfbuzz/harfbuzz/releases/download/15.2.0/harfbuzz-15.2.0.tar.xz",
    sha256: "e2ec49090744383cdbe7df808c1cedaafba06a97be8dc4211fe546ba585f12cb",
    directory: "harfbuzz-15.2.0",
  },
  patches: ["tests-coretext.patch", "unicode-license.patch"],
  licenses: ["COPYING", "LICENSES/Unicode-3.0.txt", "NOTICES.txt"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["python3"],
  downloadedTools: {
    "macos-arm64": ["meson", "ninja", "pkgconf"],
    "macos-x86_64": ["meson", "ninja", "pkgconf"],
  },
  buildDependencies: [],
  runtimeDependencies: ["glib", "graphite2"],
  systemLibraries: [
    { path: "/usr/lib/libc++.1.dylib", headers: [] },
    {
      path: `${frameworks}/CoreFoundation.framework/Versions/A/CoreFoundation`,
      headers: ["CoreFoundation/CoreFoundation.h"],
    },
    {
      path: `${frameworks}/CoreGraphics.framework/Versions/A/CoreGraphics`,
      headers: ["CoreGraphics/CoreGraphics.h"],
    },
    {
      path: `${frameworks}/CoreText.framework/Versions/A/CoreText`,
      headers: ["CoreText/CoreText.h"],
    },
  ],
  libraries: [{ file: "libharfbuzz.0.dylib", links: ["libharfbuzz.dylib"] }],
  headers: ["harfbuzz"],
  pkgConfig: ["harfbuzz.pc"],
  async build({ meson, writeNotices }) {
    await writeNotices(["src"]);
    await meson({
      configure: [
        "-Dcoretext=enabled",
        "-Dglib=enabled",
        "-Dgraphite2=enabled",
        // Pango gets its fonts from CoreText.
        "-Dfreetype=disabled",
        "-Dgobject=disabled",
        "-Dicu=disabled",
        "-Dintrospection=disabled",
        "-Ddocs=disabled",
        // For more libraries and programs, which Pango does not use.
        "-Dcairo=disabled",
        "-Dchafa=disabled",
        "-Dpng=disabled",
        "-Dzlib=disabled",
        "-Dgpu=disabled",
        "-Draster=disabled",
        "-Dvector=disabled",
        "-Dsubset=disabled",
        // The tests of shaping need the program hb-shape. The package does not have it.
        "-Dutilities=enabled",
      ],
    });
  },
};
