import { expect, test } from "bun:test";
import type { Manifest } from "../src/manifest.ts";
import type { Recipe } from "../src/recipe.ts";
import { checkSet } from "../src/set.ts";
import { compareVersions } from "../src/versions.ts";
import { makeManifest, makeRecipe } from "./helpers.ts";

const platform = "macos-arm64";
const oldA = makeManifest(makeRecipe("a", { version: "1.9", revision: 2 }));

/** Checks b, which was built against a 1.9 revision 2, with this other a. */
function check(kind: "buildDependencies" | "runtimeDependencies", a: Manifest): string[] {
  const b = makeManifest(makeRecipe("b", { [kind]: ["a"] }), {
    dependencies: [oldA],
  });
  return checkSet([a, b], platform, "12.0");
}

function otherA(
  recipe: Partial<Recipe>,
  change: (build: NonNullable<Manifest["platforms"][typeof platform]>) => void = () => {},
): Manifest {
  const manifest = makeManifest(makeRecipe("a", { version: "1.9", revision: 2, ...recipe }));
  change(manifest.platforms[platform]!);
  return manifest;
}

test("versions compare by number", () => {
  expect(compareVersions("1.10", "1.9.2")).toBe(1);
  expect(compareVersions("1.4", "1.4.0")).toBe(0);
  expect(compareVersions("1.4", "2")).toBe(-1);
});

test.each<[string, Manifest, string | undefined]>([
  ["the same release", oldA, undefined],
  ["a newer version", otherA({ version: "1.10", revision: 1 }), undefined],
  ["a newer revision", otherA({ revision: 3 }), undefined],
  ["an older revision", otherA({ revision: 1 }), "needs a-1.9-r2 or newer"],
  ["an older version", otherA({ version: "1.8", revision: 9 }), "needs a-1.9-r2 or newer"],
  [
    "another archive of the same release",
    otherA({}, (build) => {
      build.archive.sha256 = "0".repeat(64);
    }),
    "was built against another archive of a-1.9-r2",
  ],
  [
    "a new ABI name",
    otherA({ version: "2.0", libraries: [{ file: "liba.2.dylib", links: [] }] }),
    "a-2.0-r2 has no library @rpath/liba.1.dylib",
  ],
  [
    "a removed symbol",
    otherA({ version: "2.0" }, (build) => {
      build.libraries[0]!.symbols = ["_a_close"];
    }),
    "@rpath/liba.1.dylib of a-2.0-r2 lacks _a_open",
  ],
  [
    "a lower compatibility version",
    otherA({ version: "2.0" }, (build) => {
      build.libraries[0]!.compatibilityVersion = "0.9.0";
    }),
    "needs the compatibility version 1.0.0",
  ],
  [
    "a higher deployment target than its dependent",
    otherA({ version: "2.0" }, (build) => {
      build.deploymentTarget = "13.0";
    }),
    "has the deployment target 12.0, but a-2.0-r2 has 13.0",
  ],
])("a runtime dependency with %s", (_, a, problem) => {
  const problems = check("runtimeDependencies", a).filter((text) => text.startsWith("b-1.0-r1"));
  if (problem === undefined) expect(problems).toEqual([]);
  else expect(problems).toEqual([expect.stringContaining(problem)]);
});

test("a compiled-in dependency must be the same release", () => {
  expect(check("buildDependencies", oldA)).toEqual([]);
  expect(check("buildDependencies", otherA({ revision: 3 }))).toEqual([
    "b-1.0-r1: contains a-1.9-r2, but the set has a-1.9-r3",
  ]);
});

test("a dependency must be in the set", () => {
  const b = makeManifest(makeRecipe("b", { runtimeDependencies: ["a"] }), {
    dependencies: [oldA],
  });
  expect(checkSet([b], platform, "12.0")).toEqual(["b-1.0-r1: a is not in the set"]);
});

test("a dependency must have only one release in the set", () => {
  const b = makeManifest(makeRecipe("b", { runtimeDependencies: ["a"] }), {
    dependencies: [oldA],
  });
  const newA = otherA({ version: "2.0" });
  expect(checkSet([oldA, newA], platform, "12.0")).toEqual([]);
  expect(checkSet([oldA, newA, b], platform, "12.0")).toEqual([
    "b-1.0-r1: needs only one a, but the set has a-1.9-r2 and a-2.0-r2",
  ]);
});

test("a package must not need a newer system than the configured one", () => {
  expect(checkSet([oldA], platform, "11.0")).toEqual([
    "a-1.9-r2: has the deployment target 12.0, which is above 11.0",
  ]);
});
