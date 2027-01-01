import type { PackageRecipe } from "../index.ts";

export const gdkPixbuf: PackageRecipe = {
  name: "gdk-pixbuf",
  version: "2.44.8",
  revision: 1,
  source: {
    url: "https://download.gnome.org/sources/gdk-pixbuf/2.44/gdk-pixbuf-2.44.8.tar.xz",
    sha256: "919f529512961a12e81cd4b4b466a48c3933469e7f9a310c6513cd4fb252ba3c",
    directory: "gdk-pixbuf-2.44.8",
  },
  patches: [
    "no-prefix.patch",
    "no-resource-tests.patch",
    "no-translations.patch",
    "tests-macos.patch",
  ],
  licenses: ["COPYING", "NOTICES.txt"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["python3"],
  downloadedTools: {
    "macos-arm64": ["glib-tools", "meson", "ninja", "pkgconf"],
    "macos-x86_64": ["glib-tools", "meson", "ninja", "pkgconf"],
  },
  buildDependencies: [],
  runtimeDependencies: ["glib", "libjpeg-turbo", "libpng"],
  systemLibraries: [],
  libraries: [{ file: "libgdk_pixbuf-2.0.0.dylib", links: ["libgdk_pixbuf-2.0.dylib"] }],
  headers: ["gdk-pixbuf-2.0"],
  pkgConfig: ["gdk-pixbuf-2.0.pc"],
  async build({ meson, writeNotices }) {
    await writeNotices(["gdk-pixbuf"]);
    await meson({
      configure: [
        // Emacs only gets finished images of librsvg from this library. These two formats are
        // in the library. Every other one would be a file that it looks for at run time.
        "-Dbuiltin_loaders=png,jpeg",
        "-Dpng=enabled",
        "-Djpeg=enabled",
        "-Dgif=disabled",
        "-Dtiff=disabled",
        "-Dglycin=disabled",
        "-Dothers=disabled",
        "-Dintrospection=disabled",
        "-Dman=false",
        "-Dthumbnailer=disabled",
        "-Dinstalled_tests=false",
      ],
    });
  },
};
