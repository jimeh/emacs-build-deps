import { expect, test } from "bun:test";
import { join } from "node:path";
import { buildContext } from "../src/build/steps.ts";
import { temporaryDirectory, writeFiles } from "./helpers.ts";

test("stops if a Meson build has no tests", async () => {
  const work = await temporaryDirectory();
  const build = async (tests: string) => {
    await writeFiles(work, { "objects/meson-info/intro-tests.json": tests });
    const commands: string[] = [];
    const { meson } = buildContext({
      source: join(work, "source"),
      prefix: join(work, "prefix"),
      dependencies: {},
      jobs: 1,
      platform: "macos-arm64",
      run: async (argv) => void commands.push(argv[1]!),
      writeCrateLicenses: async () => {},
      writeNotices: async () => {},
    });
    await meson({ configure: [] });
    return commands;
  };
  expect(await build('[{ "name": "test" }]')).toEqual(["setup", "compile", "test", "install"]);
  await expect(build("[]")).rejects.toThrow("the Meson build has no tests");
});
