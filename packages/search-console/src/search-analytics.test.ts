/**
 * search-analytics.ts: the pure row mapping, the Search Analytics request
 * shape via a mocked `fetch`, and the idempotent day-replace in
 * `pullSearchAnalytics` — against a real (PGlite) Postgres. Never touches
 * Google or any network.
 */
import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "./__tests__/pglite.js";
import { mapSearchAnalyticsRows, pullSearchAnalytics, resolveTargetDate } from "./search-analytics.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("mapSearchAnalyticsRows", () => {
  const date = "2026-12-02";

  it("maps a well-formed row (keys order: page, then query)", () => {
    const rows = mapSearchAnalyticsRows(
      [{ keys: ["https://example.com/services/shower-doors", "frameless shower doors"], clicks: 12, impressions: 340, ctr: 0.0353, position: 4.2 }],
      date,
    );
    expect(rows).toEqual([
      {
        date,
        page: "https://example.com/services/shower-doors",
        query: "frameless shower doors",
        clicks: 12,
        impressions: 340,
        ctr: 0.0353,
        position: 4.2,
      },
    ]);
  });

  it("defaults absent metrics to zero", () => {
    const rows = mapSearchAnalyticsRows([{ keys: ["https://example.com/", "example"] }], date);
    expect(rows[0]).toMatchObject({ clicks: 0, impressions: 0, ctr: 0, position: 0 });
  });

  it("rounds fractional click/impression counts to integers", () => {
    const rows = mapSearchAnalyticsRows([{ keys: ["https://example.com/", "example"], clicks: 3.0, impressions: 99.6 }], date);
    expect(rows[0]!.clicks).toBe(3);
    expect(rows[0]!.impressions).toBe(100);
  });

  it("drops rows with missing keys instead of poisoning the day", () => {
    const rows = mapSearchAnalyticsRows(
      [
        { keys: ["https://example.com/only-page"], clicks: 1 },
        { keys: [], clicks: 2 },
        { clicks: 3 },
        { keys: ["https://example.com/ok", "ok query"], clicks: 4 },
      ],
      date,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.query).toBe("ok query");
  });

  it("drops rows with non-finite metrics", () => {
    const rows = mapSearchAnalyticsRows(
      [
        { keys: ["https://example.com/", "bad"], clicks: Number.NaN },
        { keys: ["https://example.com/", "also-bad"], position: Number.POSITIVE_INFINITY },
      ],
      date,
    );
    expect(rows).toEqual([]);
  });

  it("returns an empty array for an empty response", () => {
    expect(mapSearchAnalyticsRows([], date)).toEqual([]);
  });
});

describe("resolveTargetDate", () => {
  it("passes an explicit date through unchanged", () => {
    expect(resolveTargetDate("2026-11-01")).toBe("2026-11-01");
  });

  it("defaults to yesterday (UTC) when no date is given", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T05:00:00Z"));
    expect(resolveTargetDate(null)).toBe("2026-12-02");
  });
});

describe("pullSearchAnalytics — not configured", () => {
  it("short-circuits with the missing env var names and touches nothing", async () => {
    const t = await createTestDb();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const summary = await pullSearchAnalytics({ db: t.db, tables: { gscDaily: t.tables.gscDaily }, config: { configured: false, missing: ["GSC_SERVICE_ACCOUNT_EMAIL", "GSC_PRIVATE_KEY", "GSC_PROPERTY"] } });
    expect(summary).toEqual({ configured: false, missing: ["GSC_SERVICE_ACCOUNT_EMAIL", "GSC_PRIVATE_KEY", "GSC_PROPERTY"] });
    expect(fetchSpy).not.toHaveBeenCalled();
    await t.close();
  });
});

describe("pullSearchAnalytics — configured, with a mocked Google", () => {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const config = { configured: true as const, email: "svc@project.iam.gserviceaccount.com", privateKey, property: "sc-domain:example.com" };

  let t: TestDb;
  beforeEach(async () => {
    t = await createTestDb();
  });

  function mockGoogle(rows: Array<{ keys: string[]; clicks: number; impressions: number; ctr: number; position: number }>) {
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? (typeof init.body === "string" ? JSON.parse(init.body) : init.body) : undefined;
      calls.push({ url, body });
      if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "test-token" }), { status: 200 });
      if (url.includes("searchAnalytics/query")) return new Response(JSON.stringify({ rows }), { status: 200 });
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    return { fetchMock, calls };
  }

  it("requests the Search Analytics API with dimensions [page, query] and dataState 'all'", async () => {
    const { calls } = mockGoogle([{ keys: ["https://example.com/", "example"], clicks: 5, impressions: 50, ctr: 0.1, position: 3 }]);
    await pullSearchAnalytics({ db: t.db, tables: { gscDaily: t.tables.gscDaily }, config, date: "2026-12-02" });

    const analyticsCall = calls.find((c) => c.url.includes("searchAnalytics/query"));
    expect(analyticsCall?.url).toContain(encodeURIComponent("sc-domain:example.com"));
    expect(analyticsCall?.body).toMatchObject({ startDate: "2026-12-02", endDate: "2026-12-02", dimensions: ["page", "query"], dataState: "all", type: "web" });
    const rows = await t.db.select().from(t.tables.gscDaily);
    expect(rows).toHaveLength(1);
  });

  it("replaces the day idempotently: pulling the same day twice never duplicates rows", async () => {
    mockGoogle([{ keys: ["https://example.com/", "example"], clicks: 5, impressions: 50, ctr: 0.1, position: 3 }]);
    await pullSearchAnalytics({ db: t.db, tables: { gscDaily: t.tables.gscDaily }, config, date: "2026-12-02" });
    expect(await t.db.select().from(t.tables.gscDaily)).toHaveLength(1);

    // Re-pull the same day with a changed number (a later, more-final pull).
    mockGoogle([{ keys: ["https://example.com/", "example"], clicks: 9, impressions: 80, ctr: 0.11, position: 2.5 }]);
    const summary = await pullSearchAnalytics({ db: t.db, tables: { gscDaily: t.tables.gscDaily }, config, date: "2026-12-02" });

    const rows = await t.db.select().from(t.tables.gscDaily);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ clicks: 9, impressions: 80 });
    expect(summary).toMatchObject({ configured: true, date: "2026-12-02", rowsInserted: 1, clicks: 9, impressions: 80 });
  });

  it("leaves another day's rows alone when replacing one day", async () => {
    await t.db.insert(t.tables.gscDaily).values({ date: "2026-11-01", page: "https://example.com/", query: "old query", clicks: 1, impressions: 1, ctr: 1, position: 1 });
    mockGoogle([{ keys: ["https://example.com/", "example"], clicks: 5, impressions: 50, ctr: 0.1, position: 3 }]);
    await pullSearchAnalytics({ db: t.db, tables: { gscDaily: t.tables.gscDaily }, config, date: "2026-12-02" });

    const rows = await t.db.select().from(t.tables.gscDaily);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.date === "2026-11-01")).toBeDefined();
  });
});
