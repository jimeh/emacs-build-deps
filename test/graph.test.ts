import { expect, test } from "bun:test";
import { recipes } from "../recipes/index.ts";
import { buildInputs, inOrder, validate } from "../src/graph.ts";
import { type Recipe, type Registry, releaseTag } from "../src/recipe.ts";
import { makeRecipe } from "./helpers.ts";

function registry(...list: Recipe[]): Record<string, Recipe> {
  return Object.fromEntries(list.map((recipe) => [recipe.name, recipe]));
}

test("the recipes of this repository are valid", () => {
  validate(recipes);
  expect(inOrder(recipes, ["libpng"]).map(({ name }) => name)).toEqual(["zlib", "libpng"]);
});

test("all versions of a package are in order, the oldest first", () => {
  const versions = ["1.10", "1.9"].map((version) => makeRecipe("a", { version }));
  const graph = { b: makeRecipe("b"), a: versions };
  validate(graph);
  expect(inOrder(graph, ["b", "a"]).map(releaseTag)).toEqual(["a-1.9-r1", "a-1.10-r1", "b-1.0-r1"]);
});

test.each<[string, Registry, string]>([
  [
    "two recipes with the same version",
    { a: [makeRecipe("a"), makeRecipe("a", { revision: 2 })] },
    "a: two recipes have the version 1.0",
  ],
  [
    "a dependency with several versions",
    {
      a: [makeRecipe("a"), makeRecipe("a", { version: "2.0" })],
      b: makeRecipe("b", { runtimeDependencies: ["a"] }),
    },
    "a has several versions, so no package can depend on it",
  ],
  [
    "a cycle",
    registry(
      makeRecipe("a", { runtimeDependencies: ["b"] }),
      makeRecipe("b", { buildDependencies: ["a"] }),
    ),
    "a -> b -> a",
  ],
  [
    "an unknown dependency",
    registry(makeRecipe("a", { runtimeDependencies: ["toString"] })),
    "there is no package toString",
  ],
  [
    "two recipes with one name",
    { a: makeRecipe("a"), b: makeRecipe("a") },
    "b: the recipe has the name a",
  ],
  [
    "a dependency of both kinds",
    registry(
      makeRecipe("a"),
      makeRecipe("b", { buildDependencies: ["a"], runtimeDependencies: ["a"] }),
    ),
    "declared twice",
  ],
  [
    "a dependency without the platform",
    registry(
      makeRecipe("a", { platforms: ["macos-arm64"] }),
      makeRecipe("b", { runtimeDependencies: ["a"] }),
    ),
    "a does not support macos-x86_64",
  ],
])("rejects %s", (_, recipesWithError, message) => {
  expect(() => validate(recipesWithError)).toThrow(message);
});

test("a build gets the libraries that its dependencies load", () => {
  const graph = registry(
    makeRecipe("a"),
    makeRecipe("b", { runtimeDependencies: ["a"] }),
    makeRecipe("c", { runtimeDependencies: ["b"] }),
    makeRecipe("tool", { buildDependencies: ["a"] }),
    makeRecipe("d", { buildDependencies: ["tool"], runtimeDependencies: ["c"] }),
  );
  expect(buildInputs(graph, graph["d"]!).map(({ name }) => name)).toEqual(["a", "b", "c", "tool"]);
  // The static libraries inside a dependency are already part of it.
  expect(
    buildInputs(graph, makeRecipe("e", { buildDependencies: ["tool"] })).map(({ name }) => name),
  ).toEqual(["tool"]);
});
