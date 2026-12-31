import { dirname, join } from "node:path";
import type { BuildContext } from "../recipe.ts";

/** Adds the shared steps for build systems to what a build has. */
export function buildContext(base: Omit<BuildContext, "configureMake" | "cmake">): BuildContext {
  const { source, prefix, jobs, run } = base;
  return {
    ...base,
    async configureMake({ configure, check }) {
      await run(["./configure", `--prefix=${prefix}`, ...configure]);
      await run(["make", `-j${jobs}`]);
      await run(["make", `-j${jobs}`, check]);
      await run(["make", "install"]);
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
  };
}
