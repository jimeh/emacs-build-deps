import { realpath } from "node:fs/promises";
import { dirname } from "node:path";
import type { BuildEnvironment } from "../../manifest.ts";
import type { Platform, Recipe } from "../../recipe.ts";
import { capture } from "../run.ts";
import { describeTool, downloadedTools } from "./tools.ts";

const systemPath = "/usr/bin:/bin:/usr/sbin:/sbin";

export interface Toolchain {
  developerDirectory: string;
  /** The SDK of macOS. */
  sdk: string;
  cc: string;
  cxx: string;
  /**
   * What every command gets. PATH has only Xcode and the system, so no Homebrew.
   * Xcode comes first, because its tools in /usr/bin are wrappers that print
   * errors when the sandbox does not let them write their cache.
   */
  env: Readonly<Record<"PATH" | "DEVELOPER_DIR" | "SDKROOT" | "LC_ALL", string>>;
}

/** Uses the Xcode in DEVELOPER_DIR, or the one that xcode-select chose. */
export async function findToolchain(): Promise<Toolchain> {
  const developerDirectory = await realpath(
    process.env["DEVELOPER_DIR"] ?? (await capture(["xcode-select", "-p"])),
  );
  const base = { PATH: systemPath, DEVELOPER_DIR: developerDirectory };
  const xcrun = (...args: string[]) =>
    capture(["/usr/bin/xcrun", "--sdk", "macosx", ...args], { env: base });
  const [sdk, cc, cxx] = await Promise.all([
    xcrun("--show-sdk-path"),
    xcrun("--find", "clang"),
    xcrun("--find", "clang++"),
  ]);
  return {
    developerDirectory,
    sdk,
    cc,
    cxx,
    env: {
      PATH: `${dirname(cc)}:${developerDirectory}/usr/bin:${systemPath}`,
      DEVELOPER_DIR: developerDirectory,
      SDKROOT: sdk,
      LC_ALL: "C",
    },
  };
}

export async function describeToolchain(
  { cc, env }: Toolchain,
  recipe: Recipe,
  platform: Platform,
): Promise<BuildEnvironment> {
  const firstLine = async (...argv: string[]) => (await capture(argv, { env })).split("\n")[0]!;
  const hostTools: Record<string, string> = {};
  for (const tool of recipe.hostTools) {
    const program = Bun.which(tool, { PATH: env.PATH });
    if (!program) throw new Error(`the system has no ${tool}`);
    hostTools[tool] = await firstLine(program, "--version");
  }
  for (const [name, tool] of Object.entries(downloadedTools(recipe, platform))) {
    hostTools[name] = describeTool(tool);
  }
  const xcode = await capture(["/usr/bin/xcodebuild", "-version"], { env });
  return {
    compiler: await firstLine(cc, "--version"),
    xcode: xcode.replace(/^Xcode (\S+)\nBuild version (\S+)$/, "$1 ($2)"),
    sdk: await capture(["/usr/bin/xcrun", "--sdk", "macosx", "--show-sdk-version"], { env }),
    hostTools,
  };
}

/** The flags that every compiler and linker call needs. */
export function targetFlags({ sdk }: Toolchain, arch: string, deploymentTarget: string): string[] {
  return ["-arch", arch, "-isysroot", sdk, `-mmacosx-version-min=${deploymentTarget}`];
}
