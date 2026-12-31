import { z } from "zod";
import { platforms } from "./recipe.ts";

const digest = z.string().regex(/^[0-9a-f]{64}$/);
// A build of uncommitted changes says so, and cannot be published.
const commit = z.string().regex(/^[0-9a-f]{40}(-dirty)?$/);
// These become paths, so they must not contain any directory.
const fileName = z.string().regex(/^[A-Za-z0-9][\w.+-]*$/);
const dylibVersion = z.string().regex(/^\d+\.\d+\.\d+$/);

const packageVersion = {
  name: z.string(),
  version: z.string().regex(/^\d+(\.\d+)*$/),
  revision: z.int().positive(),
  tag: fileName,
};

const library = z.strictObject({
  file: fileName,
  installName: z.string(),
  currentVersion: dylibVersion,
  compatibilityVersion: dylibVersion,
  /** The exported symbols. */
  symbols: z.array(z.string()),
});

/** What a package was built against. */
const dependency = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("build"),
    ...packageVersion,
    archiveSha256: digest,
  }),
  z.strictObject({
    kind: z.literal("runtime"),
    ...packageVersion,
    archiveSha256: digest,
    /** The libraries of the dependency that the package loads. */
    libraries: z.array(
      z.strictObject({
        installName: z.string(),
        compatibilityVersion: dylibVersion,
        /** The symbols that the package imports from this library. */
        symbols: z.array(z.string()),
      }),
    ),
  }),
]);

const environment = z.strictObject({
  compiler: z.string(),
  xcode: z.string(),
  sdk: z.string(),
  hostTools: z.record(z.string(), z.string()),
});

const platformBuild = z.strictObject({
  archive: z.strictObject({
    file: fileName,
    size: z.int().positive(),
    sha256: digest,
  }),
  deploymentTarget: z.string().regex(/^\d+\.\d+(\.\d+)?$/),
  build: z.strictObject({
    key: digest,
    commit,
    ...environment.shape,
    flags: z.record(z.string(), z.string()),
  }),
  libraries: z.array(library),
  /** Paths in the archive of static libraries that the package reads at run time. */
  supportArchives: z.array(z.string()).optional(),
  dependencies: z.array(dependency),
});

const file = z.strictObject({ file: fileName, sha256: digest });

export const manifestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  ...packageVersion,
  recipe: z.strictObject({ data: digest, text: digest }),
  commit,
  source: z.strictObject({ url: z.url(), ...file.shape }),
  patches: z.array(file),
  /** Paths in the archives. */
  licenses: z.array(z.string()),
  platforms: z.partialRecord(z.enum(platforms), platformBuild),
});

export type Manifest = z.infer<typeof manifestSchema>;
export type PlatformBuild = z.infer<typeof platformBuild>;
export type BuildEnvironment = z.infer<typeof environment>;
export type LibraryInfo = z.infer<typeof library>;
export type Dependency = z.infer<typeof dependency>;
export type RuntimeLibrary = Extract<Dependency, { kind: "runtime" }>["libraries"][number];

export function parseManifest(text: string): Manifest {
  return manifestSchema.parse(JSON.parse(text));
}

export function formatManifest(manifest: Manifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** All files of the release that the manifest describes, with their digests. */
export function releaseFiles(manifest: Manifest): Map<string, string> {
  const files = [
    ...Object.values(manifest.platforms).map((build) => build.archive),
    manifest.source,
    ...manifest.patches,
  ];
  return new Map(files.map((entry) => [entry.file, entry.sha256]));
}
