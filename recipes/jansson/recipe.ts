import type { PackageRecipe } from "../index.ts";

export const jansson: PackageRecipe = {
  name: "jansson",
  version: "2.15.1",
  revision: 1,
  source: {
    url: "https://github.com/akheron/jansson/releases/download/v2.15.1/jansson-2.15.1.tar.gz",
    sha256: "0c7114dc0b2d22a670724a1f95922029d7077c19dbf79a584cb8084d2f267f2f",
    directory: "jansson-2.15.1",
  },
  patches: [],
  licenses: ["LICENSE", "NOTICES.txt"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  libraries: [{ file: "libjansson.4.dylib", links: ["libjansson.dylib"] }],
  headers: ["jansson.h", "jansson_config.h"],
  pkgConfig: ["jansson.pc"],
  async build({ jobs, prefix, run, writeNotices }) {
    await writeNotices(["src"]);
    await run(["./configure", `--prefix=${prefix}`, "--disable-static"]);
    await run(["make", `-j${jobs}`]);
    // The programs of the tests load the installed library.
    await run(["make", "install"]);
    await run(["make", `-j${jobs}`, "check"]);
  },
};
