import type { Manifest } from "./manifest.ts";
import type { Platform } from "./recipe.ts";

/** Compares versions such as 1.10 and 1.9.2 number by number. */
export function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}

/**
 * Checks that these packages work together on a platform, and returns what is
 * wrong. docs/design.md describes the rules for others who check a set.
 */
export function checkSet(
  manifests: readonly Manifest[],
  platform: Platform,
  deploymentTarget: string,
): string[] {
  const problems: string[] = [];
  const set = new Map(manifests.map((manifest) => [manifest.name, manifest]));

  for (const manifest of manifests) {
    const build = manifest.platforms[platform];
    const report = (text: string) => problems.push(`${manifest.tag}: ${text}`);
    if (!build) {
      report(`has no archive for ${platform}`);
      continue;
    }
    if (compareVersions(build.deploymentTarget, deploymentTarget) > 0) {
      report(
        `has the deployment target ${build.deploymentTarget}, which is above ${deploymentTarget}`,
      );
    }

    for (const wanted of build.dependencies) {
      const found = set.get(wanted.name);
      const foundBuild = found?.platforms[platform];
      if (!found || !foundBuild) {
        report(`${wanted.name} is not in the set`);
        continue;
      }
      if (found.tag === wanted.tag && foundBuild.archive.sha256 !== wanted.archiveSha256) {
        report(`was built against another archive of ${wanted.tag}`);
      }
      if (compareVersions(foundBuild.deploymentTarget, build.deploymentTarget) > 0) {
        report(
          `has the deployment target ${build.deploymentTarget}, but ${found.tag} has ${foundBuild.deploymentTarget}`,
        );
      }

      if (wanted.kind === "build") {
        if (found.tag !== wanted.tag) {
          report(`contains ${wanted.tag}, but the set has ${found.tag}`);
        }
        continue;
      }

      const order =
        compareVersions(found.version, wanted.version) || found.revision - wanted.revision;
      if (order < 0) {
        report(`needs ${wanted.tag} or newer, but the set has ${found.tag}`);
      }
      for (const library of wanted.libraries) {
        const shipped = foundBuild.libraries.find(
          ({ installName }) => installName === library.installName,
        );
        if (!shipped) {
          report(`${found.tag} has no library ${library.installName}`);
          continue;
        }
        if (compareVersions(shipped.compatibilityVersion, library.compatibilityVersion) < 0) {
          report(
            `needs the compatibility version ${library.compatibilityVersion} of ${library.installName}, but ${found.tag} has ${shipped.compatibilityVersion}`,
          );
        }
        const exported = new Set(shipped.symbols);
        const missing = library.symbols.filter((name) => !exported.has(name));
        if (missing.length > 0) {
          report(`${library.installName} of ${found.tag} lacks ${missing.join(", ")}`);
        }
      }
    }
  }
  return problems;
}
