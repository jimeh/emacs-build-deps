import type { PackageRecipe } from "../index.ts";

const frameworks = "/System/Library/Frameworks";

export const cairo: PackageRecipe = {
  name: "cairo",
  version: "1.18.6",
  revision: 1,
  source: {
    url: "https://cairographics.org/releases/cairo-1.18.6.tar.xz",
    sha256: "1c767308174337a74694da0f3ec069c271452163a1ef4540964c50c301f157d4",
    directory: "cairo-1.18.6",
  },
  patches: ["tests-macos.patch"],
  licenses: [
    "COPYING",
    "COPYING-LGPL-2.1",
    "COPYING-MPL-1.1",
    // Parts of the library have another license, which is only in these files.
    "src/cairo-freelist.c",
    "src/cairo-mono-scan-converter.c",
    "src/cairo-pattern.c",
    "src/cairo-time-private.h",
    "src/cairo-time.c",
    "src/cairo-tor-scan-converter.c",
  ],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["python3"],
  downloadedTools: {
    "macos-arm64": ["meson", "ninja", "pkgconf"],
    "macos-x86_64": ["meson", "ninja", "pkgconf"],
  },
  buildDependencies: [],
  runtimeDependencies: ["glib", "libpng", "pixman", "zlib"],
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
    {
      path: `${frameworks}/ImageIO.framework/Versions/A/ImageIO`,
      headers: ["ImageIO/ImageIO.h"],
    },
  ],
  libraries: [
    { file: "libcairo.2.dylib", links: ["libcairo.dylib"] },
    { file: "libcairo-gobject.2.dylib", links: ["libcairo-gobject.dylib"] },
  ],
  headers: ["cairo"],
  pkgConfig: [
    "cairo.pc",
    "cairo-gobject.pc",
    "cairo-pdf.pc",
    "cairo-png.pc",
    "cairo-ps.pc",
    "cairo-quartz-font.pc",
    "cairo-quartz-image.pc",
    "cairo-quartz.pc",
    "cairo-script.pc",
    "cairo-svg.pc",
    "cairo-tee.pc",
  ],
  async build({ meson, prefix, run }) {
    await meson({
      configure: [
        "-Dquartz=enabled",
        "-Dpng=enabled",
        "-Dzlib=enabled",
        "-Dglib=enabled",
        // Pango gets its fonts from CoreText.
        "-Dfontconfig=disabled",
        "-Dfreetype=disabled",
        "-Dxcb=disabled",
        "-Dxlib=disabled",
        // For a surface that records drawing, for tests, and for debugging.
        "-Dlzo=disabled",
        "-Dspectre=disabled",
        "-Dsymbol-lookup=disabled",
        // "enabled" would also need Ghostscript.
        "-Dtests=auto",
      ],
    });
    // The package does not have the library of this header.
    await run(["rm", `${prefix}/include/cairo/cairo-script-interpreter.h`]);
  },
};
