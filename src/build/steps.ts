import { dirname, join } from "node:path";
import type { BuildContext } from "../recipe.ts";

/**
 * How many times its limit each Meson test gets by default. The limits of most packages fit a
 * fast computer, and the runner of CI for Intel can take twice as long as on another day.
 */
const defaultTimeoutMultiplier = 5;

/** The default gives no test more than this, so that one that hangs ends before the job does. */
const longestTimeout = 30 * 60;

/** Adds the shared steps for build systems to what a build has. */
export function buildContext(
  base: Omit<BuildContext, "configureMake" | "cmake" | "meson">,
): BuildContext {
  const { source, prefix, jobs, run } = base;
  return {
    ...base,
    async configureMake({ configure, check, install = [] }) {
      await run(["./configure", `--prefix=${prefix}`, ...configure]);
      await run(["make", `-j${jobs}`]);
      await run(["make", `-j${jobs}`, check]);
      await run(["make", "install", ...install]);
    },
    async cmake({ configure, directory = "." }) {
      const objects = join(dirname(source), "objects");
      await run([
        "cmake",
        "-S",
        join(source, directory),
        "-B",
        objects,
        "-G",
        "Unix Makefiles",
        "-DCMAKE_BUILD_TYPE=Release",
        `-DCMAKE_INSTALL_PREFIX=${prefix}`,
        "-DCMAKE_INSTALL_LIBDIR=lib",
        ...configure,
      ]);
      await run(["cmake", "--build", objects, "--parallel", `${jobs}`]);
      await run(["ctest", "--output-on-failure", "--no-tests=error"], objects);
      await run(["cmake", "--install", objects]);
    },
    async meson({ configure, install = [], timeoutMultiplier }) {
      const objects = join(dirname(source), "objects");
      const meson = (command: string, ...args: string[]) =>
        run(["meson.py", command, "-C", objects, ...args]);
      await run([
        "meson.py",
        "setup",
        `--prefix=${prefix}`,
        "--libdir=lib",
        "--buildtype=release",
        // Meson would download a dependency that it does not find.
        "--wrap-mode=nodownload",
        ...configure,
        objects,
      ]);
      // Meson accepts a package without tests.
      const tests: { timeout: number }[] = await Bun.file(
        join(objects, "meson-info/intro-tests.json"),
      ).json();
      if (tests.length === 0) throw new Error("the Meson build has no tests");
      await meson("compile", `-j${jobs}`);
      // Meson has one multiplier for all tests. It must not make a limit shorter.
      const longest = Math.max(...tests.map(({ timeout }) => timeout));
      const multiplier =
        timeoutMultiplier ??
        Math.max(1, Math.min(defaultTimeoutMultiplier, longestTimeout / longest));
      await meson(
        "test",
        "--print-errorlogs",
        `--num-processes=${jobs}`,
        `--timeout-multiplier=${multiplier}`,
      );
      await meson("install", "--no-rebuild", ...install);
    },
  };
}
