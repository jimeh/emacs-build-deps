import { dirname, join } from "node:path";
import type { BuildContext } from "../recipe.ts";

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
    async meson({ configure, install = [] }) {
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
      const tests: unknown[] = await Bun.file(join(objects, "meson-info/intro-tests.json")).json();
      if (tests.length === 0) throw new Error("the Meson build has no tests");
      await meson("compile", `-j${jobs}`);
      await meson(
        "test",
        "--print-errorlogs",
        `--num-processes=${jobs}`,
        // The runners of CI for Intel need much longer than the limits of some tests, which are
        // often 30 seconds. A test that hangs still ends before the job does.
        "--timeout-multiplier=20",
      );
      await meson("install", "--no-rebuild", ...install);
    },
  };
}
