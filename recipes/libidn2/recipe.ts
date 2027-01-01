import type { PackageRecipe } from "../index.ts";

export const libidn2: PackageRecipe = {
  name: "libidn2",
  version: "2.3.8",
  revision: 1,
  source: {
    url: "https://ftpmirror.gnu.org/libidn/libidn2-2.3.8.tar.gz",
    sha256: "f557911bf6171621e1f72ff35f5b1825bb35b52ed45325dcdee931e5d3c0787a",
    directory: "libidn2-2.3.8",
  },
  patches: ["pkg-config.patch"],
  // The library can be used with the first and the second one, or with the third one. The
  // last one is for the data that it contains.
  licenses: ["COPYING", "COPYING.LESSERv3", "COPYINGv2", "COPYING.unicode"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: ["libunistring"],
  systemLibraries: [{ path: "/usr/lib/libiconv.2.dylib", headers: ["iconv.h"] }],
  libraries: [{ file: "libidn2.0.dylib", links: ["libidn2.dylib"] }],
  headers: ["idn2.h"],
  pkgConfig: ["libidn2.pc"],
  async build({ configureMake }) {
    await configureMake({
      configure: [
        "--disable-static",
        "--disable-doc",
        "--disable-nls",
        // As for libunistring, the result must not depend on the build machine.
        "am_cv_func_iconv_works=yes",
      ],
      check: "check",
    });
  },
};
