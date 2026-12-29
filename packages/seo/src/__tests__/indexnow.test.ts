import { describe, expect, it, vi } from "vitest";
import { defineSite, extractSitemapLocs, indexNowKeyFile, indexNowSubmitAllHandler, INDEXNOW_ENDPOINT, isIndexNowKey, SeoError, submitSitemapUrls, submitUrls } from "../index.js";
import { site, staging } from "./fixtures.js";
import { SITE_INPUT } from "./fixtures.js";

const KEY = "4f1c2b7e9d8a4c3b8e6f5a4d3c2b1a09";

type Call = { url: string; init: RequestInit; body: { host: string; key: string; keyLocation?: string; urlList: string[] } };

function fakeFetch(statuses: Array<number | Error> = []) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init!, body: JSON.parse(String(init!.body)) });
    const next = statuses[calls.length - 1] ?? 200;
    if (next instanceof Error) throw next;
    return new Response(null, { status: next });
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

describe("the key file", () => {
  it("is /{key}.txt holding the key", () => {
    expect(indexNowKeyFile(KEY)).toEqual({ path: `/${KEY}.txt`, body: KEY, contentType: "text/plain; charset=utf-8" });
  });

  it("refuses a key the protocol does not accept", () => {
    expect(isIndexNowKey("short")).toBe(false);
    expect(isIndexNowKey("has spaces in it")).toBe(false);
    expect(isIndexNowKey("a".repeat(129))).toBe(false);
    expect(() => indexNowKeyFile("../etc")).toThrow(SeoError);
  });
});

describe("submitUrls", () => {
  it("POSTs JSON to the shared endpoint: host, key and absolute URLs", async () => {
    const { fetch, calls } = fakeFetch();
    const result = await submitUrls(site, ["/templates/bridal", "https://acmehunts.example.com/pricing?utm_source=x"], { key: KEY, fetch });
    expect(result).toEqual({ ok: true, submitted: 2, batches: [{ count: 2, status: 200, ok: true }] });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(INDEXNOW_ENDPOINT);
    expect(calls[0]!.init.method).toBe("POST");
    expect((calls[0]!.init.headers as Record<string, string>)["Content-Type"]).toBe("application/json; charset=utf-8");
    expect(calls[0]!.body).toEqual({ host: "acmehunts.example.com", key: KEY, urlList: ["https://acmehunts.example.com/templates/bridal", "https://acmehunts.example.com/pricing"] });
  });

  it("batches at 10,000 URLs (the protocol's limit), de-duplicated", async () => {
    const { fetch, calls } = fakeFetch();
    const urls = Array.from({ length: 25_001 }, (_, i) => `/templates/${i}`);
    const result = await submitUrls(site, [...urls, "/templates/0", "/templates/1/"], { key: KEY, fetch });
    expect(calls.map((c) => c.body.urlList.length)).toEqual([10_000, 10_000, 5_001]);
    expect(result.submitted).toBe(25_001);
    expect(calls[2]!.body.urlList.at(-1)).toBe("https://acmehunts.example.com/templates/25000");
  });

  it("honours a smaller batch size and a key location", async () => {
    const { fetch, calls } = fakeFetch();
    await submitUrls(site, ["/templates/a", "/templates/b", "/templates/c"], { key: KEY, fetch, batchSize: 2, keyLocation: "/templates/indexnow.txt", endpoint: "https://www.bing.com/indexnow" });
    expect(calls.map((c) => [c.url, c.body.urlList.length, c.body.keyLocation])).toEqual([
      ["https://www.bing.com/indexnow", 2, "https://acmehunts.example.com/templates/indexnow.txt"],
      ["https://www.bing.com/indexnow", 1, "https://acmehunts.example.com/templates/indexnow.txt"],
    ]);
  });

  it("sends nothing off production", async () => {
    const { fetch, calls } = fakeFetch();
    expect(await submitUrls(staging, ["/a"], { key: KEY, fetch })).toEqual({ ok: true, submitted: 0, skipped: "not-indexable", batches: [] });
    expect(calls).toHaveLength(0);
  });

  it("sends nothing for an empty list", async () => {
    const { fetch, calls } = fakeFetch();
    expect((await submitUrls(site, [], { key: KEY, fetch })).skipped).toBe("no-urls");
    expect(calls).toHaveLength(0);
  });

  it("reports each batch's answer without throwing: 202 accepted, 403/422/429 refused, network errors", async () => {
    const { fetch } = fakeFetch([202, 403, 422, 429, new Error("ECONNRESET")]);
    const result = await submitUrls(site, ["/a", "/b", "/c", "/d", "/e1"], { key: KEY, fetch, batchSize: 1 });
    expect(result.ok).toBe(false);
    expect(result.submitted).toBe(1);
    expect(result.batches.map((b) => [b.status, b.ok, b.error?.split(":")[0]])).toEqual([
      [202, true, undefined],
      [403, false, "forbidden"],
      [422, false, "unprocessable"],
      [429, false, "too many requests"],
      [null, false, "request failed"],
    ]);
  });

  it("aborts a request that takes too long", async () => {
    const slow = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => init!.signal!.addEventListener("abort", () => reject(new Error("aborted")))),
    ) as unknown as typeof fetch;
    const result = await submitUrls(site, ["/a"], { key: KEY, fetch: slow, timeoutMs: 20 });
    expect(result.batches).toEqual([{ count: 1, status: null, ok: false, error: "timed out" }]);
  });

  it("throws for a bad key, a bad batch size, or a URL on another host", async () => {
    const { fetch, calls } = fakeFetch();
    await expect(submitUrls(site, ["/a"], { key: "nope", fetch })).rejects.toThrow(/key must be/);
    await expect(submitUrls(site, ["/a"], { key: KEY, fetch, batchSize: 10_001 })).rejects.toThrow(/batchSize/);
    await expect(submitUrls(site, ["https://evil.example.com/x"], { key: KEY, fetch })).rejects.toThrow(/not a page on https:\/\/acmehunts.example.com/);
    expect(calls).toHaveLength(0);
  });
});

describe("the path list decides what may be announced", () => {
  it("throws for a URL under a private path, before anything is sent", async () => {
    const { fetch, calls } = fakeFetch();
    await expect(submitUrls(site, ["/templates/a", "/admin/secret"], { key: KEY, fetch })).rejects.toThrow(
      /https:\/\/acmehunts.example.com\/admin\/secret is under a private path/,
    );
    await expect(submitUrls(site, ["/invite/abc123"], { key: KEY, fetch })).rejects.toThrow(/private path/);
    expect(calls).toHaveLength(0);
  });

  it("leaves a noindex URL out and says so", async () => {
    const { fetch, calls } = fakeFetch();
    const result = await submitUrls(site, ["/templates/a", "/sign-in", "/sign-up/verify"], { key: KEY, fetch });
    expect(calls[0]!.body.urlList).toEqual(["https://acmehunts.example.com/templates/a"]);
    expect(result).toEqual({
      ok: true,
      submitted: 1,
      excluded: ["https://acmehunts.example.com/sign-in", "https://acmehunts.example.com/sign-up/verify"],
      batches: [{ count: 1, status: 200, ok: true }],
    });
    expect(await submitUrls(site, ["/sign-in"], { key: KEY, fetch })).toEqual({
      ok: true,
      submitted: 0,
      skipped: "no-urls",
      excluded: ["https://acmehunts.example.com/sign-in"],
      batches: [],
    });
  });
});

describe("keyLocation", () => {
  it("must be on the site's own origin", async () => {
    const { fetch, calls } = fakeFetch();
    await expect(submitUrls(site, ["/templates/a"], { key: KEY, fetch, keyLocation: "https://cdn.example.com/key.txt" })).rejects.toThrow(
      /keyLocation https:\/\/cdn.example.com\/key.txt is not on https:\/\/acmehunts.example.com/,
    );
    expect(calls).toHaveLength(0);
  });

  it("bounds the URLs to its own folder, as the protocol does (no 422 from the engine)", async () => {
    const { fetch, calls } = fakeFetch();
    await expect(submitUrls(site, ["/templates/a", "/pricing"], { key: KEY, fetch, keyLocation: "/templates/key.txt" })).rejects.toThrow(
      /https:\/\/acmehunts.example.com\/pricing is outside https:\/\/acmehunts.example.com\/templates\//,
    );
    expect(calls).toHaveLength(0);
    await submitUrls(site, ["/pricing"], { key: KEY, fetch, keyLocation: `/${KEY}.txt` });
    expect(calls).toHaveLength(1);
  });
});

describe("extractSitemapLocs", () => {
  it("reads every <loc>, decodes entities, drops duplicates, keeps document order", () => {
    const xml = `<urlset><url><loc>https://x.com/a?x=1&amp;y=2</loc></url><url><loc>https://x.com/b</loc></url><url><loc>https://x.com/b</loc></url></urlset>`;
    expect(extractSitemapLocs(xml)).toEqual(["https://x.com/a?x=1&y=2", "https://x.com/b"]);
  });

  it("is empty for a sitemap with no <loc>", () => {
    expect(extractSitemapLocs("<urlset></urlset>")).toEqual([]);
  });
});

/** Dispatches by exact URL, so one fake can stand in for the sitemap, the key file and the IndexNow endpoint. */
function routedFetch(routes: Record<string, () => Response>) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    calls.push({ url: href, init });
    const respond = routes[href];
    if (!respond) throw new Error(`unexpected fetch: ${href}`);
    return respond();
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

/** The sitemap tests' own site: the shared fixture, moved to example.com. */
const exampleSite = defineSite({ ...SITE_INPUT, url: "https://example.com" });
const exampleStaging = defineSite({ ...SITE_INPUT, url: "https://staging.example.com", indexable: false });

const SITEMAP_ONE = `<urlset><url><loc>https://acmehunts.example.com/templates/a</loc></url></urlset>`;
const SITEMAP_TWO = `<urlset><url><loc>https://acmehunts.example.com/templates/a</loc></url><url><loc>https://acmehunts.example.com/pricing</loc></url></urlset>`;
const KEY_URL = `https://acmehunts.example.com/${KEY}.txt`;

describe("submitSitemapUrls", () => {
  it("dry run: fetches only the sitemap, checks neither the key file nor sends anything", async () => {
    const { fetch, calls } = routedFetch({ "https://acmehunts.example.com/sitemap.xml": () => new Response(SITEMAP_ONE, { status: 200 }) });
    const result = await submitSitemapUrls(exampleSite, { key: KEY, fetch, dryRun: true });
    expect(result).toEqual({ ok: true, submitted: 0, sitemapUrlCount: 1, dryRun: true, batches: [] });
    expect(calls).toHaveLength(1);
  });

  it("checks the key file is live before sending, then submits everything the sitemap lists", async () => {
    const { fetch, calls } = routedFetch({
      "https://acmehunts.example.com/sitemap.xml": () => new Response(SITEMAP_TWO, { status: 200 }),
      [KEY_URL]: () => new Response(KEY, { status: 200 }),
      [INDEXNOW_ENDPOINT]: () => new Response(null, { status: 200 }),
    });
    const result = await submitSitemapUrls(exampleSite, { key: KEY, fetch });
    expect(result.ok).toBe(true);
    expect(result.submitted).toBe(2);
    expect(result.sitemapUrlCount).toBe(2);
    expect(result.dryRun).toBe(false);
    expect(calls.map((c) => c.url)).toEqual(["https://acmehunts.example.com/sitemap.xml", KEY_URL, INDEXNOW_ENDPOINT]);
    const body = JSON.parse(String(calls[2]!.init!.body)) as { urlList: string[] };
    expect([...body.urlList].sort()).toEqual(["https://acmehunts.example.com/pricing", "https://acmehunts.example.com/templates/a"]);
  });

  it("refuses to send when the key file isn't live yet, never reaching the IndexNow endpoint", async () => {
    const { fetch, calls } = routedFetch({
      "https://acmehunts.example.com/sitemap.xml": () => new Response(SITEMAP_ONE, { status: 200 }),
      [KEY_URL]: () => new Response(null, { status: 404 }),
    });
    await expect(submitSitemapUrls(exampleSite, { key: KEY, fetch })).rejects.toThrow(/is not live yet.*deploy the key file/s);
    expect(calls).toHaveLength(2);
  });

  it("refuses to send when the key file answers but holds the wrong text", async () => {
    const { fetch } = routedFetch({
      "https://acmehunts.example.com/sitemap.xml": () => new Response(SITEMAP_ONE, { status: 200 }),
      [KEY_URL]: () => new Response("not the key", { status: 200 }),
    });
    await expect(submitSitemapUrls(exampleSite, { key: KEY, fetch })).rejects.toThrow(/is not live yet/);
  });

  it("sends nothing off production, without fetching the sitemap at all", async () => {
    const { fetch, calls } = routedFetch({});
    expect(await submitSitemapUrls(exampleStaging, { key: KEY, fetch })).toEqual({ ok: true, submitted: 0, skipped: "not-indexable", sitemapUrlCount: 0, dryRun: false, batches: [] });
    expect(calls).toHaveLength(0);
  });

  it("throws for a sitemap with no URLs", async () => {
    const { fetch } = routedFetch({ "https://acmehunts.example.com/sitemap.xml": () => new Response("<urlset></urlset>", { status: 200 }) });
    await expect(submitSitemapUrls(exampleSite, { key: KEY, fetch })).rejects.toThrow(/lists no URLs/);
  });

  it("throws when the sitemap request itself fails", async () => {
    const { fetch } = routedFetch({ "https://acmehunts.example.com/sitemap.xml": () => new Response(null, { status: 500 }) });
    await expect(submitSitemapUrls(exampleSite, { key: KEY, fetch })).rejects.toThrow(/answered 500/);
  });

  it("is host-locked: refuses a sitemapUrl on another host before fetching anything", async () => {
    const { fetch, calls } = routedFetch({});
    await expect(submitSitemapUrls(exampleSite, { key: KEY, fetch, sitemapUrl: "https://evil.example.com/sitemap.xml" })).rejects.toThrow(/is not on https:\/\/acmehunts.example.com/);
    expect(calls).toHaveLength(0);
  });
});

describe("indexNowSubmitAllHandler", () => {
  it("never throws: a dry run comes back ok with a count, not a result object to parse", async () => {
    const { fetch } = routedFetch({ "https://acmehunts.example.com/sitemap.xml": () => new Response(SITEMAP_ONE, { status: 200 }) });
    expect(await indexNowSubmitAllHandler(exampleSite, { key: KEY, fetch, dryRun: true })).toEqual({
      ok: true,
      message: "1 URL(s) in the sitemap. Dry run: nothing sent.",
      submitted: 0,
      dryRun: true,
    });
  });

  it("a real send comes back ok with how many were sent", async () => {
    const { fetch } = routedFetch({
      "https://acmehunts.example.com/sitemap.xml": () => new Response(SITEMAP_ONE, { status: 200 }),
      [KEY_URL]: () => new Response(KEY, { status: 200 }),
      [INDEXNOW_ENDPOINT]: () => new Response(null, { status: 200 }),
    });
    expect(await indexNowSubmitAllHandler(exampleSite, { key: KEY, fetch })).toEqual({ ok: true, message: "Sent 1 URL(s) to IndexNow.", submitted: 1, dryRun: false });
  });

  it("catches a thrown SeoError (the key file not live yet) and turns it into a readable, non-throwing result", async () => {
    const { fetch } = routedFetch({
      "https://acmehunts.example.com/sitemap.xml": () => new Response(SITEMAP_ONE, { status: 200 }),
      [KEY_URL]: () => new Response(null, { status: 404 }),
    });
    const result = await indexNowSubmitAllHandler(exampleSite, { key: KEY, fetch });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/is not live yet/);
    expect(result.submitted).toBe(0);
  });

  it("reports when IndexNow itself refuses the submission", async () => {
    const { fetch } = routedFetch({
      "https://acmehunts.example.com/sitemap.xml": () => new Response(SITEMAP_ONE, { status: 200 }),
      [KEY_URL]: () => new Response(KEY, { status: 200 }),
      [INDEXNOW_ENDPOINT]: () => new Response(null, { status: 403 }),
    });
    const result = await indexNowSubmitAllHandler(exampleSite, { key: KEY, fetch });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("forbidden");
    expect(result.submitted).toBe(0);
  });

  it("reports plainly when this deployment is not indexable", async () => {
    const { fetch } = routedFetch({});
    expect(await indexNowSubmitAllHandler(exampleStaging, { key: KEY, fetch })).toEqual({ ok: true, message: "This deployment is not indexable; nothing was sent.", submitted: 0, dryRun: false });
  });
});
