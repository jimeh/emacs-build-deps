import type { Platform, Recipe, ToolName } from "../../recipe.ts";
import type { Download } from "../../source.ts";

/** A program that a build downloads, because macOS and Xcode do not have it. */
export interface Tool extends Download {
  version: string;
  /** The directory of the programs in the archive. */
  directory: string;
  /** What the build needs from that directory. */
  programs: readonly string[];
}

// These run during a build, and nothing of them is shipped. Compare a new checksum with
// one that the project publishes somewhere else.
const tools: Readonly<Record<ToolName, Tool>> = {
  cmake: {
    version: "4.5.2",
    url: "https://github.com/Kitware/CMake/releases/download/v4.5.2/cmake-4.5.2-macos-universal.tar.gz",
    sha256: "55d0cc30ab949dfa074a84cce5b90b45554ed035e032cd6470bc8dae09e86778",
    directory: "cmake-4.5.2-macos-universal/CMake.app/Contents/bin",
    programs: ["cmake", "ctest"],
  },
  // Only for x86_64. The project has no program for arm64.
  nasm: {
    version: "3.02",
    url: "https://www.nasm.us/pub/nasm/releasebuilds/3.02/macosx/nasm-3.02-macosx.zip",
    sha256: "4c1bbb09853f5f5ffc9b7832cbc9366c4761bc79ce7ffb148b0e427e5f3fa114",
    directory: "nasm-3.02",
    programs: ["nasm"],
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
