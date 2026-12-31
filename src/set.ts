import type { Manifest } from "./manifest.ts";
import type { Platform } from "./recipe.ts";
import { compareVersions } from "./versions.ts";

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
  const set = Map.groupBy(manifests, ({ name }) => name);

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
      const [found, ...others] = set.get(wanted.name) ?? [];
      if (found && others.length > 0) {
        const tags = [found, ...others].map(({ tag }) => tag).join(" and ");
        report(`needs only one ${wanted.name}, but the set has ${tags}`);
        continue;
      }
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
