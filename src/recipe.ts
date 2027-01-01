import { join } from "node:path";
import { canonicalJson, listFiles, sha256, sha256File } from "./files.ts";

export const platforms = ["macos-arm64", "macos-x86_64"] as const;
export type Platform = (typeof platforms)[number];

/** The programs that src/build/macos/tools.ts can download for a build. */
export type ToolName =
  | "checkasm"
  | "cmake"
  | "glib-tools"
  | "meson"
  | "nasm"
  | "ninja"
  | "pkgconf"
  | "rust-arm64"
  | "rust-x86_64"
  | "trietool";

export interface Library {
  /** The file name that programs load, such as libz.1.dylib. */
  file: string;
  /** Other names for it, such as libz.dylib, which linkers look for. */
  links: readonly string[];
}

export interface Recipe<Id extends string = string> {
  name: Id;
  /** Numbers with dots between them. */
  version: string;
  /** Starts at 1 for every version, and goes up to publish a version again. */
  revision: number;
  source: {
    url: string;
    sha256: string;
    /** The directory that the archive unpacks into. */
    directory: string;
  };
  /**
   * The path of Cargo.lock in the source. The build downloads every crate that it lists,
   * and compares them with the checksums in it, so that Cargo needs no network.
   */
  cargoLock?: string;
  /** Files beside the recipe, applied in this order with `patch -p1`. */
  patches: readonly string[];
  /** Files in the source. */
  licenses: readonly string[];
  platforms: readonly Platform[];
  /** Programs of the system that run during the build. */
  hostTools: readonly string[];
  /**
   * Programs that run during the build, but that the system does not have. Nothing of
   * them becomes part of the result.
   */
  downloadedTools?: Partial<Record<Platform, readonly ToolName[]>>;
  /** Packages that become part of the result: static libraries and headers. */
  buildDependencies: readonly Id[];
  /** Packages whose libraries the result loads. */
  runtimeDependencies: readonly Id[];
  /**
   * System libraries that the result may load besides libSystem, and the headers
   * that declare what it uses from them.
   */
  systemLibraries: readonly { path: string; headers: readonly string[] }[];
  libraries: readonly Library[];
  /** What to ship from include/: files, links, or whole directories. */
  headers: readonly string[];
  /** What to ship from lib/pkgconfig/. */
  pkgConfig: readonly string[];
  /**
   * Static libraries that the package itself reads at run time, relative to lib/.
   * They must come from its own source. One of another package would make that a
   * build dependency.
   */
  supportArchives?: readonly string[];
  /**
   * The tests of the package need sockets. Then its whole build can use sockets on the
   * addresses of this Mac and in its work directory. Every other build has no network.
   */
  localSockets?: true;
  build: (context: BuildContext) => Promise<void>;
}

export interface BuildContext {
  /** The unpacked and patched source, where commands run. */
  source: string;
  /** Where to install. */
  prefix: string;
  /** The prefix of each declared dependency. */
  dependencies: Readonly<Record<string, string>>;
  jobs: number;
  platform: Platform;
  /**
   * Runs a command in the sandbox, and throws if it fails. It runs in the source
   * without another directory.
   */
  run: (argv: readonly string[], cwd?: string) => Promise<void>;
  /**
   * Writes the licenses of the Rust code in the library into the source, as RUST-CRATES.txt
   * and RUST-STANDARD-LIBRARY.html. A recipe with `cargoLock` ships both.
   */
  writeCrateLicenses: (options: {
    /** The Rust package of the library. */
    name: string;
    features: readonly string[];
  }) => Promise<void>;
  /**
   * Writes the license files and all comments about copyright in these directories of the source
   * into it, as NOTICES.txt. The license of a package often does not name every owner, or the
   * licenses of single files. A recipe that calls this also ships the file.
   */
  writeNotices: (
    directories: readonly string[],
    /** `unicode` adds the license of Unicode, for code with tables from its data. */
    options?: { unicode?: boolean },
  ) => Promise<void>;
  /** Runs `configure`, `make`, the tests of the package, and `make install`. */
  configureMake: (options: {
    /** Arguments of `configure` besides the prefix. */
    configure: readonly string[];
    /** The target of `make` that runs the tests. */
    check: string;
    /** Arguments of `make install`, such as other values for its variables. */
    install?: readonly string[];
  }) => Promise<void>;
  /** Runs `cmake`, the build, the tests of the package, and the installation. */
  cmake: (options: {
    /** Arguments of `cmake` besides the prefix and the kind of build. */
    configure: readonly string[];
    /** Where CMakeLists.txt is, if not at the top of the source. */
    directory?: string;
  }) => Promise<void>;
  /** Runs `meson setup`, the build, the tests of the package, and the installation. */
  meson: (options: {
    /** Arguments of `meson setup` besides the prefix and the kind of build. */
    configure: readonly string[];
    /** Arguments of `meson install`. */
    install?: readonly string[];
    /**
     * Gives each test this many times its limit, instead of the default in `steps.ts`. Only for
     * tests that need even more on a slow Mac.
     */
    timeoutMultiplier?: number;
  }) => Promise<void>;
}

/** The recipe of each package by its name, or one for each version that is maintained. */
export type Registry = Readonly<Record<string, Recipe | readonly Recipe[]>>;

export function releaseTag(recipe: Pick<Recipe, "name" | "version" | "revision">): string {
  return `${recipe.name}-${recipe.version}-r${recipe.revision}`;
}

export function dependenciesOf(recipe: Recipe): string[] {
  return [...recipe.buildDependencies, ...recipe.runtimeDependencies];
}

export interface RecipeDigests {
  /** Covers what the recipe declares, and the content of its patches. */
  data: string;
  /** Covers all files of the recipe, so also comments and the build steps. */
  text: string;
}

export async function recipeDigests(recipe: Recipe, directory: string): Promise<RecipeDigests> {
  const { build: _, ...data } = recipe;
  const patches = await Promise.all(
    recipe.patches.map((file) => sha256File(join(directory, file))),
  );
  return {
    data: sha256(canonicalJson({ recipe: data, patches })),
    text: await digestFiles(directory, await listFiles(directory)),
  };
}

/** A digest of the names and the content of files below a directory. */
export async function digestFiles(root: string, files: readonly string[]): Promise<string> {
  const digests = await Promise.all(
    files.map(async (file) => [file, await sha256File(join(root, file))]),
  );
  return sha256(canonicalJson(digests));
}
