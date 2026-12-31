import { copyFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { canonicalJson, listFiles, sha256File } from "./files.ts";
import { inOrder } from "./graph.ts";
import { formatManifest, type Manifest, parseManifest } from "./manifest.ts";
import { type Platform, platforms, recipeDigests, type Registry, releaseTag } from "./recipe.ts";
import { checksumFile, formatChecksums, releaseAssets } from "./release.ts";
import type { Package } from "./resolve.ts";
import { checkSet } from "./set.ts";

/** What a build says about its platform, in set.json. */
const buildSetSchema = z.strictObject({
  packages: z.array(
    z.strictObject({
      name: z.string(),
      tag: z.string(),
      state: z.enum(["published", "new"]),
    }),
  ),
});

/** The tested set of releases in dist/set.json, dependencies first. */
export const setSchema = z.strictObject({ tags: z.array(z.string()) });

const listed = new Set(["manifest.json", "SHA256SUMS"]);

function throwProblems(platform: Platform, problems: readonly string[]): void {
  if (problems.length > 0) {
    throw new Error(
      `the packages for ${platform} do not fit together:\n  ${problems.join("\n  ")}`,
    );
  }
}

async function writeRelease(directory: string, manifest: Manifest, text: string): Promise<void> {
  await Bun.write(join(directory, "manifest.json"), text);
  await Bun.write(join(directory, "SHA256SUMS"), checksumFile(manifest, text));
}

/**
 * Writes the packages of one platform in the form of dist: a directory for each
 * release. The test for users runs on both.
 */
export async function writeBuildSet(
  packages: readonly Package[],
  root: string,
  output: string,
  platform: Platform,
  deploymentTarget: string,
): Promise<void> {
  throwProblems(
    platform,
    checkSet(
      packages.map(({ manifest }) => manifest),
      platform,
      deploymentTarget,
    ),
  );
  await rm(output, { recursive: true, force: true });
  for (const { recipe, manifest, state, directory } of packages) {
    const release = join(output, manifest.tag);
    await mkdir(release, { recursive: true });
    const files = [manifest.platforms[platform]!.archive.file];
    if (state !== "published") files.push(manifest.source.file);
    for (const file of files) {
      await copyFile(join(directory, file), join(release, file));
    }
    if (state !== "published") {
      for (const patch of recipe.patches) {
        await copyFile(join(root, "recipes", recipe.name, patch), join(release, patch));
      }
    }
    const text = await Bun.file(join(directory, "manifest.json")).text();
    await writeRelease(release, manifest, text);
  }
  await Bun.write(
    join(output, "set.json"),
    `${JSON.stringify(
      {
        packages: packages.map(({ manifest, state }) => ({
          name: manifest.name,
          tag: manifest.tag,
          state: state === "published" ? "published" : "new",
        })),
      } satisfies z.infer<typeof buildSetSchema>,
      null,
      2,
    )}\n`,
  );
}

/** Joins the manifests that the builds of a new package made. */
function mergeManifests(manifests: readonly Manifest[], commit: string): Manifest {
  const [first] = manifests;
  if (!first) throw new Error("there is no manifest to merge");
  const shared = ({ platforms: _, commit: __, ...rest }: Manifest) => canonicalJson(rest);
  const toolchain = (manifest: Manifest) =>
    Object.values(manifest.platforms).map(
      ({ build }) => `Xcode ${build.xcode} with SDK ${build.sdk}`,
    );
  if (new Set(manifests.map(shared)).size !== 1) {
    throw new Error(`${first.tag}: the platforms have different manifests`);
  }
  const toolchains = new Set(manifests.flatMap(toolchain));
  if (toolchains.size !== 1) {
    throw new Error(`${first.tag}: the platforms used ${[...toolchains].join(" and ")}`);
  }
  return {
    ...first,
    commit,
    platforms: Object.assign({}, ...manifests.map((m) => m.platforms)),
  };
}

/**
 * Merges the build sets of all platforms into complete releases. The builds can
 * be from another state of the repository, so they must match the recipes.
 */
export async function assemble(options: {
  registry: Registry;
  /** The root of this repository. */
  root: string;
  /** Has the output of writeBuildSet for each platform. */
  builds: string;
  output: string;
  commit: string;
  deploymentTargets: Readonly<Record<Platform, string>>;
}): Promise<void> {
  const { registry, builds, output } = options;
  const sets = new Map(
    await Promise.all(
      platforms.map(async (platform) => {
        const file = Bun.file(join(builds, platform, "set.json"));
        const { packages } = buildSetSchema.parse(await file.json());
        return [platform, packages] as const;
      }),
    ),
  );
  await rm(output, { recursive: true, force: true });

  const manifests: Manifest[] = [];
  const newArchives = new Map<string, string>();
  for (const recipe of inOrder(registry, Object.keys(registry))) {
    const tag = releaseTag(recipe);
    const entries = recipe.platforms.map((platform) => {
      const versions = (sets.get(platform) ?? []).filter(({ name }) => name === recipe.name);
      const entry = versions.find((version) => version.tag === tag);
      if (!entry) {
        const found = versions.map((version) => version.tag).join(" and ");
        throw new Error(
          found === ""
            ? `${platform} has no ${recipe.name}`
            : `the builds have ${found}, but the recipe is ${tag}. Run them again`,
        );
      }
      return { ...entry, directory: join(builds, platform, tag) };
    });
    const { state } = entries[0]!;
    if (entries.some((e) => e.state !== state)) {
      throw new Error(
        `the platforms do not agree on ${tag}, perhaps because it was just published. Run the builds again`,
      );
    }

    const texts = await Promise.all(
      entries.map(({ directory }) => Bun.file(join(directory, "manifest.json")).text()),
    );
    if (state === "published" && new Set(texts).size !== 1) {
      throw new Error(`${tag}: the platforms have different manifests`);
    }
    const manifest =
      state === "published"
        ? parseManifest(texts[0]!)
        : mergeManifests(texts.map(parseManifest), options.commit);
    // Another text of a published recipe is allowed, and the build warned about it.
    const digests = await recipeDigests(recipe, join(options.root, "recipes", recipe.name));
    if (
      manifest.recipe.data !== digests.data ||
      (state === "new" && manifest.recipe.text !== digests.text)
    ) {
      throw new Error(`the builds of ${tag} are from another recipe. Run them again`);
    }
    if (state === "new") {
      for (const platform of recipe.platforms) {
        const target = manifest.platforms[platform]?.deploymentTarget;
        const wanted = options.deploymentTargets[platform];
        if (target !== wanted) {
          throw new Error(
            `${tag} has the deployment target ${target} for ${platform}, not ${wanted}. Run the builds again`,
          );
        }
      }
    }
    const text = state === "published" ? texts[0]! : formatManifest(manifest);
    const expected = releaseAssets(manifest, text);

    const release = join(output, tag);
    await mkdir(release, { recursive: true });
    for (const { directory } of entries) {
      for (const file of await listFiles(directory)) {
        if (listed.has(file)) continue;
        await copyFile(join(directory, file), join(release, file));
        if ((await sha256File(join(release, file))) !== expected.get(file)) {
          throw new Error(`${tag}: ${file} is not the file of the manifest`);
        }
      }
    }
    await writeRelease(release, manifest, text);
    manifests.push(manifest);
    if (state === "new") {
      for (const { archive } of Object.values(manifest.platforms)) {
        newArchives.set(archive.file, archive.sha256);
      }
    }
  }

  for (const platform of platforms) {
    const present = new Set(sets.get(platform)?.map(({ tag }) => tag));
    throwProblems(
      platform,
      checkSet(
        manifests.filter(({ tag }) => present.has(tag)),
        platform,
        options.deploymentTargets[platform],
      ),
    );
  }

  const set = { tags: manifests.map(({ tag }) => tag) };
  await Bun.write(
    join(output, "set.json"),
    `${JSON.stringify(set satisfies z.infer<typeof setSchema>, null, 2)}\n`,
  );
  // The release workflow attests these. Published archives already have that.
  if (newArchives.size > 0) {
    await Bun.write(join(output, "new-archives.sha256"), formatChecksums(newArchives));
  }
}
