import type { PackageRecipe } from "../index.ts";

export const giflib: PackageRecipe = {
  name: "giflib",
  version: "6.1.3",
  revision: 1,
  source: {
    url: "https://download.sourceforge.net/giflib/giflib-6.1.3.tar.gz",
    sha256: "b65b66b99f0424b93525f987386f22fc5efb9da2bfc92ad4a532249aaffbab0e",
    directory: "giflib-6.1.3",
  },
  patches: ["darwin-ldflags.patch", "bsd-head.patch", "tests-tmpdir.patch"],
  // COPYING does not name the owners of the copyright, but these do.
  licenses: ["COPYING", "dgif_lib.c", "gif_err.c", "openbsd-reallocarray.c"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  libraries: [{ file: "libgif.7.dylib", links: ["libgif.dylib"] }],
  headers: ["gif_lib.h"],
  pkgConfig: [],
  async build({ prefix, jobs, run }) {
    // There is no configure script. The second library is only for the programs of
    // giflib, which use the static one.
    const make = ["make", `PREFIX=${prefix}`, "LIBUTILSO="];
    await run([...make, `-j${jobs}`]);
    // `make check` also succeeds if a test stops before it prints a result.
    const check = `
      make --quiet -C tests tapstream >results || { cat results; exit 1; }
      cat results
      test "$(grep -c '^ok ' results)" -eq 51 && ! grep '^not ok ' results`;
    await run(["/bin/sh", "-c", check]);
    await run([...make, "install"]);
  },
};
