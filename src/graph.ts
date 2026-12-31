import { dependenciesOf, type Recipe, type Registry, releaseTag } from "./recipe.ts";
import { compareVersions } from "./versions.ts";

/** All versions of a package, the oldest first. */
export function recipesOf(registry: Registry, name: string): Recipe[] {
  const entry = Object.hasOwn(registry, name) ? registry[name]! : [];
  const recipes = "name" in entry ? [entry] : entry;
  if (recipes.length === 0) throw new Error(`there is no package ${name}`);
  return recipes.toSorted((a, b) => compareVersions(a.version, b.version));
}

/** The recipe of a dependency, which must have only one version. */
export function recipeOf(registry: Registry, name: string): Recipe {
  const recipes = recipesOf(registry, name);
  if (recipes.length > 1) {
    throw new Error(`${name} has several versions, so no package can depend on it`);
  }
  return recipes[0]!;
}

/** Throws if recipes contradict themselves or each other. */
export function validate(registry: Registry): void {
  for (const key of Object.keys(registry)) {
    const recipes = recipesOf(registry, key);
    for (const [i, recipe] of recipes.entries()) {
      const next = recipes[i + 1];
      if (next && compareVersions(recipe.version, next.version) === 0) {
        throw new Error(`${key}: two recipes have the version ${next.version}`);
      }
      validateRecipe(registry, key, recipe);
    }
  }
  inOrder(registry, Object.keys(registry));
}

function validateRecipe(registry: Registry, key: string, recipe: Recipe): void {
  const fail = (message: string): never => {
    throw new Error(`${key}: ${message}`);
  };
  if (recipe.name !== key) fail(`the recipe has the name ${recipe.name}`);
  // Tags and file names are made from these.
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(recipe.name)) fail("bad name");
  if (!/^\d+(\.\d+)*$/.test(recipe.version)) fail("bad version");
  if (!Number.isInteger(recipe.revision) || recipe.revision < 1) {
    fail("the revision must be 1 or higher");
  }
  const dependencies = dependenciesOf(recipe);
  if (new Set(dependencies).size !== dependencies.length) {
    fail("a dependency is declared twice");
  }
  for (const name of dependencies) {
    const { platforms } = recipeOf(registry, name);
    const missing = recipe.platforms.filter((p) => !platforms.includes(p));
    if (missing.length > 0) {
      fail(`${name} does not support ${missing.join(", ")}`);
    }
  }
}

/** All versions of the packages, and all that they depend on, dependencies first. */
export function inOrder(registry: Registry, names: readonly string[]): Recipe[] {
  const done = new Map<string, Recipe>();
  const visit = (recipe: Recipe, dependents: readonly string[]): void => {
    const { name } = recipe;
    const tag = releaseTag(recipe);
    if (done.has(tag)) return;
    const route = [...dependents, name];
    if (dependents.includes(name)) {
      throw new Error(`packages depend on each other: ${route.join(" -> ")}`);
    }
    for (const dependency of dependenciesOf(recipe).toSorted()) {
      visit(recipeOf(registry, dependency), route);
    }
    done.set(tag, recipe);
  };
  for (const name of names.toSorted()) {
    for (const recipe of recipesOf(registry, name)) visit(recipe, []);
  }
  return [...done.values()];
}

/**
 * What a build of the package needs unpacked: its dependencies, and the
 * libraries that those load.
 */
export function buildInputs(registry: Registry, recipe: Recipe): Recipe[] {
  const inputs = new Set(dependenciesOf(recipe));
  for (const name of inputs) {
    for (const next of recipeOf(registry, name).runtimeDependencies) {
      inputs.add(next);
    }
  }
  return inOrder(registry, [...inputs]).filter(({ name }) => inputs.has(name));
}
