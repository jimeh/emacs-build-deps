import { mkdtempSync, realpathSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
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
  /** The file in `work` for the output of the build. The builder creates it. */
  log: string;
}

export interface Builder {
  /** The versions of the tools on this machine that the recipe needs. */
  environment(recipe: Recipe): Promise<BuildEnvironment>;
  /** Builds and checks a package, and returns the directory for the store. */
  build(request: BuildRequest): Promise<string>;
}

interface ResolveOptions {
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
  /** The most packages to work on at the same time. */
  builds: number;
  /** Gets a line when a build starts or ends. */
  report: (message: string) => void;
  /** Gets the whole log of a build when it ends, also after a failure. */
  printLog: (tag: string, text: string) => void;
  /** Reports something that does not stop the run. */
  warn: (message: string) => void;
}

/**
 * Finds or builds the named packages and their dependencies, and returns them with
 * dependencies first. Packages that do not need each other are built at the same time.
 * After a failure nothing new starts, but the builds that already run can finish, so that
 * the next run reuses them.
 */
export async function resolve(options: ResolveOptions): Promise<Package[]> {
  const { registry, platform, cache } = options;
  await mkdir(join(cache, "store"), { recursive: true });
  await mkdir(join(cache, "work"), { recursive: true });
  const code = await buildCodeDigest(options.root);
  const order = inOrder(registry, options.names).filter(({ platforms }) =>
    platforms.includes(platform),
  );
  const waiting = new Set(order);
  const running = new Set<Promise<void>>();
  // By tag, because a package can have several versions.
  const packages = new Map<string, Package>();
  // The error of each failed package, by tag.
  const failures = new Map<string, unknown>();

  const prepare = async (recipe: Recipe, inputs: readonly Package[]): Promise<void> => {
    const tag = releaseTag(recipe);
    try {
      const found = await findOrBuild(options, recipe, inputs, code, failures);
      if (found) packages.set(tag, found);
    } catch (error) {
      failures.set(tag, error);
      options.report(`${tag} failed: ${messageOf(error)}`);
    }
  };

  for (;;) {
    for (const recipe of waiting) {
      if (failures.size > 0 || running.size >= options.builds) break;
      const inputs = buildInputs(registry, recipe).map((input) => packages.get(releaseTag(input)));
      if (!inputs.every((input) => input !== undefined)) continue;
      waiting.delete(recipe);
      const task = prepare(recipe, inputs).finally(() => running.delete(task));
      running.add(task);
    }
    if (running.size === 0) break;
    await Promise.race(running);
  }
  if (failures.size > 0) {
    const lines = [...failures].map(([tag, error]) => `${tag} failed: ${messageOf(error)}`);
    throw new Error(lines.join("\n"));
  }
  return order.map((recipe) => packages.get(releaseTag(recipe))!);
}

/** Returns nothing if the package needs a build, but another package has failed. */
async function findOrBuild(
  options: ResolveOptions,
  recipe: Recipe,
  inputs: readonly Package[],
  /** The digest of the code of the build. */
  code: string,
  /** Gets the error of this package as soon as its build fails. */
  failures: Map<string, unknown>,
): Promise<Package | undefined> {
  const { platform, deploymentTarget, cache, github, builder } = options;
  const workParent = join(cache, "work");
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
    return { recipe, state: "published", manifest, directory };
  }

  const environment = await builder.environment(recipe);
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
  const directory = join(cache, "store", `${recipe.name}-${key}`);
  let state: Package["state"] = "reused";
  let manifest = await readEntry(directory, key, platform, workParent);
  if (!manifest) {
    // No await may come between this and the start of the build, because another package
    // could fail in the meantime.
    if (failures.size > 0) return undefined;
    state = "built";
    const work = realpathSync(mkdtempSync(join(workParent, `${recipe.name}-`)));
    const log = join(work, "build.log");
    options.report(`${tag} started, with the log in ${log}`);
    const start = performance.now();
    try {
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
        log,
      });
      manifest = await addEntry(finished, directory, key, platform, workParent);
    } catch (error) {
      // At once, so that no other build starts while the log is printed.
      failures.set(tag, error);
      throw error;
    } finally {
      await finishLog(options, tag, log);
    }
    options.report(`${tag} finished after ${Math.round((performance.now() - start) / 1000)} s`);
    await rm(work, { recursive: true });
  }
  return { recipe, state, manifest, directory };
}

/** Prints and deletes the log of a build. A problem with it does not change how the build ended. */
async function finishLog(options: ResolveOptions, tag: string, log: string): Promise<void> {
  try {
    // A build can fail before it has a log. One that stays is from a build that never ended.
    if (await Bun.file(log).exists()) {
      options.printLog(tag, await Bun.file(log).text());
      await rm(log);
    }
  } catch (error) {
    options.warn(`${tag}: there was a problem with the log ${log}: ${messageOf(error)}`);
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
