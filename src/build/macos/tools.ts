import type { Platform, Recipe, ToolName } from "../../recipe.ts";
import type { Download } from "../../source.ts";

/** A program that a build downloads, because macOS and Xcode do not have it. */
export interface Tool extends Download {
  version: string;
  /** The directory of the programs in the archive. */
  directory: string;
  /** What the build needs from that directory. */
  programs: readonly string[];
  /** A script that makes the programs, if the archive does not have them ready to use. */
  prepare?: string;
}

const rustVersion = "1.101.0";

/** Rust installs its parts into one directory. This moves what a build needs to the compiler. */
function rust(target: string, sha256: string): Tool {
  const directory = `rust-${rustVersion}-${target}`;
  return {
    version: rustVersion,
    url: `https://static.rust-lang.org/dist/${directory}.tar.xz`,
    sha256,
    directory: `${directory}/rustc/bin`,
    programs: ["cargo", "rustc"],
    prepare: `cd ${directory}
mv cargo/bin/cargo rustc/bin
mv rust-std-${target}/lib/rustlib/${target}/lib rustc/lib/rustlib/${target}`,
  };
}

// These run during a build, and nothing of them is shipped. Compare a new checksum with
// one that the project publishes somewhere else.
const tools: Readonly<Record<ToolName, Tool>> = {
  // A library that only the tests of dav1d use. The version is the one in its checkasm.wrap.
  checkasm: {
    version: "1.2.0",
    url: "https://code.videolan.org/videolan/checkasm/-/archive/v1.2.0/checkasm-v1.2.0.tar.gz",
    sha256: "bfcbcd769cb4c03e196a4802c303acab7cc22010e846821f0385400775cc7616",
    directory: "bin",
    programs: ["copy-checkasm"],
    prepare: `mkdir bin
cat >bin/copy-checkasm <<'END'
#!/bin/sh
exec cp -R "$(dirname "$0")/../checkasm-v1.2.0" "$1"
END
chmod +x bin/copy-checkasm`,
  },
  cmake: {
    version: "4.5.2",
    url: "https://github.com/Kitware/CMake/releases/download/v4.5.2/cmake-4.5.2-macos-universal.tar.gz",
    sha256: "55d0cc30ab949dfa074a84cce5b90b45554ed035e032cd6470bc8dae09e86778",
    directory: "cmake-4.5.2-macos-universal/CMake.app/Contents/bin",
    programs: ["cmake", "ctest"],
  },
  // Two scripts that other packages need to compile against GLib. They come from its source,
  // because the package has no programs. Use the version of the package.
  "glib-tools": {
    version: "2.90.3",
    url: "https://download.gnome.org/sources/glib/2.90/glib-2.90.3.tar.xz",
    sha256: "03210c169b2e5f122fd7e12070c7423f4fbf9139cecdeb9c6a11ef4d46773574",
    directory: "bin",
    programs: ["glib-genmarshal", "glib-mkenums"],
    prepare: `mkdir bin
for name in glib-genmarshal glib-mkenums; do
  sed -e 's|@PYTHON@|/usr/bin/env python3|' -e 's|@VERSION@|2.90.3|' \\
    "glib-2.90.3/gobject/$name.in" >"bin/$name"
  chmod +x "bin/$name"
done`,
  },
  // Later versions need Python 3.10, and Xcode has 3.9.
  meson: {
    version: "1.11.2",
    url: "https://github.com/mesonbuild/meson/releases/download/1.11.2/meson-1.11.2.tar.gz",
    sha256: "698feae069cef3ecd4d7aaf281d7df359bdfcf555a9a1564383d3b913fa8a736",
    directory: "meson-1.11.2",
    programs: ["meson.py"],
  },
  // Only for x86_64. The project has no program for arm64.
  nasm: {
    version: "3.02",
    url: "https://www.nasm.us/pub/nasm/releasebuilds/3.02/macosx/nasm-3.02-macosx.zip",
    sha256: "4c1bbb09853f5f5ffc9b7832cbc9366c4761bc79ce7ffb148b0e427e5f3fa114",
    directory: "nasm-3.02",
    programs: ["nasm"],
  },
  ninja: {
    version: "1.13.2",
    url: "https://github.com/ninja-build/ninja/releases/download/v1.13.2/ninja-mac.zip",
    sha256: "c99048673aa765960a99cf10c6ddb9f1fad506099ff0a0e137ad8960a88f321b",
    directory: ".",
    programs: ["ninja"],
  },
  // The project has no program for macOS. Its configure script takes longer than the compiler.
  pkgconf: {
    version: "3.0.11",
    url: "https://github.com/pkgconf/pkgconf/releases/download/pkgconf-3.0.11/pkgconf-3.0.11.tar.xz",
    sha256: "d0cd841bc8e55b9da888106c00dc256d05b7d1d8e5a46f4be4eb4c5125bd2dc4",
    directory: "bin",
    programs: ["pkg-config"],
    prepare: `mkdir bin
cd pkgconf-3.0.11
cat >libpkgconf/config.h <<'END'
#define HAVE_DECL_GETC_UNLOCKED 1
#define HAVE_DECL_MKDTEMP 1
#define HAVE_DECL_NL_LANGINFO_L 0
#define HAVE_DECL_PLEDGE 0
#define HAVE_DECL_READLINKAT 1
#define HAVE_DECL_REALLOCARRAY 0
#define HAVE_DECL_STRCASECMP 1
#define HAVE_DECL_STRDUP 1
#define HAVE_DECL_STRNCASECMP 1
#define HAVE_DECL_STRNDUP 1
#define HAVE_DECL_UNVEIL 0
#define HAVE_STRNDUP 1
#define PACKAGE_BUGREPORT ""
#define PACKAGE_NAME "pkgconf"
#define PACKAGE_VERSION "3.0.11"
#define PERSONALITY_PATH "/var/empty"
#define PKG_DEFAULT_PATH "/var/empty"
#define SYSTEM_INCLUDEDIR "/usr/include"
#define SYSTEM_LIBDIR "/usr/lib"
END
cc -O1 -w -D_DARWIN_C_SOURCE -I. -Icli -o ../bin/pkg-config \\
  cli/core.c cli/getopt_long.c cli/main.c cli/renderer-msvc.c libpkgconf/*.c`,
  },
  "rust-arm64": rust(
    "aarch64-apple-darwin",
    "c0fdffa51b000e7f7a4bb80d3d230a83cf2da4d7161793093d379fe8c1ec2a9e",
  ),
  "rust-x86_64": rust(
    "x86_64-apple-darwin",
    "279c17ca6467d205bac29a80c2fdb9d9bb70b72c8228fa81614700deae88c404",
  ),
  // The package libdatrie has no programs. Use its version.
  trietool: {
    version: "0.2.14",
    url: "https://github.com/tlwg/libdatrie/releases/download/v0.2.14/libdatrie-0.2.14.tar.xz",
    sha256: "f04095010518635b51c2313efa4f290b7db828d6273e39b2b8858f859dfe81d5",
    directory: "bin",
    programs: ["trietool"],
    prepare: `mkdir bin
cd libdatrie-0.2.14
touch config.h
cc -O1 -w -DHAVE_LANGINFO_CODESET '-DVERSION="0.2.14"' -I. -o ../bin/trietool \\
  tools/trietool.c datrie/*.c -liconv`,
  },
};

/** The tools that a build of the package on this platform downloads, by name. */
export function downloadedTools(recipe: Recipe, platform: Platform): Record<string, Tool> {
  const names = recipe.downloadedTools?.[platform] ?? [];
  return Object.fromEntries(names.map((name) => [name, tools[name]]));
}

/** What the manifest records. A change of it changes the build key. */
export function describeTool({ version, url, sha256 }: Tool): string {
  return `${version} from ${url} with the SHA-256 digest ${sha256}`;
}
