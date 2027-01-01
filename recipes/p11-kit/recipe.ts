import { join } from "node:path";
import type { PackageRecipe } from "../index.ts";

export const p11Kit: PackageRecipe = {
  name: "p11-kit",
  version: "0.26.6",
  revision: 1,
  source: {
    url: "https://github.com/p11-glue/p11-kit/releases/download/0.26.6/p11-kit-0.26.6.tar.xz",
    sha256: "5fda95dc89964af32dbd8e01b139c166717cf96c4fee3d601bcd60bdb23d23c6",
    directory: "p11-kit-0.26.6",
  },
  patches: ["no-debug-information.patch", "pkg-config.patch", "tests-sandbox.patch"],
  licenses: [
    "COPYING",
    // COPYING does not name the owners of the copyright, but these do.
    "common/vsock.c",
    "p11-kit/modules.c",
    // These have their own terms.
    "common/base64.c",
    "common/hash.c",
    "common/pkcs11.h",
  ],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [{ path: "/usr/lib/libffi.dylib", headers: ["ffi/ffi.h"] }],
  libraries: [{ file: "libp11-kit.0.dylib", links: ["libp11-kit.dylib"] }],
  headers: ["p11-kit-1"],
  pkgConfig: ["p11-kit-1.pc"],
  localSockets: true,
  async build({ prefix, configureMake }) {
    // The library looks here for the configuration that packages install, and for modules
    // without an absolute path. Every Mac has this directory, it is empty, and only root
    // can write to it.
    const packages = "/var/empty";
    await configureMake({
      configure: [
        "--disable-static",
        "--disable-doc-html",
        "--disable-nls",
        // The module with the CA certificates is a plugin that Emacs does not need. Its
        // tests do not link on macOS if only one of these is off.
        "--disable-trust-module",
        "--without-libtasn1",
        "--without-bash-completion",
        "--without-systemd",
        // For the configuration of the administrator, in /etc/pkcs11.
        "--sysconfdir=/etc",
        `--with-module-config=${packages}`,
        `--with-module-path=${packages}`,
        // configure stops without this program, but only asks it for libffi.
        "PKG_CONFIG=/usr/bin/true",
        "LIBFFI_CFLAGS=-iwithsysroot/usr/include/ffi",
        "LIBFFI_LIBS=-lffi",
      ],
      check: "check",
      // These files are not shipped, and the build cannot write to the real directories.
      install: [
        `p11_module_path=${join(prefix, "lib/pkcs11")}`,
        `p11_package_config_modules=${join(prefix, "share/p11-kit/modules")}`,
        `p11_system_config=${join(prefix, "etc/pkcs11")}`,
      ],
    });
  },
};
