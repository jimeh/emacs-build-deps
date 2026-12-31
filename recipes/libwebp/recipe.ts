import { join } from "node:path";
import type { PackageRecipe } from "../index.ts";

export const libwebp: PackageRecipe = {
  name: "libwebp",
  version: "1.6.0",
  revision: 1,
  source: {
    url: "https://storage.googleapis.com/downloads.webmproject.org/releases/webp/libwebp-1.6.0.tar.gz",
    sha256: "e4ab7009bf0629fd11982d4c2aa83964cf244cffba7347ecd39019a9e38c4564",
    directory: "libwebp-1.6.0",
  },
  patches: ["demux-requires.patch"],
  licenses: ["COPYING", "PATENTS"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  libraries: [
    { file: "libsharpyuv.0.dylib", links: ["libsharpyuv.dylib"] },
    { file: "libwebp.7.dylib", links: ["libwebp.dylib"] },
    { file: "libwebpdemux.2.dylib", links: ["libwebpdemux.dylib"] },
  ],
  headers: ["webp"],
  pkgConfig: ["libsharpyuv.pc", "libwebp.pc", "libwebpdemux.pc"],
  async build({ source, prefix, configureMake, run }) {
    await configureMake({
      configure: [
        "--disable-static",
        "--enable-libwebpdemux",
        "--disable-libwebpmux",
        // These are only for the programs of libwebp.
        "--disable-gif",
        "--disable-gl",
        "--disable-jpeg",
        "--disable-png",
        "--disable-sdl",
        "--disable-tiff",
      ],
      check: "check",
    });
    // The target `check` has no tests, so this encodes a picture and decodes it again.
    const original = join(source, "examples/test_ref.ppm");
    const [cwebp, dwebp] = [join(prefix, "bin/cwebp"), join(prefix, "bin/dwebp")];
    await run([cwebp, "-lossless", "-exact", original, "-o", "encoded.webp"]);
    await run([dwebp, "encoded.webp", "-ppm", "-o", "decoded.ppm"]);
    await run(["cmp", original, "decoded.ppm"]);
  },
};
