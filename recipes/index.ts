import type { Recipe } from "../src/recipe.ts";
import { cairo } from "./cairo/recipe.ts";
import { dav1d } from "./dav1d/recipe.ts";
import { dbus } from "./dbus/recipe.ts";
import { fribidi } from "./fribidi/recipe.ts";
import { gdkPixbuf } from "./gdk-pixbuf/recipe.ts";
import { giflib } from "./giflib/recipe.ts";
import { glib } from "./glib/recipe.ts";
import { gmp } from "./gmp/recipe.ts";
import { gnutls } from "./gnutls/recipe.ts";
import { graphite2 } from "./graphite2/recipe.ts";
import { harfbuzz } from "./harfbuzz/recipe.ts";
import { jansson } from "./jansson/recipe.ts";
import { lcms2 } from "./lcms2/recipe.ts";
import { lerc } from "./lerc/recipe.ts";
import { libdatrie } from "./libdatrie/recipe.ts";
import { libdeflate } from "./libdeflate/recipe.ts";
import { libgccjit } from "./libgccjit/recipe.ts";
import { libidn2 } from "./libidn2/recipe.ts";
import { libjpegTurbo } from "./libjpeg-turbo/recipe.ts";
import { libpng } from "./libpng/recipe.ts";
import { librsvg } from "./librsvg/recipe.ts";
import { libtasn1 } from "./libtasn1/recipe.ts";
import { libthai } from "./libthai/recipe.ts";
import { libtiff } from "./libtiff/recipe.ts";
import { libunistring } from "./libunistring/recipe.ts";
import { libwebp } from "./libwebp/recipe.ts";
import { libxml2 } from "./libxml2/recipe.ts";
import { mpc } from "./mpc/recipe.ts";
import { mpfr } from "./mpfr/recipe.ts";
import { nettle } from "./nettle/recipe.ts";
import { p11Kit } from "./p11-kit/recipe.ts";
import { pango } from "./pango/recipe.ts";
import { pcre2 } from "./pcre2/recipe.ts";
import { pixman } from "./pixman/recipe.ts";
import { sqlite } from "./sqlite/recipe.ts";
import { treeSitter } from "./tree-sitter/recipe.ts";
import { xz } from "./xz/recipe.ts";
import { zlib } from "./zlib/recipe.ts";
import { zstd } from "./zstd/recipe.ts";

export const recipes = {
  cairo,
  dav1d,
  dbus,
  fribidi,
  "gdk-pixbuf": gdkPixbuf,
  giflib,
  glib,
  gmp,
  gnutls,
  graphite2,
  harfbuzz,
  jansson,
  lcms2,
  lerc,
  libdatrie,
  libdeflate,
  libgccjit,
  libidn2,
  "libjpeg-turbo": libjpegTurbo,
  libpng,
  librsvg,
  libtasn1,
  libthai,
  libtiff,
  libunistring,
  libwebp,
  libxml2,
  mpc,
  mpfr,
  nettle,
  "p11-kit": p11Kit,
  pango,
  pcre2,
  pixman,
  sqlite,
  "tree-sitter": treeSitter,
  xz,
  zlib,
  zstd,
};
export type PackageId = keyof typeof recipes;

/** A recipe whose name and dependencies are packages of this repository. */
export interface PackageRecipe extends Recipe<PackageId> {}
