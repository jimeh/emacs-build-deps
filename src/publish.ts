import { join } from "node:path";
import { setSchema } from "./assemble.ts";
import { listFiles, sha256File } from "./files.ts";
import { type GitHub, type Release, retry, type Wait } from "./github.ts";
import { type Manifest, parseManifest } from "./manifest.ts";
import { assetProblems, type Digests, releaseAssets, requireImmutable } from "./release.ts";

/**
 * Publishes the releases in an assembled directory, dependencies first.
 * docs/releasing.md describes the rules.
 *
 * After a temporary error it starts that package again from what GitHub has by
 * then, exactly as a second run would. It never changes a draft that is already
 * there, because a request to publish it that failed may still take effect. It
 * publishes the draft if it is complete, and otherwise makes a new one.
 *
 * A dry run writes nothing, and does not look for drafts. It also runs for pull
 * requests and local builds, so it only reports a commit that is not main and
 * uncommitted changes, and counts the releases that it would have published as
 * published. It also only reports the tag of a publish request that failed,
 * because it cannot see if the complete draft is there.
 */
export async function publish(options: {
  github: GitHub;
  directory: string;
  dryRun: boolean;
  log: (message: string) => void;
  wait?: Wait;
}): Promise<void> {
  const { github, directory, dryRun, log, wait = Bun.sleep } = options;
  const set = Bun.file(join(directory, "set.json"));
  const { tags } = setSchema.parse(await set.json());
  if (dryRun) {
    log("dry run: nothing is written, and drafts are not checked.");
  }

  /** The assets of the releases that are published by now. */
  const published = new Map<string, Digests>();
  let releases: Release[] | undefined;

  const publishTag = async (tag: string): Promise<void> => {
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

    // Look for the release last. A publish request that failed can still take
    // effect between these reads, and then the release is found.
    const tagCommit = await github.commitOf(`tags/${tag}`);
    if (!dryRun) releases ??= await github.listReleases();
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
      return;
    }

    await checkDirectory(files, expected);
    const builds = Object.values(manifest.platforms).map(({ build }) => build.commit);
    const uncommitted = [manifest.commit, ...builds].find((commit) => commit.endsWith("-dirty"));
    if (uncommitted) refuse(`has uncommitted changes from ${uncommitted}`);
    await checkMain(manifest);
    const refuseTag = (detail: string) =>
      fail(
        `has a tag, but no published release${detail}. GitHub does not allow the tag of a deleted immutable release again, so raise the revision`,
      );
    const refuseOtherCommit = (found: string | undefined) => {
      if (found && found !== manifest.commit) {
        refuseTag(`, and the tag is at ${found}, not ${manifest.commit}`);
      }
    };
    refuseOtherCommit(tagCommit);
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
      if (tagCommit) {
        log(
          `${tag} has a tag, but no published release. A real run needs the complete draft of the run that failed`,
        );
      }
      log(`would publish ${tag} with ${[...expected.keys()].toSorted().join(", ")}`);
      published.set(tag, expected);
      return;
    }

    let draft = releases!.find(
      (r) =>
        r.draft &&
        r.tag_name === tag &&
        r.target_commitish === manifest.commit &&
        assetProblems(r.assets, expected).length === 0,
    );
    // A draft is only published after all its files were checked. So a publish
    // request that created the tag and then failed left a complete draft.
    if (tagCommit && !draft) refuseTag(" and no complete draft of this commit");
    if (!draft) {
      draft = await github.createDraft({
        tag,
        commit: manifest.commit,
        body: releaseNotes(manifest),
      });
      for (const name of expected.keys()) {
        await github.upload(draft, name, join(files, name));
      }
    }
    const { assets, draft: unpublished } = await github.release(draft.id);
    const problems = assetProblems(assets, expected);
    for (const { name, size } of assets) {
      const local = Bun.file(join(files, name)).size;
      if (size !== local) problems.push(`${name} has ${size} of ${local} bytes`);
    }
    if (problems.length > 0) fail(`has a draft where ${problems.join(", and ")}`);

    // main can have moved during the upload, or since the draft was made. An
    // old publish request can have created the tag, which GitHub would keep.
    await checkMain(manifest);
    if (unpublished) {
      refuseOtherCommit(await github.commitOf(`tags/${tag}`));
      await github.publish(draft.id);
    }
    requireImmutable(await github.release(draft.id));
    await checkTag(manifest);
    published.set(tag, expected);
    log(`published ${tag}`);
  };

  for (const tag of tags) {
    // A read that `connect` already repeated is repeated here again. That is
    // fine, because both have a limit.
    await retry(
      () => publishTag(tag),
      wait,
      ({ message }) => {
        log(`${tag} is tried again after a temporary error: ${message}`);
        // The request that failed may have created a draft.
        releases = undefined;
      },
    );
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
