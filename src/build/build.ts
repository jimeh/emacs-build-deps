import { appendFile, copyFile, mkdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { sha256File } from "../files.ts";
import {
  type Dependency,
  formatManifest,
  type Manifest,
  type RuntimeLibrary,
} from "../manifest.ts";
import { dependenciesOf, type Platform, platforms, releaseTag } from "../recipe.ts";
import type { Builder, BuildRequest } from "../resolve.ts";
import { fetchSource } from "../source.ts";
import {
  checkFiles,
  collectFiles,
  licenseFiles,
  relocatePkgConfig,
  setTimes,
  supportArchiveFiles,
} from "./files.ts";
import { inspectArchive } from "./macos/archives.ts";
import { type Crate, fetchCrates, vendorCrates, writeCrateLicenses } from "./crates.ts";
import { writeNotices } from "./notices.ts";
import { inspectLibraries, relocate } from "./macos/libraries.ts";
import { sandbox, withShortPath } from "./macos/sandbox.ts";
import {
  describeToolchain,
  findToolchain,
  targetFlags,
  type Toolchain,
} from "./macos/toolchain.ts";
import { downloadedTools, type Tool } from "./macos/tools.ts";
import { run } from "./run.ts";
import { buildContext } from "./steps.ts";

/** The platform of this machine. Builds are never cross-compiled. */
export function hostPlatform(): Platform {
  const system = process.platform === "darwin" ? "macos" : process.platform;
  const arch = process.arch === "x64" ? "x86_64" : process.arch;
  const name = `${system}-${arch}`;
  const platform = platforms.find((known) => known === name);
  if (!platform) throw new Error(`there are no builds for ${name}`);
  return platform;
}

export async function createBuilder(options: {
  /** The directory for downloaded sources and tools. */
  sources: string;
  commit: string;
  /** How many processors one build uses. */
  jobs: number;
}): Promise<Builder> {
  const toolchain = await findToolchain();
  return {
    environment: (recipe) => describeToolchain(toolchain, recipe, hostPlatform()),
    async build(request) {
      const { recipe, log } = request;
      const sourceFile = await fetchSource(recipe.source, options.sources, log);
      const tools: BuildTool[] = [];
      for (const tool of Object.values(downloadedTools(recipe, request.platform))) {
        tools.push({ ...tool, file: await fetchSource(tool, options.sources, log) });
      }
      const crates = await fetchCrates(recipe, sourceFile, options.sources, log);
      return build({ ...options, ...request, toolchain, sourceFile, tools, crates });
    },
  };
}

/** A tool with its downloaded archive. */
export type BuildTool = Tool & { file: string };

type Build = BuildRequest & {
  toolchain: Toolchain;
  sourceFile: string;
  tools: readonly BuildTool[];
  crates: readonly Crate[];
  commit: string;
  jobs: number;
};

async function build(options: Build): Promise<string> {
  const temporaryDirectory = join(options.work, "tmp");
  await mkdir(temporaryDirectory);
  // The tests put their sockets there.
  return options.recipe.localSockets
    ? withShortPath(temporaryDirectory, (link) => buildPackage(options, link))
    : buildPackage(options, temporaryDirectory);
}

async function buildPackage(options: Build, temporaryDirectory: string): Promise<string> {
  const { recipe, platform, deploymentTarget, toolchain, work, log } = options;
  const tag = releaseTag(recipe);
  const arch = platform.replace(/^macos-/, "");
  const note = (line: string) => appendFile(log, `${line}\n`);
  await note(`building ${tag} for ${platform} in ${work}`);

  const prefix = join(work, "prefix");
  const root = join(work, "root");
  const finished = join(work, "finished");
  const home = join(work, "home");
  for (const path of [prefix, root, finished, home]) {
    await mkdir(path);
  }

  const isolation = await sandbox(work, toolchain.developerDirectory, {
    localSockets: recipe.localSockets,
  });
  const environment = {
    ...toolchain.env,
    HOME: home,
    TMPDIR: temporaryDirectory,
  };
  const runIsolated = async (
    argv: readonly string[],
    cwd = work,
    flags: Readonly<Record<string, string>> = {},
  ) => {
    const time = new Date().toTimeString().slice(0, 8);
    await note(`[${time}] $ ${argv.join(" ")}`);
    await run([...isolation, ...argv], {
      cwd,
      env: { ...environment, ...flags },
      log,
    });
  };

  const inputs = await unpackInputs(options, runIsolated);
  const source = await unpackSource(options, runIsolated);
  const toolDirectories = await unpackTools(options.tools, work, runIsolated);
  const libraries = Object.values(inputs).map((input) => `${input}/lib`);
  await vendorCrates(options.crates, work, home, libraries, runIsolated);
  const flags = compilerFlags(options, arch, inputs);
  const runInSource = (argv: readonly string[], cwd = source) =>
    runIsolated(argv, cwd, {
      CC: toolchain.cc,
      CXX: toolchain.cxx,
      MACOSX_DEPLOYMENT_TARGET: deploymentTarget,
      // Meson starts Cargo, and Cargo the tests, without a limit.
      CARGO_BUILD_JOBS: `${options.jobs}`,
      RUST_TEST_THREADS: `${options.jobs}`,
      PATH: [...toolDirectories, toolchain.env.PATH].join(":"),
      // Also those of indirect dependencies, because .pc files name each other.
      PKG_CONFIG_LIBDIR: libraries.map((directory) => `${directory}/pkgconfig`).join(":"),
      ...flags,
    });
  await recipe.build(
    buildContext({
      source,
      prefix,
      dependencies: Object.fromEntries(dependenciesOf(recipe).map((name) => [name, inputs[name]!])),
      jobs: options.jobs,
      platform,
      run: runInSource,
      writeCrateLicenses: (crates) => writeCrateLicenses(crates, source, work, runInSource),
      writeNotices: (directories, { unicode = false } = {}) =>
        writeNotices(directories, unicode, source),
    }),
  );

  const omitted = await collectFiles(recipe, source, prefix, root);
  if (omitted.length > 0) await note(`not shipped: ${omitted.join(" ")}`);
  await relocatePkgConfig(recipe, root, prefix);
  for (const { file } of recipe.libraries) {
    await relocate(join(root, "lib", file), prefix, runIsolated);
  }

  const problems = await checkFiles(recipe, root, [
    work,
    temporaryDirectory,
    toolchain.developerDirectory,
    toolchain.sdk,
  ]);
  const report = await inspectLibraries({
    root,
    recipe,
    arch,
    deploymentTarget,
    toolchain,
    dependencies: Object.fromEntries(
      recipe.runtimeDependencies.map((name) => [
        name,
        inputOf(options, name).platforms[platform]!.libraries,
      ]),
    ),
    temporaryDirectory,
  });
  problems.push(...report.problems);
  const supportArchives = supportArchiveFiles(recipe);
  for (const file of supportArchives) {
    problems.push(...(await inspectArchive(root, file, arch, deploymentTarget, toolchain)));
  }
  if (problems.length > 0) {
    throw new Error(`${tag} is not fit for release:\n  ${problems.join("\n  ")}`);
  }

  const archive = `${tag}-${platform}.tar.xz`;
  await createArchive(root, join(finished, archive), work, environment, log);
  const sourceName = basename(options.sourceFile);
  await copyFile(options.sourceFile, join(finished, sourceName));
  const manifest: Manifest = {
    schemaVersion: 1,
    name: recipe.name,
    version: recipe.version,
    revision: recipe.revision,
    tag,
    recipe: options.digests,
    commit: options.commit,
    source: {
      url: recipe.source.url,
      file: sourceName,
      sha256: recipe.source.sha256,
    },
    patches: await Promise.all(
      recipe.patches.map(async (file) => ({
        file,
        sha256: await sha256File(join(options.recipeDirectory, file)),
      })),
    ),
    licenses: licenseFiles(recipe),
    platforms: {
      [platform]: {
        archive: {
          file: archive,
          size: (await stat(join(finished, archive))).size,
          sha256: await sha256File(join(finished, archive)),
        },
        deploymentTarget,
        build: {
          key: options.key,
          commit: options.commit,
          ...options.environment,
          flags: Object.fromEntries(
            Object.entries(flags).map(([name, value]) => [
              name,
              value.replaceAll(work, "<work>").replaceAll(toolchain.sdk, "<sdk>"),
            ]),
          ),
        },
        libraries: report.libraries,
        ...(supportArchives.length > 0 ? { supportArchives } : {}),
        dependencies: describeDependencies(options, report.runtime),
      },
    },
  };
  await Bun.write(join(finished, "manifest.json"), formatManifest(manifest));
  return finished;
}

export type RunIsolated = (argv: readonly string[], cwd?: string) => Promise<void>;

function inputOf({ inputs }: Build, name: string): Manifest {
  return inputs.find(({ recipe }) => recipe.name === name)!.manifest;
}

/** Unpacks each input into its own prefix, and returns the prefixes. */
async function unpackInputs(
  { inputs, platform, work }: Build,
  runIsolated: RunIsolated,
): Promise<Record<string, string>> {
  const prefixes: Record<string, string> = {};
  for (const { recipe, manifest, directory } of inputs) {
    const { file } = manifest.platforms[platform]!.archive;
    const prefix = join(work, "inputs", recipe.name);
    prefixes[recipe.name] = prefix;
    await mkdir(prefix, { recursive: true });
    await copyFile(join(directory, file), join(work, file));
    await runIsolated(["/usr/bin/tar", "-xf", file, "-C", prefix]);
  }
  return prefixes;
}

/** Unpacks the tools into the work directory, and returns where their programs are. */
export async function unpackTools(
  tools: readonly BuildTool[],
  work: string,
  runIsolated: RunIsolated,
): Promise<string[]> {
  const directories: string[] = [];
  for (const [i, { file, directory, programs, prepare }] of tools.entries()) {
    const unpacked = join(work, "tools", `${i}`);
    await mkdir(unpacked, { recursive: true });
    const copy = join(work, "tools", basename(file));
    await copyFile(file, copy);
    await runIsolated(["/usr/bin/tar", "-xf", copy, "-C", unpacked]);
    if (prepare) await runIsolated(["/bin/sh", "-ec", prepare], unpacked);
    const path = join(unpacked, directory);
    for (const program of programs) {
      if (!Bun.which(program, { PATH: path })) {
        throw new Error(`${basename(file)} has no program ${directory}/${program}`);
      }
    }
    directories.push(path);
  }
  return directories;
}

async function unpackSource(
  { recipe, recipeDirectory, sourceFile, work }: Build,
  runIsolated: RunIsolated,
): Promise<string> {
  const file = basename(sourceFile);
  await copyFile(sourceFile, join(work, file));
  await mkdir(join(work, "source"));
  await runIsolated(["/usr/bin/tar", "-xf", file, "-C", "source"]);
  const source = join(work, "source", recipe.source.directory);
  for (const patch of recipe.patches) {
    const copy = join(work, patch);
    await copyFile(join(recipeDirectory, patch), copy);
    await runIsolated(["/usr/bin/patch", "-p1", "--batch", "-d", source, "-i", copy]);
  }
  return source;
}

function compilerFlags(
  { recipe, toolchain, deploymentTarget }: Build,
  arch: string,
  inputs: Readonly<Record<string, string>>,
): Record<string, string> {
  const target = targetFlags(toolchain, arch, deploymentTarget);
  // Many packages optimise by default only when CFLAGS is not set.
  const compile = ["-O2", ...target, "-Werror=unguarded-availability-new"];
  const declared = dependenciesOf(recipe).map((name) => inputs[name]!);
  const flags = {
    CFLAGS: compile,
    CXXFLAGS: compile,
    OBJCFLAGS: compile,
    CPPFLAGS: declared.map((prefix) => `-I${prefix}/include`),
    LDFLAGS: [
      ...target,
      "-Wl,-headerpad_max_install_names",
      ...declared.map((prefix) => `-L${prefix}/lib`),
      // For the tests of the package. The finished libraries lose this.
      ...Object.values(inputs).map((prefix) => `-Wl,-rpath,${prefix}/lib`),
    ],
  };
  return Object.fromEntries(
    Object.entries(flags).map(([name, values]) => [name, values.join(" ")]),
  );
}

/** Packs all files in a fixed order, with a fixed owner and time. */
async function createArchive(
  root: string,
  archive: string,
  work: string,
  env: Readonly<Record<string, string>>,
  log: string,
): Promise<void> {
  const list = join(work, "files.txt");
  await Bun.write(list, (await setTimes(root)).join("\n"));
  await run(
    [
      "/usr/bin/tar",
      "-cJf",
      archive,
      "-C",
      root,
      "-n",
      "-T",
      list,
      "--no-mac-metadata",
      "--no-xattrs",
      "--no-acls",
      "--no-fflags",
      "--uid",
      "0",
      "--gid",
      "0",
      "--uname",
      "",
      "--gname",
      "",
    ],
    { env, log },
  );
}

function describeDependencies(
  options: Build,
  runtime: Readonly<Record<string, RuntimeLibrary[]>>,
): Dependency[] {
  const describe = (name: string) => {
    const input = inputOf(options, name);
    const { version, revision, tag } = input;
    const archiveSha256 = input.platforms[options.platform]!.archive.sha256;
    return { name, version, revision, tag, archiveSha256 };
  };
  return [
    ...options.recipe.buildDependencies.map((name) => ({
      kind: "build" as const,
      ...describe(name),
    })),
    ...options.recipe.runtimeDependencies.map((name) => ({
      kind: "runtime" as const,
      ...describe(name),
      libraries: runtime[name]!,
    })),
  ];
}
