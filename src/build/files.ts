import {
  chmod,
  copyFile,
  lutimes,
  mkdir,
  readlink,
  realpath,
  stat,
  symlink,
} from "node:fs/promises";
import { basename, dirname, join, posix } from "node:path";
import { compare, listFiles } from "../files.ts";
import type { Recipe } from "../recipe.ts";

// Everything here works the same on every platform.

const pkgConfigDirectory = "lib/pkgconfig";

type Shipped = Pick<Recipe, "name" | "licenses" | "libraries" | "headers" | "pkgConfig">;

export function licenseFiles(recipe: Shipped): string[] {
  return recipe.licenses.map((file) => `share/licenses/${recipe.name}/${basename(file)}`);
}

/** Copies what the recipe declares, and nothing else, into an empty root. */
export async function collectFiles(
  recipe: Shipped,
  source: string,
  prefix: string,
  root: string,
): Promise<void> {
  const installed = await listFiles(prefix);
  const isDeclared = (file: string) =>
    recipe.headers.some(
      (entry) => file === `include/${entry}` || file.startsWith(`include/${entry}/`),
    ) || recipe.pkgConfig.some((name) => file === `${pkgConfigDirectory}/${name}`);

  for (const file of installed.filter(isDeclared)) {
    await copy(join(prefix, file), join(root, file));
  }
  for (const { file, links } of recipe.libraries) {
    // Upstream may use this name for a link to a file with the full version.
    const library = await realpath(join(prefix, "lib", file));
    await copy(library, join(root, "lib", file), 0o755);
    for (const link of links) await symlink(file, join(root, "lib", link));
  }
  for (const [i, target] of licenseFiles(recipe).entries()) {
    await copy(join(source, recipe.licenses[i]!), join(root, target));
  }

  const shipped = new Set(await listFiles(root));
  const omitted = installed.filter((file) => !shipped.has(file));
  if (omitted.length > 0) console.log(`not shipped: ${omitted.join(" ")}`);
}

async function copy(from: string, to: string, mode = 0o644): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  const target = await readlink(from).catch(() => undefined);
  if (target !== undefined) {
    await symlink(target, to);
    return;
  }
  await copyFile(from, to);
  await chmod(to, mode);
}

/** Makes the .pc files find the prefix from their own place. */
export async function relocatePkgConfig(
  recipe: Shipped,
  root: string,
  builtPrefix: string,
): Promise<void> {
  for (const name of recipe.pkgConfig) {
    const file = join(root, pkgConfigDirectory, name);
    if (await isLink(file)) continue;
    const text = await Bun.file(file).text();
    const line = `prefix=${builtPrefix}\n`;
    if (!text.startsWith(line)) {
      throw new Error(`${name} does not begin with ${line.trim()}`);
    }
    // Any other absolute path stays, and the check of leaked paths finds it.
    await Bun.write(file, `prefix=\${pcfiledir}/../..\n${text.slice(line.length)}`);
  }
}

async function isLink(file: string): Promise<boolean> {
  return readlink(file).then(
    () => true,
    () => false,
  );
}

/** Checks the names and links of the files, and paths inside them. */
export async function checkFiles(
  recipe: Shipped,
  root: string,
  workDirectory: string,
): Promise<string[]> {
  const problems: string[] = [];
  const files = await listFiles(root);
  const found = new Set(files);

  const expected = [
    ...recipe.libraries.flatMap(({ file, links }) => [file, ...links].map((name) => `lib/${name}`)),
    ...recipe.pkgConfig.map((name) => `${pkgConfigDirectory}/${name}`),
    ...licenseFiles(recipe),
  ];
  const headers = recipe.headers.map((entry) => `include/${entry}`);
  for (const file of expected) {
    if (!found.has(file)) problems.push(`${file} is missing`);
  }
  for (const entry of headers) {
    if (!files.some((f) => f === entry || f.startsWith(`${entry}/`))) {
      problems.push(`${entry} is missing`);
    }
  }
  for (const file of files) {
    const isHeader = headers.some((entry) => file === entry || file.startsWith(`${entry}/`));
    if (!isHeader && !expected.includes(file)) {
      problems.push(`${file} is not declared`);
    }
  }

  const leaks = [
    workDirectory,
    "/opt/homebrew",
    "/usr/local/Cellar",
    "/usr/local/opt",
    "/opt/local/",
    "/nix/store",
  ];
  for (const file of files) {
    const path = join(root, file);
    const target = await readlink(path).catch(() => undefined);
    if (target !== undefined) {
      const destination = posix.join(posix.dirname(file), target);
      if (posix.isAbsolute(target) || destination.startsWith("../")) {
        problems.push(`${file} links to ${target}, outside of the package`);
      } else if (!(await stat(path).catch(() => undefined))) {
        problems.push(`${file} links to ${target}, which does not exist`);
      }
      continue;
    }
    const content = Buffer.from(await Bun.file(path).arrayBuffer());
    for (const leak of leaks) {
      if (content.includes(leak)) problems.push(`${file} contains ${leak}`);
    }
  }
  return problems.toSorted(compare);
}

/** Gives all files the same time, and returns their sorted names. */
export async function setTimes(root: string): Promise<string[]> {
  const time = new Date("2000-01-01T00:00:00Z");
  const files = await listFiles(root);
  for (const file of files) await lutimes(join(root, file), time, time);
  return files;
}
