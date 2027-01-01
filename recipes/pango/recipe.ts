import type { PackageRecipe } from "../index.ts";

const frameworks = "/System/Library/Frameworks";

export const pango: PackageRecipe = {
  name: "pango",
  version: "1.58.3",
  revision: 1,
  source: {
    url: "https://download.gnome.org/sources/pango/1.58/pango-1.58.3.tar.xz",
    sha256: "bab2411e28bfa926997be9846761ca67f6eb333f57d3bd6ef27fc576f9a38aac",
    directory: "pango-1.58.3",
  },
  patches: ["apache-license.patch", "no-prefix.patch", "no-programs.patch", "tests-coretext.patch"],
  licenses: [
    "COPYING",
    // Parts of the library have another license, which is only in these files.
    "pango/emoji_presentation_scanner.c",
    "pango/pango-script.c",
    "LICENSES/Apache-2.0.txt",
  ],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["python3"],
  downloadedTools: {
    "macos-arm64": ["glib-tools", "meson", "ninja", "pkgconf"],
    "macos-x86_64": ["glib-tools", "meson", "ninja", "pkgconf"],
  },
  buildDependencies: [],
  runtimeDependencies: ["cairo", "fribidi", "glib", "harfbuzz", "libthai"],
  systemLibraries: [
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
  libraries: [
    { file: "libpango-1.0.0.dylib", links: ["libpango-1.0.dylib"] },
    { file: "libpangocairo-1.0.0.dylib", links: ["libpangocairo-1.0.dylib"] },
  ],
  headers: ["pango-1.0"],
  pkgConfig: ["pango.pc", "pangocairo.pc"],
  async build({ meson }) {
    await meson({
      configure: [
        "-Dcairo=enabled",
        "-Dlibthai=enabled",
        // Without these, Pango gets its fonts from CoreText. It then finds the fonts of macOS
        // without a configuration file, and without a cache that the first start has to fill.
        "-Dfontconfig=disabled",
        "-Dfreetype=disabled",
        "-Dxft=disabled",
        "-Dintrospection=disabled",
        "-Dbuild-examples=false",
      ],
    });
  },
};
