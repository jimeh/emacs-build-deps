import { availableParallelism, constants, getPriority, setPriority } from "node:os";
import { basename, join } from "node:path";
import { deploymentTargets, repository } from "../config.ts";
import { recipes } from "../recipes/index.ts";
import { assemble, writeBuildSet } from "./assemble.ts";
import { createBuilder, hostPlatform } from "./build/build.ts";
import { capture } from "./build/run.ts";
import { connect } from "./github.ts";
import { validate } from "./graph.ts";
import { publish } from "./publish.ts";
import { resolve } from "./resolve.ts";
import { pruneStore } from "./store.ts";

const root = join(import.meta.dir, "..");
const cache = join(root, ".build");
const builds = join(cache, "out");
const dist = join(root, "dist");

const github = connect(repository, process.env["GH_TOKEN"] || process.env["GITHUB_TOKEN"]);

async function currentCommit(): Promise<string> {
  const git = (...args: string[]) => capture(["git", ...args], { cwd: root });
  const changes = await git("status", "--porcelain");
  return (await git("rev-parse", "HEAD")) + (changes === "" ? "" : "-dirty");
}

function countFrom(variable: string, fallback: number): number {
  const count = Number(process.env[variable] || fallback);
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`${variable} must be a positive number`);
  }
  return count;
}

const inActions = process.env["GITHUB_ACTIONS"] === "true";

function warn(message: string): void {
  console.warn(inActions ? `::warning::${message}` : `warning: ${message}`);
}

/** Prints all with one call, so that no line of another package comes in between. */
function printLog(tag: string, text: string): void {
  console.log(inActions ? `::group::The log of ${tag}\n${text}\n::endgroup::` : text);
}

async function runBuild(names: readonly string[], prune: boolean): Promise<void> {
  const platform = hostPlatform();
  const jobs = countFrom("BUILD_JOBS", availableParallelism());
  const atOnce = Math.min(countFrom("BUILD_PACKAGES", 2), jobs);
  // The commands of the builds inherit this, so that the Mac stays usable.
  setPriority(Math.max(getPriority(), constants.priority.PRIORITY_BELOW_NORMAL));
  const packages = await resolve({
    registry: recipes,
    names: names.length > 0 ? names : Object.keys(recipes),
    platform,
    deploymentTarget: deploymentTargets[platform],
    root,
    cache,
    github,
    builder: await createBuilder({
      sources: join(cache, "sources"),
      commit: await currentCommit(),
      jobs: Math.floor(jobs / atOnce),
    }),
    builds: atOnce,
    report: console.log,
    printLog,
    warn,
  });
  await writeBuildSet(
    packages,
    root,
    join(builds, platform),
    platform,
    deploymentTargets[platform],
  );
  if (prune) {
    const entries = packages
      .filter(({ state }) => state !== "published")
      .map(({ directory }) => basename(directory));
    await pruneStore(join(cache, "store"), new Set(entries), join(cache, "work"));
  }
  for (const { manifest, state } of packages) {
    console.log(`${manifest.tag} ${platform}: ${state}`);
  }
}

const usage = `usage: cli.ts build [--prune] [PACKAGE...]
       cli.ts assemble
       cli.ts publish [--write]`;

async function main([command, ...args]: readonly string[]): Promise<void> {
  const options = args.filter((arg) => arg.startsWith("-")).join(" ");
  const names = args.filter((arg) => !arg.startsWith("-"));
  validate(recipes);
  if (command === "build" && ["", "--prune"].includes(options)) {
    await runBuild(names, options === "--prune");
    return;
  }
  if (names.length > 0) throw new Error(usage);
  if (command === "assemble" && options === "") {
    await assemble({
      registry: recipes,
      root,
      builds,
      output: dist,
      commit: await currentCommit(),
      deploymentTargets,
    });
  } else if (command === "publish" && ["", "--write"].includes(options)) {
    const dryRun = options !== "--write";
    if (!dryRun && !inActions) {
      throw new Error(
        "only the release workflow publishes. Start .github/workflows/release.yml, as docs/releasing.md describes",
      );
    }
    await publish({
      github,
      directory: dist,
      dryRun,
      log: console.log,
    });
  } else {
    throw new Error(usage);
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
