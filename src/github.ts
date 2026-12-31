import { z } from "zod";

const asset = z.object({
  id: z.number(),
  name: z.string(),
  size: z.number(),
  /** `sha256:` and the digest that GitHub calculated. */
  digest: z.string().nullable(),
  /** `uploaded`, or something else after an upload that was cut off. */
  state: z.string(),
  browser_download_url: z.string(),
});

const release = z.object({
  id: z.number(),
  tag_name: z.string(),
  /** The commit that a draft gives its tag. */
  target_commitish: z.string(),
  draft: z.boolean(),
  immutable: z.boolean(),
  assets: z.array(asset),
});

const ref = z.object({ object: z.object({ sha: z.string() }) });

export type Asset = z.infer<typeof asset>;
export type Release = z.infer<typeof release>;

/** What this repository needs from GitHub. */
export interface GitHub {
  /** The published release of a tag. It never finds a draft. */
  publishedRelease(tag: string): Promise<Release | undefined>;
  /** Also has drafts, if the token can write. */
  listReleases(): Promise<Release[]>;
  release(id: number): Promise<Release>;
  /** The commit of a branch or a tag, such as `heads/main`. */
  commitOf(ref: string): Promise<string | undefined>;
  download(asset: Asset): Promise<Uint8Array>;
  /** Creates a draft, or changes the one with this ID. */
  saveDraft(
    id: number | undefined,
    content: { tag: string; commit: string; body: string },
  ): Promise<Release>;
  upload(release: Release, name: string, file: string): Promise<void>;
  deleteAsset(asset: Asset): Promise<void>;
  publish(id: number): Promise<void>;
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * The status 5xx, or a connection that dropped. Trying again can help, but a
 * write that failed like this may still have taken effect.
 */
export class TemporaryError extends Error {}

/** Waits for some milliseconds. */
export type Wait = (milliseconds: number) => Promise<void>;

/** Repeats an action a few times, but only after a `TemporaryError`. */
export async function retry<T>(
  action: () => Promise<T>,
  wait: Wait,
  onRetry?: (error: TemporaryError) => void,
): Promise<T> {
  for (const seconds of [2, 8, 20]) {
    try {
      return await action();
    } catch (error) {
      if (!(error instanceof TemporaryError)) throw error;
      onRetry?.(error);
      await wait(seconds * 1000);
    }
  }
  return action();
}

function parse<T>(schema: z.ZodType<T>, body: Uint8Array): T {
  return schema.parse(JSON.parse(new TextDecoder().decode(body)));
}

/** Repeats reads after a `TemporaryError`. A write that fails is never repeated. */
export function connect(
  repository: string,
  token: string | undefined,
  fetch: Fetch = globalThis.fetch,
  wait: Wait = Bun.sleep,
): GitHub {
  const api = `https://api.github.com/repos/${repository}`;
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  /** Returns nothing only for the status 404. All other failures throw. */
  async function send(url: string, init: RequestInit): Promise<Uint8Array | undefined> {
    const request = `${init.method ?? "GET"} ${url}`;
    let response: Response;
    try {
      response = await fetch(url, init);
      if (response.status === 404) return undefined;
      // The connection can also drop here.
      if (response.ok) return await response.bytes();
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new TemporaryError(`${request}: ${reason}`, { cause });
    }
    const reason = await response.text().catch(() => "the connection dropped");
    const message = `${request}: status ${response.status}: ${reason}`;
    throw response.status >= 500 ? new TemporaryError(message) : new Error(message);
  }

  function find(url: string, init: RequestInit = { headers }): Promise<Uint8Array | undefined> {
    return retry(() => send(url, init), wait);
  }

  async function read(url: string, init?: RequestInit): Promise<Uint8Array> {
    const body = await find(url, init);
    if (!body) throw new Error(`GET ${url}: status 404`);
    return body;
  }

  async function write(method: string, url: string, content?: string | Blob): Promise<Uint8Array> {
    const body = await send(url, { method, headers, body: content ?? null });
    if (!body) throw new Error(`${method} ${url}: status 404`);
    return body;
  }

  return {
    async publishedRelease(tag) {
      const body = await find(`${api}/releases/tags/${tag}`);
      return body && parse(release, body);
    },
    async listReleases() {
      const releases: Release[] = [];
      for (let page = 1; ; page++) {
        const body = await read(`${api}/releases?per_page=100&page=${page}`);
        const items = parse(z.array(release), body);
        releases.push(...items);
        if (items.length < 100) return releases;
      }
    },
    async release(id) {
      return parse(release, await read(`${api}/releases/${id}`));
    },
    async commitOf(name) {
      const body = await find(`${api}/git/ref/${name}`);
      return body && parse(ref, body).object.sha;
    },
    download({ browser_download_url: url }) {
      // Public, so it needs no token.
      return read(url, {});
    },
    async saveDraft(id, { tag, commit, body }) {
      const content = JSON.stringify({
        tag_name: tag,
        target_commitish: commit,
        name: tag,
        body,
        draft: true,
      });
      const answer =
        id === undefined
          ? await write("POST", `${api}/releases`, content)
          : await write("PATCH", `${api}/releases/${id}`, content);
      return parse(release, answer);
    },
    async upload({ id }, name, file) {
      const url = `https://uploads.github.com/repos/${repository}/releases/${id}/assets?name=${encodeURIComponent(name)}`;
      await write("POST", url, Bun.file(file));
    },
    async deleteAsset({ id }) {
      await write("DELETE", `${api}/releases/assets/${id}`);
    },
    async publish(id) {
      const content = JSON.stringify({ draft: false, make_latest: "false" });
      await write("PATCH", `${api}/releases/${id}`, content);
    },
  };
}
