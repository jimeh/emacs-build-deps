import { expect, test } from "bun:test";
import { join } from "node:path";
import { buildContext } from "../src/build/steps.ts";
import { temporaryDirectory, writeFiles } from "./helpers.ts";

/** Runs the steps for a Meson build with these tests, and returns its commands. */
async function runMeson(
  tests: readonly { timeout: number }[],
  timeoutMultiplier?: number,
): Promise<string[][]> {
  const work = await temporaryDirectory();
  await writeFiles(work, { "objects/meson-info/intro-tests.json": JSON.stringify(tests) });
  const commands: string[][] = [];
  const { meson } = buildContext({
    source: join(work, "source"),
    prefix: join(work, "prefix"),
    dependencies: {},
    jobs: 1,
    platform: "macos-arm64",
    run: async (argv) => void commands.push([...argv]),
    writeCrateLicenses: async () => {},
    writeNotices: async () => {},
  });
  await meson({ configure: [], ...(timeoutMultiplier ? { timeoutMultiplier } : {}) });
  return commands;
}

test("stops if a Meson build has no tests", async () => {
  const commands = await runMeson([{ timeout: 30 }]);
  expect(commands.map(([, command]) => command)).toEqual(["setup", "compile", "test", "install"]);
  await expect(runMeson([])).rejects.toThrow("the Meson build has no tests");
});

test.each([
  ["five times the limit", [30, 300], undefined, 5],
  ["less if a limit would be over half an hour", [30, 900], undefined, 2],
  ["never less than the limit of the package", [30, 3600], undefined, 1],
  ["the default if a test has no limit", [30, -1], undefined, 5],
  ["what the recipe asks for", [30, 900], 20, 20],
])("gives Meson tests %s", async (_, timeouts, timeoutMultiplier, expected) => {
  const commands = await runMeson(
    timeouts.map((timeout) => ({ timeout })),
    timeoutMultiplier,
  );
  const argv = commands.find(([, command]) => command === "test");
  expect(argv).toContain(`--timeout-multiplier=${expected}`);
});
