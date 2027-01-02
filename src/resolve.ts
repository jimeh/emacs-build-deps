import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import type { GitHub } from "./github.ts";
import { buildInputs, inOrder } from "./graph.ts";
import type { BuildEnvironment, Manifest } from "./manifest.ts";
import {
  type Platform,
  type Recipe,
  recipeDigests,
  type RecipeDigests,
  type Registry,
  releaseTag,
} from "./recipe.ts";
import { readPublished } from "./release.ts";
import { loadOnce } from "./source.ts";
import { addEntry, buildCodeDigest, buildKey, readEntry } from "./store.ts";

/** A package that is ready to use on the platform of this run. */
export interface Package {
  recipe: Recipe;
  state: "published" | "reused" | "built";
  manifest: Manifest;
  /** Has the archive and manifest.json, and the source of a new package. */
  directory: string;
}

export interface BuildRequest {
  recipe: Recipe;
  recipeDirectory: string;
  digests: RecipeDigests;
  key: string;
  platform: Platform;
  deploymentTarget: string;
  environment: BuildEnvironment;
  /** The packages to unpack for the build. */
  inputs: readonly Package[];
  /** An empty directory, which is deleted after a build without problems. */
  work: string;
}

export interface Builder {
  /** The versions of the tools on this machine that the recipe needs. */
  environment(recipe: Recipe): Promise<BuildEnvironment>;
  /** Builds and checks a package, and returns the directory for the store. */
  build(request: BuildRequest): Promise<string>;
}

/** Finds or builds the named packages and their dependencies, in order. */
export async function resolve(options: {
  registry: Registry;
  names: readonly string[];
  platform: Platform;
  deploymentTarget: string;
  /** The root of this repository. */
  root: string;
  /** The directory for downloads and builds. */
  cache: string;
  github: GitHub;
  builder: Builder;
  /** Reports something that does not stop the run. */
  warn: (message: string) => void;
}): Promise<Package[]> {
  const { registry, platform, deploymentTarget, cache, github, builder } = options;
  const store = join(cache, "store");
  const workParent = join(cache, "work");
  await mkdir(store, { recursive: true });
  await mkdir(workParent, { recursive: true });
  const code = await buildCodeDigest(options.root);
  // By tag, because a package can have several versions.
  const packages = new Map<string, Package>();

  for (const recipe of inOrder(registry, options.names)) {
    if (!recipe.platforms.includes(platform)) continue;
    const recipeDirectory = join(options.root, "recipes", recipe.name);
    const digests = await recipeDigests(recipe, recipeDirectory);
    const tag = releaseTag(recipe);

    const release = await github.publishedRelease(tag);
    if (release) {
      const { manifest, text } = await readPublished(github, release);
      if (manifest.recipe.data !== digests.data) {
        throw new Error(
          `${tag} is published from another recipe. Raise the revision in recipes/${recipe.name}/recipe.ts`,
        );
      }
      if (manifest.recipe.text !== digests.text) {
        options.warn(
          `${recipe.name}: the files of the recipe changed after ${tag} was published. If that changes the package, raise the revision.`,
        );
      }
      const archive = manifest.platforms[platform]?.archive;
      const asset = release.assets.find(({ name }) => name === archive?.file);
      if (!archive || !asset) {
        throw new Error(`${tag} has no archive for ${platform}`);
      }
      const directory = join(cache, "published", tag);
      await loadOnce(join(directory, archive.file), archive.sha256, () => github.download(asset));
      await Bun.write(join(directory, "manifest.json"), text);
      packages.set(tag, {
        recipe,
        state: "published",
        manifest,
        directory,
      });
      continue;
    }

    const environment = await builder.environment(recipe);
    const inputs = buildInputs(registry, recipe).map((input) => packages.get(releaseTag(input))!);
    const key = buildKey({
      recipe: digests,
      platform,
      deploymentTarget,
      environment,
      code,
      dependencies: Object.fromEntries(
        inputs.map(({ recipe: { name }, manifest }) => [
          name,
          {
            tag: manifest.tag,
            archiveSha256: manifest.platforms[platform]!.archive.sha256,
          },
        ]),
      ),
    });
    const directory = join(store, `${recipe.name}-${key}`);
    let state: Package["state"] = "reused";
    let manifest = await readEntry(directory, key, platform, workParent);
    if (!manifest) {
      state = "built";
      const work = await realpath(await mkdtemp(join(workParent, `${recipe.name}-`)));
      const finished = await builder.build({
        recipe,
        recipeDirectory,
        digests,
        key,
        platform,
        deploymentTarget,
        environment,
        inputs,
        work,
      });
      manifest = await addEntry(finished, directory, key, platform, workParent);
      await rm(work, { recursive: true });
    }
    packages.set(tag, { recipe, state, manifest, directory });
  }
  return [...packages.values()];
}
