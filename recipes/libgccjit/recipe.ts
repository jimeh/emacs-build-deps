import { dirname, join, relative } from "node:path";
import type { PackageRecipe } from "../index.ts";

// The library passes all of these to the linker for every compiled library, so each one
// must be there. They have the functions for what the processor has no instruction for,
// for thread-local variables, and for pointers to nested functions.
const supportArchives = ["libgcc.a", "libemutls_w.a", "libheapt_w.a"];

export const libgccjit: PackageRecipe = {
  name: "libgccjit",
  version: "16.2.0",
  revision: 1,
  source: {
    url: "https://ftpmirror.gnu.org/gcc/gcc-16.2.0/gcc-16.2.0.tar.xz",
    sha256: "e6738e29597f733270731aa90600f37ffdc045079dfc27ec7e8192cc81085c3e",
    directory: "gcc-16.2.0",
  },
  patches: ["darwin-arm64.patch", "macos-27.patch", "libcxx.patch", "relocatable.patch"],
  licenses: [
    "COPYING3",
    // The exception for what libgcc.a adds to compiled code.
    "COPYING.RUNTIME",
    // For parts of libiberty and libgcc.
    "COPYING.LIB",
    // These two are linked into the library, and have their own terms.
    "contrib/unicode/unicode-license.txt",
    "libbacktrace/backtrace.h",
  ],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: ["gmp", "mpc", "mpfr", "zlib"],
  systemLibraries: [
    { path: "/usr/lib/libiconv.2.dylib", headers: ["iconv.h"] },
    // The names of its functions are in src/build/macos/cxx.ts.
    { path: "/usr/lib/libc++.1.dylib", headers: [] },
  ],
  libraries: [{ file: "libgccjit.0.dylib", links: ["libgccjit.dylib"] }],
  headers: ["libgccjit++.h", "libgccjit.h"],
  pkgConfig: [],
  supportArchives: supportArchives.map((file) => `gccjit/${file}`),
  async build({ source, prefix, dependencies, jobs, platform, run }) {
    const cpu = platform === "macos-arm64" ? "aarch64" : "x86_64";
    // Without a version, the defaults would follow the system of the build machine.
    const triple = `${cpu}-apple-darwin21`;
    // GCC does not support a build inside of its source.
    const objects = join(dirname(source), "objects");
    const staging = join(dirname(source), "staging");
    // The library contains this path, and looks for programs there. Every Mac has
    // this directory, it is empty, and only root can write to it.
    const compiledPrefix = "/var/empty";

    await run(["mkdir", objects]);
    await run(
      [
        // The messages of GCC contain the names of its files as this path has them.
        relative(objects, join(source, "configure")),
        `--prefix=${compiledPrefix}`,
        `--build=${triple}`,
        "--enable-languages=jit",
        "--enable-host-shared",
        "--enable-checking=release",
        "--with-gcc-major-version-only",
        // Every compiled library would get an rpath for each support directory.
        "--disable-darwin-at-rpath",
        "--disable-bootstrap",
        "--disable-multilib",
        "--disable-nls",
        "--disable-lto",
        "--disable-plugin",
        "--disable-fixincludes",
        "--disable-libatomic",
        "--disable-libcc1",
        "--disable-libgomp",
        "--disable-libitm",
        "--disable-libquadmath",
        "--disable-libsanitizer",
        "--disable-libssp",
        "--disable-libstdcxx",
        "--disable-libvtv",
        "--with-system-zlib",
        "--without-isl",
        "--without-zstd",
        `--with-gmp=${dependencies["gmp"]}`,
        `--with-mpc=${dependencies["mpc"]}`,
        `--with-mpfr=${dependencies["mpfr"]}`,
      ],
      objects,
    );
    // The library would contain the arguments of configure, which have paths.
    const make = ["make", "TOPLEVEL_CONFIGURE_ARGUMENTS="];
    await run(
      [...make, `-j${jobs}`, "CFLAGS_FOR_TARGET=-O2", "all-gcc", "all-target-libgcc"],
      objects,
    );
    await run([...make, `DESTDIR=${staging}`, "install-gcc", "install-target-libgcc"], objects);

    const installed = join(staging, compiledPrefix);
    const library = join(prefix, "lib/libgccjit.0.dylib");
    const support = join(prefix, "lib/gccjit");
    await run(["mv", join(installed, "include"), join(installed, "lib"), prefix]);
    await run(["mkdir", support]);
    for (const file of supportArchives) {
      await run(["mv", join(prefix, "lib/gcc", triple, "16", file), support]);
    }
    await run(["install_name_tool", "-id", library, library]);

    // The tests of GCC need DejaGnu, which macOS does not have. This example
    // compiles a function and calls it.
    const example = join(source, "gcc/jit/docs/examples/tut01-hello-world.c");
    await run(["cc", `-I${prefix}/include`, "-o", "example", example, library], objects);
    await run(["./example"], objects);
  },
};
