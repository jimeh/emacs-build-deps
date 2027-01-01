import type { PackageRecipe } from "../index.ts";

export const graphite2: PackageRecipe = {
  name: "graphite2",
  version: "1.3.15",
  revision: 1,
  source: {
    url: "https://github.com/silnrsi/graphite/releases/download/1.3.15/graphite2-1.3.15.tgz",
    sha256: "c6bc8b4252724665297f7cad0c55897285c673f9b8e6db3522ace833593fe0b1",
    directory: "graphite2-1.3.15",
  },
  patches: ["no-fonttools.patch", "pkg-config-prefix.patch"],
  licenses: ["COPYING", "LICENSE", "NOTICES.txt"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["python3"],
  downloadedTools: {
    "macos-arm64": ["cmake"],
    "macos-x86_64": ["cmake"],
  },
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  libraries: [{ file: "libgraphite2.3.dylib", links: ["libgraphite2.dylib"] }],
  headers: ["graphite2"],
  pkgConfig: ["graphite2.pc"],
  async build({ cmake, writeNotices }) {
    await writeNotices(["include", "src"]);
    await cmake({ configure: [] });
  },
};
