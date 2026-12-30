import { dependenciesOf, type Recipe, type Registry } from "./recipe.ts";

export function recipeOf(registry: Registry, name: string): Recipe {
  const recipe = Object.hasOwn(registry, name) ? registry[name] : undefined;
  if (!recipe) throw new Error(`there is no package ${name}`);
  return recipe;
}

/** Throws if recipes contradict themselves or each other. */
export function validate(registry: Registry): void {
  for (const [key, recipe] of Object.entries(registry)) {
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
  inOrder(registry, Object.keys(registry));
}

/** The packages and all that they depend on, dependencies first. */
export function inOrder(registry: Registry, names: readonly string[]): Recipe[] {
  const done = new Map<string, Recipe>();
  const visit = (name: string, dependents: readonly string[]): void => {
    if (done.has(name)) return;
    const route = [...dependents, name];
    if (dependents.includes(name)) {
      throw new Error(`packages depend on each other: ${route.join(" -> ")}`);
    }
    const recipe = recipeOf(registry, name);
    for (const dependency of dependenciesOf(recipe).toSorted()) {
      visit(dependency, route);
    }
    done.set(name, recipe);
  };
  for (const name of names.toSorted()) visit(name, []);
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
