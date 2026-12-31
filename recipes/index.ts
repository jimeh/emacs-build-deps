import type { Recipe } from "../src/recipe.ts";
import { gmp } from "./gmp/recipe.ts";
import { libgccjit } from "./libgccjit/recipe.ts";
import { libpng } from "./libpng/recipe.ts";
import { mpc } from "./mpc/recipe.ts";
import { mpfr } from "./mpfr/recipe.ts";
import { zlib } from "./zlib/recipe.ts";

export const recipes = { gmp, libgccjit, libpng, mpc, mpfr, zlib };
export type PackageId = keyof typeof recipes;

/** A recipe whose name and dependencies are packages of this repository. */
export interface PackageRecipe extends Recipe<PackageId> {}
