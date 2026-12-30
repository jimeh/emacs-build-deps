import { join } from "node:path";
import { setSchema } from "./assemble.ts";
import { listFiles, sha256File } from "./files.ts";
import type { GitHub, Release } from "./github.ts";
import { type Manifest, parseManifest } from "./manifest.ts";
import { assetProblems, type Digests, releaseAssets, requireImmutable } from "./release.ts";

/**
 * Publishes the releases in an assembled directory, dependencies first. It can
 * run again after a failure. docs/releasing.md describes the rules.
 *
 * A dry run writes nothing, and does not look for drafts. It also runs for pull
 * requests and local builds, so it only reports a commit that is not main and
 * uncommitted changes, and counts the releases that it would have published as
 * published.
 */
export async function publish(options: {
  github: GitHub;
  directory: string;
  dryRun: boolean;
  log: (message: string) => void;
}): Promise<void> {
  const { github, directory, dryRun, log } = options;
  const set = Bun.file(join(directory, "set.json"));
  const { tags } = setSchema.parse(await set.json());
  if (dryRun) {
    log("dry run: nothing is written, and drafts are not checked.");
  }

  /** The assets of the releases that are published by now. */
  const published = new Map<string, Digests>();
  let releases: Release[] | undefined;

  for (const tag of tags) {
    const fail = (text: string): never => {
      throw new Error(`${tag} ${text}`);
    };
    /** Reports what stops a real run, and lets a dry run continue. */
    const refuse = (problem: string) => {
      if (!dryRun) fail(problem);
      log(`${tag} ${problem}, so it could not be published`);
    };
    const checkMain = async ({ commit }: Manifest) => {
      const main = await github.commitOf("heads/main");
      if (main !== commit) refuse(`is from ${commit}, but main is at ${main}`);
    };
    const checkTag = async ({ commit }: Manifest) => {
      const found = await github.commitOf(`tags/${tag}`);
      if (found !== commit) {
        fail(`is published, but its tag is at ${found}, not ${commit}`);
      }
    };

    const files = join(directory, tag);
    const text = await Bun.file(join(files, "manifest.json")).text();
    const manifest = parseManifest(text);
    if (manifest.tag !== tag) fail(`has the manifest of ${manifest.tag}`);
    const expected = releaseAssets(manifest, text);

    const existing = await github.publishedRelease(tag);
    if (existing) {
      requireImmutable(existing);
      const problems = assetProblems(existing.assets, expected);
      if (problems.length > 0) {
        fail(`is already published, but ${problems.join(", and ")}`);
      }
      await checkTag(manifest);
      published.set(tag, expected);
      log(`${tag} is already published with these files`);
      continue;
    }

    await checkDirectory(files, expected);
    const builds = Object.values(manifest.platforms).map(({ build }) => build.commit);
    const uncommitted = [manifest.commit, ...builds].find((commit) => commit.endsWith("-dirty"));
    if (uncommitted) refuse(`has uncommitted changes from ${uncommitted}`);
    await checkMain(manifest);
    if (await github.commitOf(`tags/${tag}`)) {
      fail(
        "has a tag, but no published release. GitHub does not allow the tag of a deleted immutable release again, so raise the revision",
      );
    }
    for (const { dependencies } of Object.values(manifest.platforms)) {
      for (const { tag: dependency, archiveSha256 } of dependencies) {
        const assets = published.get(dependency);
        if (!assets) fail(`needs ${dependency}, which is not published`);
        else if (![...assets.values()].includes(archiveSha256)) {
          fail(`was built against another archive of ${dependency}`);
        }
      }
    }

    if (dryRun) {
      log(`would publish ${tag} with ${[...expected.keys()].toSorted().join(", ")}`);
      published.set(tag, expected);
      continue;
    }

    releases ??= await github.listReleases();
    const drafts = releases.filter((r) => r.draft && r.tag_name === tag);
    if (drafts.length > 1) fail("has more than one draft. Delete them");
    const draft = await github.saveDraft(drafts[0]?.id, {
      tag,
      commit: manifest.commit,
      body: releaseNotes(manifest),
    });
    // An upload that was cut off leaves an incomplete asset that blocks its name.
    for (const asset of draft.assets) await github.deleteAsset(asset);
    for (const name of expected.keys()) {
      await github.upload(draft, name, join(files, name));
    }
    const { assets } = await github.release(draft.id);
    const problems = assetProblems(assets, expected);
    for (const { name, size } of assets) {
      const local = Bun.file(join(files, name)).size;
      if (size !== local) problems.push(`${name} has ${size} of ${local} bytes`);
    }
    if (problems.length > 0) fail(`has a draft where ${problems.join(", and ")}`);

    // main can have moved during the upload.
    await checkMain(manifest);
    await github.publish(draft.id);
    requireImmutable(await github.release(draft.id));
    await checkTag(manifest);
    published.set(tag, expected);
    log(`published ${tag}`);
  }
}

/** Throws unless the directory has exactly the files of the release. */
async function checkDirectory(directory: string, expected: Digests): Promise<void> {
  const files = await listFiles(directory);
  if (files.join("\n") !== [...expected.keys()].toSorted().join("\n")) {
    throw new Error(`${directory} does not have the files of its manifest`);
  }
  for (const file of files) {
    if ((await sha256File(join(directory, file))) !== expected.get(file)) {
      throw new Error(`${join(directory, file)} has another digest`);
    }
  }
}

function releaseNotes(manifest: Manifest): string {
  const platforms = Object.entries(manifest.platforms)
    .map(([name, { deploymentTarget }]) => `${name} (${deploymentTarget})`)
    .join(", ");
  return `${manifest.name} ${manifest.version}, revision ${manifest.revision} of the recipe.

Platforms, with the oldest version that each archive supports: ${platforms}.

\`manifest.json\` describes the archives and what they were built with. The source is [${manifest.source.file}](${manifest.source.url}), and this release has a copy of it.
`;
}
