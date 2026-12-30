import { appendFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { basename, join } from "node:path";
import { deploymentTargets, repository } from "../config.ts";
import { recipes } from "../recipes/index.ts";
import { assemble, writeBuildSet } from "./assemble.ts";
import { createBuilder, hostPlatform } from "./build/build.ts";
import { capture } from "./build/run.ts";
import { sha256 } from "./files.ts";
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

function jobCount(): number {
  const jobs = Number(process.env["BUILD_JOBS"] || availableParallelism());
  if (!Number.isInteger(jobs) || jobs < 1) {
    throw new Error("BUILD_JOBS must be a positive number");
  }
  return jobs;
}

function warn(message: string): void {
  const inActions = process.env["GITHUB_ACTIONS"] === "true";
  console.warn(inActions ? `::warning::${message}` : `warning: ${message}`);
}

async function runBuild(names: readonly string[], prune: boolean): Promise<void> {
  const platform = hostPlatform();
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
      jobs: jobCount(),
    }),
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
    await pruneStore(join(cache, "store"), new Set(entries));
    await writeStoreKey(entries);
  }
  for (const { manifest, state } of packages) {
    console.log(`${manifest.tag} ${platform}: ${state}`);
  }
}

/** Tells the workflow the key of its cache, or nothing for an empty store. */
async function writeStoreKey(entries: readonly string[]): Promise<void> {
  const output = process.env["GITHUB_OUTPUT"];
  if (!output) return;
  const key = entries.length > 0 ? sha256(entries.toSorted().join("\n")) : "";
  await appendFile(output, `store-key=${key}\n`);
}

const usage = `usage: cli.ts build [--prune] [PACKAGE...]
       cli.ts assemble
       cli.ts publish [--dry-run]`;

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
      builds,
      output: dist,
      commit: await currentCommit(),
      deploymentTargets,
    });
  } else if (command === "publish" && ["", "--dry-run"].includes(options)) {
    await publish({
      github,
      directory: dist,
      dryRun: options === "--dry-run",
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
