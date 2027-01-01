import type { PackageRecipe } from "../index.ts";

export const dav1d: PackageRecipe = {
  name: "dav1d",
  version: "1.6.0",
  revision: 1,
  source: {
    url: "https://downloads.videolan.org/pub/videolan/dav1d/1.6.0/dav1d-1.6.0.tar.xz",
    sha256: "bf6e056c1260cd0de03bacc41a49c738809750c7c3544ec2629070dc512562b7",
    directory: "dav1d-1.6.0",
  },
  patches: ["require-checkasm.patch"],
  licenses: ["COPYING", "NOTICES.txt"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["python3"],
  downloadedTools: {
    "macos-arm64": ["checkasm", "meson", "ninja"],
    "macos-x86_64": ["checkasm", "meson", "nasm", "ninja"],
  },
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  libraries: [{ file: "libdav1d.7.dylib", links: ["libdav1d.dylib"] }],
  headers: ["dav1d"],
  pkgConfig: ["dav1d.pc"],
  async build({ meson, run, writeNotices }) {
    await writeNotices(["include", "src"]);
    // Without this, Meson leaves out the tests of the assembly code.
    await run(["copy-checkasm", "subprojects/checkasm"]);
    await meson({
      configure: [
        "-Denable_tools=false",
        // The tests compare the assembly code with the code in C, which is otherwise left out
        // where every processor has the assembly code.
        "-Dtrim_dsp=false",
      ],
    });
  },
};
