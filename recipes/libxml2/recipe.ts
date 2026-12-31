import type { PackageRecipe } from "../index.ts";

export const libxml2: PackageRecipe = {
  name: "libxml2",
  version: "2.15.4",
  revision: 1,
  source: {
    url: "https://download.gnome.org/sources/libxml2/2.15/libxml2-2.15.4.tar.xz",
    sha256: "98087fd181d9070724f3fbc65c7377db03038eb92bd882374daff44940138821",
    directory: "libxml2-2.15.4",
  },
  patches: [],
  // The last three have their own terms.
  licenses: ["Copyright", "dict.c", "list.c", "timsort.h"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [{ path: "/usr/lib/libiconv.2.dylib", headers: ["iconv.h"] }],
  libraries: [{ file: "libxml2.16.dylib", links: ["libxml2.dylib"] }],
  headers: ["libxml2"],
  pkgConfig: ["libxml-2.0.pc"],
  async build({ configureMake }) {
    await configureMake({
      configure: [
        "--disable-static",
        "--without-python",
        "--with-schematron",
        // The library contains the path of the default catalog, which must not be in the
        // prefix of the build. macOS has no such file, but a user can add one.
        "--sysconfdir=/etc",
        // configure stops without this program, but only uses it for options that are off.
        "PKG_CONFIG=/usr/bin/true",
      ],
      check: "check",
    });
  },
};
