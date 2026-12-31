import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "bun:test";
import { sha256 } from "../src/files.ts";
import type { Asset, GitHub, Release } from "../src/github.ts";
import type { Dependency, Manifest } from "../src/manifest.ts";
import {
  dependenciesOf,
  type Platform,
  platforms,
  type Recipe,
  releaseTag,
} from "../src/recipe.ts";

const directories: string[] = [];

// bunfig.toml loads this file first. Otherwise the hook would only run for the
// first test file that imports it.
afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

export async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "emacs-build-deps-"));
  directories.push(directory);
  return directory;
}

export function makeRecipe(name: string, changes: Partial<Recipe> = {}): Recipe {
  const { version = "1.0" } = changes;
  return {
    name,
    version,
    revision: 1,
    source: {
      url: `https://example.org/${name}-${version}.tar.xz`,
      sha256: sha256(`source of ${name}`),
      directory: `${name}-${version}`,
    },
    patches: [],
    licenses: ["LICENSE"],
    platforms,
    hostTools: [],
    buildDependencies: [],
    runtimeDependencies: [],
    systemLibraries: [],
    libraries: [{ file: `lib${name}.1.dylib`, links: [] }],
    headers: [`${name}.h`],
    pkgConfig: [],
    build: async () => {},
    ...changes,
  };
}

/** The content of the archive that makeManifest describes. */
export function archiveText(tag: string, platform: Platform): string {
  return `archive of ${tag} for ${platform}`;
}

/** A manifest as a build writes it, for some platforms. */
export function makeManifest(
  recipe: Recipe,
  options: {
    platforms?: readonly Platform[];
    dependencies?: readonly Manifest[];
    commit?: string;
    buildCommit?: string;
    recipe?: Manifest["recipe"];
    key?: string;
    xcode?: string;
  } = {},
): Manifest {
  const tag = releaseTag(recipe);
  const commit = options.commit ?? "a".repeat(40);
  const describe = (platform: Platform, dependency: Manifest): Dependency => {
    const { name, version, revision } = dependency;
    const build = dependency.platforms[platform]!;
    const common = {
      name,
      version,
      revision,
      tag: dependency.tag,
      archiveSha256: build.archive.sha256,
    };
    if (recipe.buildDependencies.includes(name)) {
      return { kind: "build", ...common };
    }
    return {
      kind: "runtime",
      ...common,
      libraries: build.libraries.map(({ installName, compatibilityVersion }) => ({
        installName,
        compatibilityVersion,
        symbols: [`_${name}_open`],
      })),
    };
  };
  return {
    schemaVersion: 1,
    name: recipe.name,
    version: recipe.version,
    revision: recipe.revision,
    tag,
    recipe: options.recipe ?? { data: sha256("data"), text: sha256("text") },
    commit,
    source: {
      url: recipe.source.url,
      file: `${recipe.name}-${recipe.version}.tar.xz`,
      sha256: recipe.source.sha256,
    },
    patches: [],
    licenses: [`share/licenses/${recipe.name}/LICENSE`],
    platforms: Object.fromEntries(
      (options.platforms ?? recipe.platforms).map((platform) => {
        const content = archiveText(tag, platform);
        return [
          platform,
          {
            archive: {
              file: `${tag}-${platform}.tar.xz`,
              size: content.length,
              sha256: sha256(content),
            },
            deploymentTarget: "12.0",
            build: {
              key: options.key ?? sha256(`${tag} ${platform}`),
              commit: options.buildCommit ?? commit,
              compiler: "clang",
              xcode: options.xcode ?? "26.6",
              sdk: "26.5",
              hostTools: {},
              flags: {},
            },
            libraries: recipe.libraries.map(({ file }) => ({
              file,
              installName: `@rpath/${file}`,
              currentVersion: "1.0.0",
              compatibilityVersion: "1.0.0",
              symbols: [`_${recipe.name}_close`, `_${recipe.name}_open`],
            })),
            dependencies: dependenciesOf(recipe).map((name) =>
              describe(
                platform,
                options.dependencies!.find((m) => m.name === name)!,
              ),
            ),
          },
        ];
      }),
    ),
  };
}

/** Writes files by name, and creates their directories. */
export async function writeFiles(
  directory: string,
  files: Readonly<Record<string, string>>,
): Promise<void> {
  await mkdir(directory, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    await Bun.write(join(directory, name), content);
  }
}

/** GitHub in memory, with what GitHub enforces for immutable releases. */
export class FakeGitHub implements GitHub {
  main = "a".repeat(40);
  immutableReleases = true;
  releases: Release[] = [];
  tags = new Map<string, string>();
  /** The names of the methods that changed something, in order. */
  writes: string[] = [];
  lookups: string[] = [];
  /** Runs before every read of a release or a commit, with the name of the method. */
  beforeRead: (method: string) => Promise<void> = async () => {};
  #contents = new Map<number, Uint8Array>();
  #nextId = 1;

  /** Adds a release as if an earlier run had published it. */
  addRelease(
    tag: string,
    files: Readonly<Record<string, string>>,
    changes: Partial<Release> = {},
  ): Release {
    const release = {
      id: this.#nextId++,
      tag_name: tag,
      target_commitish: this.main,
      draft: false,
      immutable: true,
      assets: Object.entries(files).map(([name, content]) =>
        this.#asset(name, new TextEncoder().encode(content)),
      ),
      ...changes,
    };
    this.releases.push(release);
    if (!release.draft) this.tags.set(tag, release.target_commitish);
    return release;
  }

  #asset(name: string, content: Uint8Array): Asset {
    const id = this.#nextId++;
    this.#contents.set(id, content);
    return {
      id,
      name,
      size: content.length,
      digest: `sha256:${sha256(content)}`,
      state: "uploaded",
      browser_download_url: `https://example.org/${id}`,
    };
  }

  #find(id: number): Release {
    const release = this.releases.find((r) => r.id === id);
    if (!release) throw new Error(`no release ${id}`);
    return release;
  }

  async publishedRelease(tag: string): Promise<Release | undefined> {
    await this.beforeRead("publishedRelease");
    this.lookups.push(tag);
    return this.releases.find((r) => r.tag_name === tag && !r.draft);
  }

  async listReleases(): Promise<Release[]> {
    await this.beforeRead("listReleases");
    return structuredClone(this.releases);
  }

  async release(id: number): Promise<Release> {
    await this.beforeRead("release");
    return structuredClone(this.#find(id));
  }

  async commitOf(ref: string): Promise<string | undefined> {
    await this.beforeRead("commitOf");
    if (ref === "heads/main") return this.main;
    return this.tags.get(ref.replace(/^tags\//, ""));
  }

  async download({ id }: Asset): Promise<Uint8Array> {
    return this.#contents.get(id)!;
  }

  async saveDraft(
    id: number | undefined,
    { tag, commit }: { tag: string; commit: string },
  ): Promise<Release> {
    this.writes.push(`saveDraft ${tag}`);
    const release =
      id === undefined
        ? this.addRelease(tag, {}, { draft: true, immutable: false })
        : this.#find(id);
    release.target_commitish = commit;
    return structuredClone(release);
  }

  async upload({ id }: Release, name: string, file: string): Promise<void> {
    this.writes.push(`upload ${name}`);
    const { assets, immutable } = this.#find(id);
    if (immutable) throw new Error("the release is immutable");
    if (assets.some((asset) => asset.name === name)) {
      throw new Error(`${name} already exists`);
    }
    assets.push(this.#asset(name, await Bun.file(file).bytes()));
  }

  async deleteAsset({ id, name }: Asset): Promise<void> {
    this.writes.push(`deleteAsset ${name}`);
    for (const release of this.releases) {
      if (release.immutable && release.assets.some((asset) => asset.id === id)) {
        throw new Error("the release is immutable");
      }
      release.assets = release.assets.filter((asset) => asset.id !== id);
    }
  }

  async publish(id: number): Promise<void> {
    const release = this.#find(id);
    this.writes.push(`publish ${release.tag_name}`);
    const other = this.releases.find((r) => r.tag_name === release.tag_name && !r.draft);
    if (other && other !== release) throw new Error(`${release.tag_name} is published already`);
    release.draft = false;
    release.immutable = this.immutableReleases;
    // GitHub keeps a tag that is already there.
    if (!this.tags.has(release.tag_name)) {
      this.tags.set(release.tag_name, release.target_commitish);
    }
  }
}
