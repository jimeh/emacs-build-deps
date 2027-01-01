import type { PackageRecipe } from "../index.ts";

export const libthai: PackageRecipe = {
  name: "libthai",
  version: "0.1.30",
  revision: 1,
  source: {
    url: "https://github.com/tlwg/libthai/releases/download/v0.1.30/libthai-0.1.30.tar.xz",
    sha256: "ddba8b53dfe584c3253766030218a88825488a51a7deef041d096e715af64bdd",
    directory: "libthai-0.1.30",
  },
  patches: ["embedded-dictionary.patch"],
  // Only the README names all owners.
  licenses: ["COPYING", "NOTICES.txt", "README"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  downloadedTools: {
    "macos-arm64": ["pkgconf", "trietool"],
    "macos-x86_64": ["pkgconf", "trietool"],
  },
  buildDependencies: [],
  runtimeDependencies: ["libdatrie"],
  systemLibraries: [],
  libraries: [{ file: "libthai.0.dylib", links: ["libthai.dylib"] }],
  headers: ["thai"],
  pkgConfig: ["libthai.pc"],
  async build({ jobs, prefix, run, writeNotices }) {
    await writeNotices(["include", "src"]);
    await run([
      "./configure",
      `--prefix=${prefix}`,
      "--disable-static",
      "--disable-doxygen-doc",
      "--disable-dependency-tracking",
    ]);
    // The patch makes the library contain this file.
    await run(["make", "-C", "data", "thbrk.tri"]);
    await run(["cp", "data/thbrk.tri", "src/thbrk"]);
    await run(["make", `-j${jobs}`]);
    // Only the tests use iconv.
    await run(["make", `-j${jobs}`, "check", "LIBS=-liconv"]);
    await run(["make", "install"]);
  },
};
