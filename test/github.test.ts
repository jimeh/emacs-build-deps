import { expect, test } from "bun:test";
import { join } from "node:path";
import { connect, type GitHub, TemporaryError } from "../src/github.ts";
import { temporaryDirectory } from "./helpers.ts";

function answering(status: number, body: unknown = {}) {
  const answer = async () => Response.json(body, { status });
  return connect("owner/repository", "token", answer, async () => {});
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
  const { immutable: _, ...rest } = release;
  await expect(answering(200, rest).publishedRelease("a-1.0-r1")).rejects.toThrow("immutable");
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
const commit = "a".repeat(40);
const release = {
  id: 7,
  tag_name: "a-1.0-r1",
  target_commitish: commit,
  draft: true,
  immutable: false,
  assets: [],
};
const asset = {
  id: 9,
  name: "a+b.tar.xz",
  size: 7,
  digest: null,
  state: "uploaded",
  browser_download_url: "https://example.org/9",
};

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
  await github.deleteAsset(asset);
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

type Answer = () => Response;

const status = (code: number) => () => new Response("the reason", { status: code });
const dropped = () => {
  throw new Error("connection reset");
};
const brokenOff = () =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"id":'));
        controller.error(new Error("connection reset"));
      },
    }),
  );

/** Gives these answers in turn, and then repeats the last one. */
function failing(...answers: Answer[]) {
  const urls: string[] = [];
  const waits: number[] = [];
  const github = connect(
    "owner/repository",
    "token",
    async (url) => {
      urls.push(url);
      return (answers.length > 1 ? answers.shift()! : answers[0]!)();
    },
    async (milliseconds) => void waits.push(milliseconds),
  );
  return { github, urls, waits };
}

test.each<[string, Answer]>([
  ["the status 500", status(500)],
  ["a connection that dropped", dropped],
  ["a body that broke off", brokenOff],
])("repeats a read after %s", async (_, failure) => {
  const { github, waits } = failing(failure, () => Response.json(release));
  expect(await github.publishedRelease("a-1.0-r1")).toEqual(release);
  expect(waits).toEqual([2000]);
});

test("repeats a download, and only the page of a list that failed", async () => {
  const download = failing(status(502), () => new Response("content"));
  expect(new TextDecoder().decode(await download.github.download(asset))).toBe("content");

  const full = Array.from({ length: 100 }, () => release);
  const list = failing(
    () => Response.json(full),
    status(502),
    () => Response.json([release]),
  );
  expect(await list.github.listReleases()).toHaveLength(101);
  expect(list.urls.map((url) => url.at(-1))).toEqual(["1", "2", "2"]);
});

test("stops repeating a read that always fails", async () => {
  const { github, urls, waits } = failing(status(500));
  const error = await github.release(7).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(TemporaryError);
  expect(error).toHaveProperty("message", `GET ${api}/releases/7: status 500: the reason`);
  expect(urls).toHaveLength(4);
  expect(waits).toEqual([2000, 8000, 20_000]);
});

test.each([401, 403, 404, 422, 429])("asks only once after the status %d", async (code) => {
  const { github, urls } = failing(status(code));
  const error = await github.release(7).catch((e: unknown) => e);
  expect(error).toHaveProperty("message", expect.stringContaining(`status ${code}`));
  expect(error).not.toBeInstanceOf(TemporaryError);
  expect(urls).toHaveLength(1);
});

test("a permanent error stays permanent if its body breaks off", async () => {
  const { github, urls } = failing(() => new Response(brokenOff().body, { status: 422 }));
  const error = await github.release(7).catch((e: unknown) => e);
  expect(error).toHaveProperty("message", expect.stringContaining("status 422"));
  expect(error).not.toBeInstanceOf(TemporaryError);
  expect(urls).toHaveLength(1);
});

test.each<[string, (github: GitHub) => Promise<unknown>]>([
  ["saveDraft", (github) => github.saveDraft(7, { tag: "a-1.0-r1", commit, body: "" })],
  ["upload", (github) => github.upload(release, "file", import.meta.path)],
  ["deleteAsset", (github) => github.deleteAsset(asset)],
  ["publish", (github) => github.publish(7)],
])("sends %s only once", async (_, write) => {
  for (const failure of [status(500), dropped, brokenOff]) {
    const { github, urls } = failing(failure);
    expect(await write(github).catch((e: unknown) => e)).toBeInstanceOf(TemporaryError);
    expect(urls).toHaveLength(1);
  }
});
