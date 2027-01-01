import type { PackageRecipe } from "../index.ts";

export const gnutls: PackageRecipe = {
  name: "gnutls",
  version: "3.8.14",
  revision: 1,
  source: {
    url: "https://www.gnupg.org/ftp/gcrypt/gnutls/v3.8/gnutls-3.8.14.tar.xz",
    sha256: "7e2d258071f5db9620aa7ff34259331d004f7beafa3eb18560cfaf60acfbf02a",
    directory: "gnutls-3.8.14",
  },
  patches: ["no-timeout.patch", "ocsp-attime.patch"],
  licenses: [
    "COPYING.LESSERv2",
    // Some files come from Nettle. Their terms are version 2 or later of the GPL, or version 3
    // or later of the LGPL. This is version 3 of the GPL, and the second file has the notice.
    "COPYING",
    "lib/nettle/int/mpn-base256.c",
    // The assembly for both processors. license.txt has the terms, but not all notices that
    // the files have. The second one is only in SHA-2 for arm64, and the last one in the code
    // for processors of VIA. All others have the notice that sha256-armv8.S begins with.
    "lib/accelerated/x86/license.txt",
    "lib/accelerated/aarch64/macosx/sha256-armv8.S",
    "lib/accelerated/x86/macosx/e_padlock-x86_64.s",
    // These parts have their own terms.
    "lib/crau/LICENSE",
    "lib/extras/randomart.c",
    "lib/inih/LICENSE.txt",
    "lib/nettle/gost/cmac-kuznyechik.c",
    "lib/nettle/gost/cmac-magma.c",
    "lib/nettle/gost/gost-wrap.c",
    "lib/nettle/gost/gost28147.c",
    "lib/nettle/gost/magma.c",
  ],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: ["gmp", "libidn2", "libtasn1", "libunistring", "nettle", "p11-kit", "zlib"],
  // Only the search for certificates in the keychain would use them, and that is off.
  systemLibraries: [
    {
      path: "/System/Library/Frameworks/CoreFoundation.framework/Versions/A/CoreFoundation",
      headers: ["CoreFoundation/CoreFoundation.h"],
    },
    {
      path: "/System/Library/Frameworks/Security.framework/Versions/A/Security",
      headers: ["Security/Security.h"],
    },
  ],
  libraries: [{ file: "libgnutls.30.dylib", links: ["libgnutls.dylib"] }],
  headers: ["gnutls"],
  pkgConfig: ["gnutls.pc"],
  localSockets: true,
  async build({ dependencies, configureMake }) {
    await configureMake({
      configure: [
        "--disable-static",
        "--disable-cxx",
        "--disable-doc",
        "--disable-libdane",
        "--disable-nls",
        "--with-p11-kit",
        "--with-zlib=link",
        "--without-brotli",
        "--without-leancrypto",
        "--without-tpm",
        "--without-tpm2",
        "--without-zstd",
        // For the configuration of the administrator, in /etc/gnutls.
        "--sysconfdir=/etc",
        // This file is part of macOS. By default, GnuTLS would trust every certificate that
        // has a setting in the keychain, also if the setting is to never trust it.
        "--with-default-trust-store-file=/etc/ssl/cert.pem",
        "--with-default-trust-store-pkcs11=pkcs11:",
        // This function is new in macOS 15.4.
        "ac_cv_func_strchrnul=no",
        "gl_cv_onwards_func_strchrnul=future OS version",
        // There is no pkg-config, so these are the answers that it would give. A program
        // that always succeeds would also promise libraries that are not there, and then
        // some tests do not compile.
        "PKG_CONFIG=/usr/bin/false",
        "HOGWEED_CFLAGS= ",
        "HOGWEED_LIBS=-lhogweed -lnettle -lgmp",
        "LIBIDN2_CFLAGS= ",
        "LIBIDN2_LIBS=-lidn2",
        "LIBTASN1_CFLAGS= ",
        "LIBTASN1_LIBS=-ltasn1",
        "NETTLE_CFLAGS= ",
        "NETTLE_LIBS=-lnettle",
        `P11_KIT_CFLAGS=-I${dependencies["p11-kit"]}/include/p11-kit-1`,
        "P11_KIT_LIBS=-lp11-kit",
        "ZLIB_CFLAGS= ",
        "ZLIB_LIBS=-lz",
      ],
      check: "check",
    });
  },
};
