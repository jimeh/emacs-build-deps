import { expect, test } from "bun:test";
import { join } from "node:path";
import { connect } from "../src/github.ts";
import { temporaryDirectory } from "./helpers.ts";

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

/** Answers with these bodies in turn, and records the requests. */
function recording(...answers: unknown[]) {
  const requests: { method: string; url: string; body: unknown }[] = [];
  const github = connect("owner/repository", "token", async (url, init) => {
    const text = await new Response(init.body ?? null).text();
    const body = text.startsWith("{") ? JSON.parse(text) : text;
    requests.push({ method: init.method ?? "GET", url, body });
    return Response.json(answers.shift() ?? {});
  });
  return { github, requests };
}

const api = "https://api.github.com/repos/owner/repository";
const release = { id: 7, tag_name: "a-1.0-r1", draft: true, immutable: false, assets: [] };
const commit = "a".repeat(40);

test("creates a draft, or changes the one that is there", async () => {
  const { github, requests } = recording(release, release);
  const content = { tag: "a-1.0-r1", commit, body: "notes" };
  const body = {
    tag_name: "a-1.0-r1",
    target_commitish: commit,
    name: "a-1.0-r1",
    body: "notes",
    draft: true,
  };
  expect(await github.saveDraft(undefined, content)).toEqual(release);
  expect(await github.saveDraft(7, content)).toEqual(release);
  expect(requests).toEqual([
    { method: "POST", url: `${api}/releases`, body },
    { method: "PATCH", url: `${api}/releases/7`, body },
  ]);
});

test("uploads and deletes assets", async () => {
  const { github, requests } = recording();
  const file = join(await temporaryDirectory(), "file");
  await Bun.write(file, "content");
  await github.upload(release, "a+b.tar.xz", file);
  await github.deleteAsset({
    id: 9,
    name: "a+b.tar.xz",
    size: 7,
    digest: null,
    state: "uploaded",
    browser_download_url: "https://example.org/9",
  });
  expect(requests).toEqual([
    {
      method: "POST",
      url: "https://uploads.github.com/repos/owner/repository/releases/7/assets?name=a%2Bb.tar.xz",
      body: "content",
    },
    { method: "DELETE", url: `${api}/releases/assets/9`, body: "" },
  ]);
});

test("publishes a draft, but never as the latest release", async () => {
  const { github, requests } = recording();
  await github.publish(7);
  expect(requests).toEqual([
    {
      method: "PATCH",
      url: `${api}/releases/7`,
      body: { draft: false, make_latest: "false" },
    },
  ]);
});

test("lists the releases of all pages", async () => {
  const full = Array.from({ length: 100 }, (_, id) => ({ ...release, id }));
  const { github, requests } = recording(full, [{ ...release, id: 100 }]);
  expect((await github.listReleases()).map(({ id }) => id)).toEqual(
    Array.from({ length: 101 }, (_, id) => id),
  );
  expect(requests).toEqual([
    { method: "GET", url: `${api}/releases?per_page=100&page=1`, body: "" },
    { method: "GET", url: `${api}/releases?per_page=100&page=2`, body: "" },
  ]);
});
