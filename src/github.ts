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

export function connect(
  repository: string,
  token: string | undefined,
  fetch: Fetch = globalThis.fetch,
): GitHub {
  const api = `https://api.github.com/repos/${repository}`;

  /** Returns nothing only for the status 404. All other failures throw. */
  async function find(url: string, init: RequestInit = {}): Promise<Response | undefined> {
    const response = await fetch(url, {
      ...init,
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (response.status === 404) return undefined;
    if (!response.ok) {
      throw new Error(
        `${init.method ?? "GET"} ${url}: status ${response.status}: ${await response.text()}`,
      );
    }
    return response;
  }

  async function request(url: string, init?: RequestInit): Promise<Response> {
    const response = await find(url, init);
    if (!response) {
      throw new Error(`${init?.method ?? "GET"} ${url}: status 404`);
    }
    return response;
  }

  return {
    async publishedRelease(tag) {
      const response = await find(`${api}/releases/tags/${tag}`);
      return response && release.parse(await response.json());
    },
    async listReleases() {
      const releases: Release[] = [];
      for (let page = 1; ; page++) {
        const response = await request(`${api}/releases?per_page=100&page=${page}`);
        const items = z.array(release).parse(await response.json());
        releases.push(...items);
        if (items.length < 100) return releases;
      }
    },
    async release(id) {
      const response = await request(`${api}/releases/${id}`);
      return release.parse(await response.json());
    },
    async commitOf(name) {
      const response = await find(`${api}/git/ref/${name}`);
      return response && ref.parse(await response.json()).object.sha;
    },
    async download({ browser_download_url: url }) {
      // Public, so it needs no token.
      const response = await fetch(url, {});
      if (!response.ok) throw new Error(`${url}: status ${response.status}`);
      return response.bytes();
    },
    async saveDraft(id, { tag, commit, body }) {
      const response = await request(`${api}/releases${id === undefined ? "" : `/${id}`}`, {
        method: id === undefined ? "POST" : "PATCH",
        body: JSON.stringify({
          tag_name: tag,
          target_commitish: commit,
          name: tag,
          body,
          draft: true,
        }),
      });
      return release.parse(await response.json());
    },
    async upload({ id }, name, file) {
      const url = `https://uploads.github.com/repos/${repository}/releases/${id}/assets?name=${encodeURIComponent(name)}`;
      await request(url, { method: "POST", body: Bun.file(file) });
    },
    async deleteAsset({ id }) {
      await request(`${api}/releases/assets/${id}`, { method: "DELETE" });
    },
    async publish(id) {
      await request(`${api}/releases/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ draft: false, make_latest: "false" }),
      });
    },
  };
}
