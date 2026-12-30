import { basename, join } from "node:path";
import type { LibraryInfo, RuntimeLibrary } from "../../manifest.ts";
import type { Recipe } from "../../recipe.ts";
import { compare } from "../../files.ts";
import { attempt } from "../run.ts";
import { checkAvailability, type SystemImport } from "./availability.ts";
import { macosPlatform, readBindings, readMachO } from "./macho.ts";
import type { Toolchain } from "./toolchain.ts";

const systemLibrary = "/usr/lib/libSystem.B.dylib";
const ownDirectory = "@loader_path";

function installNameOf(file: string): string {
  return `@rpath/${file}`;
}

/** Makes a library independent of the directory that it is in. */
export async function relocate(
  file: string,
  /** The prefix that the package was built for. */
  builtPrefix: string,
  run: (argv: readonly string[]) => Promise<void>,
): Promise<void> {
  const { loads, rpaths } = await readMachO(file);
  const changes = ["-id", installNameOf(basename(file))];
  for (const { path } of loads) {
    if (path.startsWith(`${builtPrefix}/`)) {
      changes.push("-change", path, installNameOf(basename(path)));
    }
  }
  for (const path of new Set(rpaths)) changes.push("-delete_rpath", path);
  await run(["install_name_tool", ...changes, file]);
  await run(["install_name_tool", "-add_rpath", ownDirectory, file]);
  // The changes make the signature invalid. The linker signs only for arm64.
  await run(["codesign", "--force", "--sign", "-", file]);
}

export interface LibraryReport {
  problems: string[];
  libraries: LibraryInfo[];
  /** By the name of the dependency. */
  runtime: Record<string, RuntimeLibrary[]>;
}

/** Checks the finished libraries, and describes them for the manifest. */
export async function inspectLibraries(options: {
  /** The directory with the files of the archive. */
  root: string;
  recipe: Pick<Recipe, "libraries" | "runtimeDependencies" | "systemLibraries">;
  arch: string;
  deploymentTarget: string;
  toolchain: Toolchain;
  /** The libraries of each runtime dependency, by its name. */
  dependencies: Readonly<Record<string, readonly LibraryInfo[]>>;
  temporaryDirectory: string;
}): Promise<LibraryReport> {
  const { recipe, arch, deploymentTarget, toolchain } = options;
  const report: LibraryReport = { problems: [], libraries: [], runtime: {} };
  const system = new Set([systemLibrary, ...recipe.systemLibraries.map(({ path }) => path)]);
  const own = new Set(recipe.libraries.map(({ file }) => installNameOf(file)));
  const providers = new Map(
    Object.entries(options.dependencies).flatMap(([name, libraries]) =>
      libraries.map(({ installName }) => [installName, name] as const),
    ),
  );
  // What the package loads from its dependencies, by the install name.
  const used = new Map<string, { version: string; symbols: Set<string> }>();

  for (const { file } of recipe.libraries) {
    const path = join(options.root, "lib", file);
    const fail = (text: string) => report.problems.push(`${file}: ${text}`);
    const macho = await readMachO(path);

    if (macho.arch !== arch) fail(`is for ${macho.arch}, not ${arch}`);
    if (macho.platform !== macosPlatform) fail("is not for macOS");
    if (macho.minimumOs !== deploymentTarget) {
      fail(`needs macOS ${macho.minimumOs}, not ${deploymentTarget}`);
    }
    if (macho.installName !== installNameOf(file)) {
      fail(`has the install name ${macho.installName}`);
    }
    if (macho.rpaths.join() !== ownDirectory) {
      fail(`has the rpaths [${macho.rpaths.join(", ")}]`);
    }
    if (!macho.twoLevelNamespace) fail("has a flat namespace");
    const signature = await attempt(["codesign", "--verify", "--strict", path], {
      env: toolchain.env,
    });
    if (signature.code !== 0) fail(`bad signature: ${signature.stderr.trim()}`);

    for (const load of macho.loads) {
      if (providers.has(load.path)) {
        const entry = used.get(load.path);
        if (!entry) {
          used.set(load.path, {
            version: load.compatibilityVersion,
            symbols: new Set(),
          });
        }
      } else if (!system.has(load.path) && !own.has(load.path)) {
        fail(`loads ${load.path}, which the recipe does not declare`);
      }
    }

    // The checks below, and the manifest, only know the symbol table.
    const bindings = await readBindings(path, toolchain.env);
    if (macho.imports.length > 0 && bindings.size === 0) {
      throw new Error(`${file} imports symbols, but dyld_info lists none`);
    }
    const known = new Set([...macho.exports, ...macho.imports.map(({ symbol }) => symbol)]);
    for (const symbol of bindings) {
      if (!known.has(symbol)) fail(`binds ${symbol}, which its symbol table does not have`);
    }

    const systemImports: SystemImport[] = [];
    for (const { symbol, library } of macho.imports) {
      if (typeof library !== "string") {
        fail(`${symbol} belongs to no library, but to ${library.missing}`);
      } else if (system.has(library)) {
        systemImports.push({ symbol, library });
      } else {
        used.get(library)?.symbols.add(symbol);
      }
    }
    const unavailable = await checkAvailability(
      toolchain,
      arch,
      deploymentTarget,
      systemImports,
      recipe.systemLibraries.flatMap(({ headers }) => headers),
      options.temporaryDirectory,
    );
    unavailable.forEach(fail);

    report.libraries.push({
      file,
      installName: macho.installName ?? "",
      currentVersion: macho.currentVersion,
      compatibilityVersion: macho.compatibilityVersion,
      symbols: macho.exports,
    });
  }

  for (const name of recipe.runtimeDependencies) {
    const libraries = [...used]
      .filter(([installName]) => providers.get(installName) === name)
      .map(([installName, { version, symbols }]) => ({
        installName,
        compatibilityVersion: version,
        symbols: [...symbols].toSorted(compare),
      }));
    if (libraries.length === 0) {
      report.problems.push(`no library loads the declared dependency ${name}`);
    }
    report.runtime[name] = libraries;
  }
  return report;
}
