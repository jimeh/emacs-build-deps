import type { PackageRecipe } from "../index.ts";

interface Pin {
  version: string;
  revision: number;
  sha256: string;
}

function treeSitterRecipe({ version, revision, sha256 }: Pin): PackageRecipe {
  const abi = version.split(".").slice(0, 2).join(".");
  return {
    name: "tree-sitter",
    version,
    revision,
    source: {
      url: `https://github.com/tree-sitter/tree-sitter/archive/refs/tags/v${version}.tar.gz`,
      sha256,
      directory: `tree-sitter-${version}`,
    },
    patches: [],
    // The second one is for a part of ICU that is linked into the library.
    licenses: ["LICENSE", "lib/src/unicode/LICENSE"],
    platforms: ["macos-arm64", "macos-x86_64"],
    hostTools: ["make"],
    buildDependencies: [],
    runtimeDependencies: [],
    systemLibraries: [],
    libraries: [{ file: `libtree-sitter.${abi}.dylib`, links: ["libtree-sitter.dylib"] }],
    headers: ["tree_sitter/api.h"],
    pkgConfig: ["tree-sitter.pc"],
    async build({ prefix, jobs, run }) {
      // The tests need Rust and downloads, so only test/consumer runs the library. The
      // first command already writes the prefix into the files.
      const make = ["make", `PREFIX=${prefix}`];
      await run([...make, `-j${jobs}`]);
      await run([...make, "install"]);
    },
  };
}

export const treeSitter: readonly PackageRecipe[] = [
  // Emacs 29 and 30 use a function that 0.26 removed.
  {
    version: "0.25.10",
    revision: 1,
    sha256: "ad5040537537012b16ef6e1210a572b927c7cdc2b99d1ee88d44a7dcdc3ff44c",
  },
  // For Emacs 31 and later.
  {
    version: "0.27.3",
    revision: 1,
    sha256: "4aa0c32f52ea3088a26e96caded6c663ff8f10069a0e11011f15f320c0e0e0d7",
  },
].map(treeSitterRecipe);
