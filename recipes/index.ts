import type { Recipe } from "../src/recipe.ts";
import { libpng } from "./libpng/recipe.ts";
import { zlib } from "./zlib/recipe.ts";

export const recipes = { libpng, zlib };
export type PackageId = keyof typeof recipes;

/** A recipe whose name and dependencies are packages of this repository. */
export interface PackageRecipe extends Recipe<PackageId> {}
