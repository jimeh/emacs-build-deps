import type { BuildContext } from "../recipe.ts";

/** Adds the shared steps for build systems to what a build has. */
export function buildContext(base: Omit<BuildContext, "configureMake">): BuildContext {
  const { prefix, jobs, run } = base;
  return {
    ...base,
    async configureMake({ configure, check }) {
      await run(["./configure", `--prefix=${prefix}`, ...configure]);
      await run(["make", `-j${jobs}`]);
      await run(["make", `-j${jobs}`, check]);
      await run(["make", "install"]);
    },
  };
}
