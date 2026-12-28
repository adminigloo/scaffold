/**
 * url-inspection.ts: the URL Inspection request shape via a mocked `fetch`,
 * the upsert into `gscUrlStatus`, the `URL_INSPECTION_CAP`, and that one
 * URL's failure is collected instead of stopping the rest. Never touches
 * Google or any network.
 */
import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "./__tests__/pglite.js";
import { inspectUrl, inspectUrls, URL_INSPECTION_CAP } from "./url-inspection.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const config = { configured: true as const, email: "svc@project.iam.gserviceaccount.com", privateKey, property: "sc-domain:example.com" };

function mockGoogle(verdictByUrl: Record<string, { verdict: string; coverageState?: string; lastCrawlTime?: string; googleCanonical?: string } | "error">) {
  const inspectCalls: Array<{ url: string; body: unknown }> = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "test-token" }), { status: 200 });
    if (url.includes("urlInspection/index:inspect")) {
      const body = init?.body ? JSON.parse(init.body as string) : undefined;
      inspectCalls.push({ url, body });
      const inspectionUrl = body.inspectionUrl as string;
      const answer = verdictByUrl[inspectionUrl];
      if (!answer || answer === "error") return new Response("server error", { status: 500 });
      return new Response(JSON.stringify({ inspectionResult: { indexStatusResult: answer } }), { status: 200 });
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, inspectCalls };
}

describe("inspectUrl", () => {
  it("POSTs inspectionUrl and siteUrl, and maps the indexStatusResult", async () => {
    const { inspectCalls } = mockGoogle({
      "https://example.com/": { verdict: "PASS", coverageState: "Submitted and indexed", lastCrawlTime: "2026-12-01T00:00:00Z", googleCanonical: "https://example.com/" },
    });
    const row = await inspectUrl(config, "test-token", "https://example.com/");

    expect(inspectCalls[0]!.body).toEqual({ inspectionUrl: "https://example.com/", siteUrl: "sc-domain:example.com" });
    expect(row).toEqual({
      url: "https://example.com/",
      verdict: "PASS",
      coverageState: "Submitted and indexed",
      lastCrawlTime: "2026-12-01T00:00:00Z",
      googleCanonical: "https://example.com/",
    });
  });

  it("throws with the status and a snippet of the body on a non-ok response", async () => {
    mockGoogle({});
    await expect(inspectUrl(config, "test-token", "https://example.com/missing")).rejects.toThrow(/500/);
  });
});

describe("inspectUrls — not configured", () => {
  it("short-circuits with the missing env var names and touches nothing", async () => {
    const t = await createTestDb();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const summary = await inspectUrls({
      db: t.db,
      tables: { gscUrlStatus: t.tables.gscUrlStatus },
      config: { configured: false, missing: ["GSC_SERVICE_ACCOUNT_EMAIL", "GSC_PRIVATE_KEY", "GSC_PROPERTY"] },
      urls: ["https://example.com/"],
    });
    expect(summary).toEqual({ configured: false, missing: ["GSC_SERVICE_ACCOUNT_EMAIL", "GSC_PRIVATE_KEY", "GSC_PROPERTY"] });
    expect(fetchSpy).not.toHaveBeenCalled();
    await t.close();
  });
});

describe("inspectUrls — configured", () => {
  let t: TestDb;
  beforeEach(async () => {
    t = await createTestDb();
  });

  it("upserts each URL's result into gscUrlStatus and counts PASS as on Google", async () => {
    mockGoogle({
      "https://example.com/": { verdict: "PASS" },
      "https://example.com/contact": { verdict: "NEUTRAL" },
    });
    const summary = await inspectUrls({ db: t.db, tables: { gscUrlStatus: t.tables.gscUrlStatus }, config, urls: ["https://example.com/", "https://example.com/contact"] });

    expect(summary).toMatchObject({ configured: true, checked: 2, onGoogle: 1, errors: [] });
    const rows = await t.db.select().from(t.tables.gscUrlStatus);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.url === "https://example.com/")).toMatchObject({ verdict: "PASS" });
  });

  it("re-checking the same URL updates its one row instead of adding another", async () => {
    mockGoogle({ "https://example.com/": { verdict: "NEUTRAL" } });
    await inspectUrls({ db: t.db, tables: { gscUrlStatus: t.tables.gscUrlStatus }, config, urls: ["https://example.com/"] });
    expect(await t.db.select().from(t.tables.gscUrlStatus)).toHaveLength(1);

    mockGoogle({ "https://example.com/": { verdict: "PASS" } });
    await inspectUrls({ db: t.db, tables: { gscUrlStatus: t.tables.gscUrlStatus }, config, urls: ["https://example.com/"] });

    const rows = await t.db.select().from(t.tables.gscUrlStatus);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ verdict: "PASS" });
  });

  it("collects one URL's failure in errors instead of stopping the rest", async () => {
    mockGoogle({
      "https://example.com/ok": { verdict: "PASS" },
      // "https://example.com/broken" is left unanswered -> 500
    });
    const summary = await inspectUrls({ db: t.db, tables: { gscUrlStatus: t.tables.gscUrlStatus }, config, urls: ["https://example.com/ok", "https://example.com/broken"] });

    expect(summary).toMatchObject({ configured: true, checked: 2, onGoogle: 1 });
    if (summary.configured) expect(summary.errors).toHaveLength(1);
    expect(await t.db.select().from(t.tables.gscUrlStatus)).toHaveLength(1);
  });

  it("caps the number of URLs inspected at URL_INSPECTION_CAP", async () => {
    const urls = Array.from({ length: URL_INSPECTION_CAP + 10 }, (_, i) => `https://example.com/page-${i}`);
    const verdicts: Record<string, { verdict: string }> = {};
    for (const url of urls) verdicts[url] = { verdict: "PASS" };
    mockGoogle(verdicts);

    const summary = await inspectUrls({ db: t.db, tables: { gscUrlStatus: t.tables.gscUrlStatus }, config, urls });
    expect(summary).toMatchObject({ configured: true, checked: URL_INSPECTION_CAP });
  });
});
