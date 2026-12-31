import type { PackageRecipe } from "../index.ts";

export const libunistring: PackageRecipe = {
  name: "libunistring",
  version: "1.5",
  revision: 1,
  source: {
    url: "https://ftpmirror.gnu.org/libunistring/libunistring-1.5.tar.xz",
    sha256: "fe89007a8a414ae4790b816b86859e877d3ab135db3c37f06541ff7e85ac344b",
    directory: "libunistring-1.5",
  },
  patches: ["system-iconv.patch"],
  licenses: ["COPYING", "COPYING.LIB"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: [],
  // It asks macOS for the language and the encoding of the user.
  systemLibraries: [
    {
      path: "/System/Library/Frameworks/CoreFoundation.framework/Versions/A/CoreFoundation",
      headers: ["CoreFoundation/CoreFoundation.h"],
    },
    {
      path: "/System/Library/Frameworks/CoreServices.framework/Versions/A/CoreServices",
      headers: ["CoreServices/CoreServices.h"],
    },
    { path: "/usr/lib/libiconv.2.dylib", headers: ["iconv.h"] },
  ],
  libraries: [{ file: "libunistring.5.dylib", links: ["libunistring.dylib"] }],
  headers: [
    "unicase.h",
    "uniconv.h",
    "unictype.h",
    "unigbrk.h",
    "unilbrk.h",
    "unimetadata.h",
    "uniname.h",
    "uninorm.h",
    "unistdio.h",
    "unistr.h",
    "unistring",
    "unitypes.h",
    "uniwbrk.h",
    "uniwidth.h",
  ],
  pkgConfig: [],
  async build({ configureMake }) {
    await configureMake({
      configure: [
        "--disable-static",
        // The check for this fails since macOS 14.4, and then the library has no iconv at
        // all. system-iconv.patch explains the difference.
        "am_cv_func_iconv_works=yes",
      ],
      check: "check",
    });
  },
};
