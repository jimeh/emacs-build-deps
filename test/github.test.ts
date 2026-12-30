import { expect, test } from "bun:test";
import { connect } from "../src/github.ts";

function answering(status: number, body: unknown = {}) {
  return connect("owner/repository", "token", async () => Response.json(body, { status }));
}

test("only the status 404 means that there is no release", async () => {
  expect(await answering(404).publishedRelease("a-1.0-r1")).toBeUndefined();
  for (const status of [401, 403, 429, 500]) {
    await expect(answering(status).publishedRelease("a-1.0-r1")).rejects.toThrow(
      `status ${status}`,
    );
  }
  await expect(answering(404).listReleases()).rejects.toThrow("status 404");
});

test("an answer without the field immutable is an error", async () => {
  const release = { id: 1, tag_name: "a-1.0-r1", draft: false, assets: [] };
  await expect(answering(200, release).publishedRelease("a-1.0-r1")).rejects.toThrow("immutable");
});
