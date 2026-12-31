import type { Recipe } from "../src/recipe.ts";
import { giflib } from "./giflib/recipe.ts";
import { gmp } from "./gmp/recipe.ts";
import { lcms2 } from "./lcms2/recipe.ts";
import { lerc } from "./lerc/recipe.ts";
import { libdeflate } from "./libdeflate/recipe.ts";
import { libgccjit } from "./libgccjit/recipe.ts";
import { libjpegTurbo } from "./libjpeg-turbo/recipe.ts";
import { libpng } from "./libpng/recipe.ts";
import { libtiff } from "./libtiff/recipe.ts";
import { libwebp } from "./libwebp/recipe.ts";
import { libxml2 } from "./libxml2/recipe.ts";
import { mpc } from "./mpc/recipe.ts";
import { mpfr } from "./mpfr/recipe.ts";
import { sqlite } from "./sqlite/recipe.ts";
import { treeSitter } from "./tree-sitter/recipe.ts";
import { xz } from "./xz/recipe.ts";
import { zlib } from "./zlib/recipe.ts";
import { zstd } from "./zstd/recipe.ts";

export const recipes = {
  giflib,
  gmp,
  lcms2,
  lerc,
  libdeflate,
  libgccjit,
  "libjpeg-turbo": libjpegTurbo,
  libpng,
  libtiff,
  libwebp,
  libxml2,
  mpc,
  mpfr,
  sqlite,
  "tree-sitter": treeSitter,
  xz,
  zlib,
  zstd,
};
export type PackageId = keyof typeof recipes;

/** A recipe whose name and dependencies are packages of this repository. */
export interface PackageRecipe extends Recipe<PackageId> {}
