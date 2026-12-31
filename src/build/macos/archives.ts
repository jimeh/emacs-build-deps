import { compareVersions } from "../../versions.ts";
import { capture } from "../run.ts";
import { architectures, macosPlatform } from "./macho.ts";
import type { Toolchain } from "./toolchain.ts";

/** The names that ranlib gives the table of all symbols, which otool does not print. */
const symbolTables = new Set(["__.SYMDEF", "__.SYMDEF SORTED"]);

/**
 * Checks that a static library has only objects that the linker can use for the
 * deployment target. Their target can be lower, because the linker accepts that.
 */
export async function inspectArchive(
  root: string,
  /** Relative to the root. */
  file: string,
  arch: string,
  deploymentTarget: string,
  { env }: Pick<Toolchain, "env">,
): Promise<string[]> {
  const options = { cwd: root, env };
  const members = (await capture(["ar", "-t", file], options))
    .split("\n")
    .filter((member) => member !== "" && !symbolTables.has(member));
  if (members.length === 0) return [`${file} has no objects`];

  // For each object, otool prints a line such as lib/liba.a(a.o): and then its
  // header and load commands. For another member the line is missing or longer.
  const [, ...objects] = `\n${await capture(["otool", "-hl", file], options)}`.split(`\n${file}(`);
  const problems: string[] = [];
  for (const member of members) {
    const fail = (text: string) => problems.push(`${file}(${member}) ${text}`);
    if (!objects[0]?.startsWith(`${member}):\n`)) {
      fail("is not an object");
      if (objects[0]?.startsWith(`${member})`)) objects.shift();
      continue;
    }
    const text = objects.shift()!;
    const [, magic, cpu, type] =
      /^ *magic +cputype +cpusubtype +caps +filetype .*\n *(\S+) +(\d+) +\d+ +\S+ +(\d+) /m.exec(
        text,
      ) ?? [];
    if (magic !== "0xfeedfacf" || type !== "1") {
      fail("is not a 64-bit object");
      continue;
    }
    const objectArch = architectures.get(Number(cpu)) ?? `CPU type ${cpu}`;
    if (objectArch !== arch) fail(`is for ${objectArch}, not ${arch}`);

    const builds = Array.from(
      text.matchAll(
        /^ *cmd LC_BUILD_VERSION\n *cmdsize \d+\n *platform (\S+)\n *minos ([\d.]+)$/gm,
      ),
    );
    const [, platform, minimumOs] = builds[0] ?? [];
    if (builds.length !== 1 || platform !== `${macosPlatform}` || !minimumOs) {
      fail("does not say which macOS it is for");
    } else if (compareVersions(minimumOs, deploymentTarget) > 0) {
      fail(`needs macOS ${minimumOs}, not ${deploymentTarget}`);
    }
  }
  if (objects.length > 0) {
    throw new Error(`cannot understand what otool says about ${file}: ${objects[0]}`);
  }
  return problems;
}
