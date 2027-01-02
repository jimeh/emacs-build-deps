import { open } from "node:fs/promises";

export interface RunOptions {
  cwd?: string;
  /** Replaces the whole environment. */
  env?: Readonly<Record<string, string>>;
}

/**
 * Runs a command, and throws if it fails. Its output goes to the end of the file `log`, or
 * to the terminal without one.
 */
export async function run(
  argv: readonly string[],
  { log, ...options }: RunOptions & { log?: string } = {},
): Promise<void> {
  const file = log === undefined ? undefined : await open(log, "a");
  try {
    const output = file?.fd ?? "inherit";
    const child = Bun.spawn([...argv], { ...options, stdio: ["ignore", output, output] });
    const code = await child.exited;
    if (code !== 0) {
      throw new Error(`exit status ${code}: ${argv.join(" ")}`);
    }
  } finally {
    await file?.close();
  }
}

/** Returns the output of a command, and throws if it fails. */
export async function capture(argv: readonly string[], options: RunOptions = {}): Promise<string> {
  const { code, stdout, stderr } = await attempt(argv, options);
  if (code !== 0) {
    throw new Error(`exit status ${code}: ${argv.join(" ")}\n${stderr}`);
  }
  return stdout.trim();
}

/** Runs a command that may fail. */
export async function attempt(
  argv: readonly string[],
  options: RunOptions = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  const child = Bun.spawn([...argv], {
    ...options,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    child.stdout.text(),
    child.stderr.text(),
  ]);
  return { code, stdout, stderr };
}
