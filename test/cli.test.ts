import { expect, test } from "bun:test";
import { join } from "node:path";
import { attempt } from "../src/build/run.ts";

test("publishing for real needs GitHub Actions", async () => {
  const cli = join(import.meta.dir, "../src/cli.ts");
  const { code, stderr } = await attempt([process.execPath, cli, "publish", "--write"], {
    // Without a token, and with a proxy that does not exist, nothing can be published.
    env: { HTTPS_PROXY: "http://127.0.0.1:1" },
  });
  expect(stderr).toContain("Start .github/workflows/release.yml");
  expect(code).toBe(1);
});
