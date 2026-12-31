import type { Platform } from "./src/recipe.ts";

export const repository = "jimeh/emacs-build-deps";

/** The oldest version of the operating system that the packages run on. */
export const deploymentTargets: Readonly<Record<Platform, string>> = {
  "macos-arm64": "12.0",
  "macos-x86_64": "12.0",
};
