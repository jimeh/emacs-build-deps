import type { PackageRecipe } from "../index.ts";

export const nettle: PackageRecipe = {
  name: "nettle",
  version: "4.0",
  revision: 1,
  source: {
    url: "https://ftpmirror.gnu.org/nettle/nettle-4.0.tar.gz",
    sha256: "3addbc00da01846b232fb3bc453538ea5468da43033f21bb345cb1e9073f5094",
    directory: "nettle-4.0",
  },
  patches: ["no-debug-information.patch"],
  licenses: [
    "COPYING.LESSERv3",
    "COPYINGv2",
    "COPYINGv3",
    // These have their own terms.
    "blowfish-bcrypt.c",
    "descore.README",
    "gost28147.c",
    "gosthash94.c",
    "poly1305-internal.c",
  ],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make", "m4"],
  buildDependencies: [],
  runtimeDependencies: ["gmp"],
  systemLibraries: [],
  libraries: [
    { file: "libhogweed.7.dylib", links: ["libhogweed.dylib"] },
    { file: "libnettle.9.dylib", links: ["libnettle.dylib"] },
  ],
  headers: ["nettle"],
  pkgConfig: ["hogweed.pc", "nettle.pc"],
  async build({ prefix, jobs, run }) {
    // This also builds the static libraries. The test that looks for symbols with wrong
    // names reads them, and passes without a look at anything if they are missing.
    await run([
      "./configure",
      `--prefix=${prefix}`,
      // The library chooses the code for the processor when it starts.
      "--enable-fat",
      "--disable-documentation",
      // Only a benchmark uses it.
      "--disable-openssl",
    ]);
    await run(["make", `-j${jobs}`]);
    // The tests of the programs of Nettle load the installed libraries.
    await run(["make", "install"]);
    await run(["make", `-j${jobs}`, "check"]);
  },
};
