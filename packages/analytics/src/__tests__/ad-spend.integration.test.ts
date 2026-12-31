import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { recordManualAdSpend, runMetaAdSpendImport } from "../ad-spend.js";
import { createTestDb, tenant } from "./pglite.js";

/**
 * `runMetaAdSpendImport` and `recordManualAdSpend` against a REAL Postgres
 * (PGlite): the upsert-then-remove-stale run, chunking, paging, the page cap,
 * a tenant's rows never touching another's, and the manual-entry upsert's
 * "enter the day again to fix a typo" replace semantics. No network call —
 * `fetchFn` is a stub, exactly as `sendServerConversion`'s own tests stub it.
 */

const NOW = new Date("2026-12-29T18:00:00Z");
const TOKEN = "EAAB-secret-token";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function insightsRow(overrides: Record<string, unknown> = {}) {
  return {
    account_id: "123",
    campaign_id: "c1",
    campaign_name: "Winter Sale",
    adset_id: "s1",
    adset_name: "Utah 25-54",
    ad_id: "a1",
    ad_name: "Carousel A",
    spend: "12.34",
    impressions: "1500",
    clicks: "42",
    date_start: "2026-12-28",
    date_stop: "2026-12-28",
    ...overrides,
  };
}

describe("runMetaAdSpendImport", () => {
  it("does nothing and says so when not configured, and touches the database not at all", async () => {
    const { db, close } = await createTestDb();
    try {
      const t = tenant();
      const summary = await runMetaAdSpendImport(db, t, { now: NOW });
      expect(summary).toMatchObject({ status: "skipped", reason: "not_configured", missing: ["META_AD_ACCOUNT_ID", "META_MARKETING_ACCESS_TOKEN"] });
      expect(summary.status === "skipped" && summary.message).toMatch(/META_AD_ACCOUNT_ID/);
      const rows = await db.select().from((await import("../schema.js")).analyticsAdSpendDaily);
      expect(rows).toEqual([]);
    } finally {
      await close();
    }
  });

  it("follows paging, upserts every row scoped to the tenant, and clears a day Meta no longer reports", async () => {
    const { db, close } = await createTestDb();
    try {
      const t = tenant();
      const nextUrl = `https://graph.facebook.com/v21.0/act_123/insights?access_token=${TOKEN}&after=CURSOR`;
      let calls = 0;
      const fetchFn = (async (url: RequestInfo | URL) => {
        calls += 1;
        const href = String(url);
        if (href === nextUrl) return jsonResponse({ data: [insightsRow({ ad_id: "a2", ad_name: "Video B", spend: "2.50", date_start: "2026-12-27" })], paging: { cursors: { before: "X" } } });
        return jsonResponse({ data: [insightsRow({ ad_id: "a1", spend: "10.00" })], paging: { cursors: { after: "CURSOR" }, next: nextUrl } });
      }) as typeof fetch;

      // A stale row for this tenant, in the window, that the import below never mentions again —
      // one second earlier, so its updated_at is strictly before the real run's syncedAt.
      await runMetaAdSpendImport(db, t, {
        adAccountId: "act_123",
        accessToken: TOKEN,
        now: new Date(NOW.getTime() - 1000),
        fetchFn: (async () => jsonResponse({ data: [insightsRow({ ad_id: "old-ad", date_start: "2026-12-24", spend: "1.00" })] })) as typeof fetch,
      });

      const summary = await runMetaAdSpendImport(db, t, { adAccountId: "act_123", accessToken: TOKEN, now: NOW, fetchFn });

      expect(calls).toBe(2);
      expect(summary).toMatchObject({ status: "ok", since: "2026-12-23", until: "2026-12-29", pages: 2, rowsFetched: 2, rowsUpserted: 2, staleRowsRemoved: 1, truncated: false, spendCents: 1250 });

      const { analyticsAdSpendDaily: sp } = await import("../schema.js");
      const rows = await db.select().from(sp).where(eq(sp.tenantId, t));
      expect(rows.map((r) => [r.entityId, r.date, r.spendCents, r.tenantId, r.source]).sort()).toEqual([
        ["a1", "2026-12-28", 1000, t, "api"],
        ["a2", "2026-12-27", 250, t, "api"],
      ]);
    } finally {
      await close();
    }
  });

  it("never mixes one tenant's spend into another's stale-removal", async () => {
    const { db, close } = await createTestDb();
    try {
      const [a, b] = [tenant(), tenant()];
      const once = (ad: string) => (async () => jsonResponse({ data: [insightsRow({ ad_id: ad, spend: "5.00" })] })) as typeof fetch;
      await runMetaAdSpendImport(db, a, { adAccountId: "act_1", accessToken: TOKEN, now: NOW, fetchFn: once("ad-a") });
      await runMetaAdSpendImport(db, b, { adAccountId: "act_1", accessToken: TOKEN, now: NOW, fetchFn: once("ad-b") });
      // Re-running A's import with NO rows must remove only A's stale row.
      await runMetaAdSpendImport(db, a, { adAccountId: "act_1", accessToken: TOKEN, now: new Date(NOW.getTime() + 1000), fetchFn: (async () => jsonResponse({ data: [] })) as typeof fetch });

      const { analyticsAdSpendDaily: sp } = await import("../schema.js");
      expect((await db.select().from(sp).where(eq(sp.tenantId, a))).length).toBe(0);
      expect((await db.select().from(sp).where(eq(sp.tenantId, b))).length).toBe(1);
    } finally {
      await close();
    }
  });

  it("keeps existing rows when the page cap stops paging early (no stale-removal on a truncated read)", async () => {
    const { db, close } = await createTestDb();
    try {
      const t = tenant();
      const fetchFn = (async () => jsonResponse({ data: [insightsRow()], paging: { next: "https://graph.facebook.com/next" } })) as typeof fetch;
      const summary = await runMetaAdSpendImport(db, t, { adAccountId: "act_1", accessToken: TOKEN, now: NOW, maxPages: 1, fetchFn });
      expect(summary).toMatchObject({ status: "ok", truncated: true, staleRowsRemoved: 0 });
    } finally {
      await close();
    }
  });

  it("fails with Meta's message and never the access token", async () => {
    const { db, close } = await createTestDb();
    try {
      const t = tenant();
      const fetchFn = (async () => jsonResponse({ error: { message: `Invalid OAuth access token - Cannot parse access token ${TOKEN}`, type: "OAuthException", code: 190 } }, 400)) as typeof fetch;
      const error = await runMetaAdSpendImport(db, t, { adAccountId: "act_1", accessToken: TOKEN, now: NOW, fetchFn }).catch((e: Error) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/Meta insights request failed \(400\)/);
      expect((error as Error).message).toMatch(/code 190/);
      expect((error as Error).message).not.toContain(TOKEN);
    } finally {
      await close();
    }
  });

  it("redacts the token from a network failure too", async () => {
    const { db, close } = await createTestDb();
    try {
      const t = tenant();
      const fetchFn = (async () => {
        throw new Error(`connect ECONNRESET ${TOKEN}`);
      }) as typeof fetch;
      const error = await runMetaAdSpendImport(db, t, { adAccountId: "act_1", accessToken: TOKEN, now: NOW, fetchFn }).catch((e: Error) => e);
      expect((error as Error).message).not.toContain(TOKEN);
      expect((error as Error).message).toMatch(/didn't complete/);
    } finally {
      await close();
    }
  });
});

describe("recordManualAdSpend", () => {
  it("records one day's hand-entered total, and a second call for the same day REPLACES it", async () => {
    const { db, close } = await createTestDb();
    try {
      const t = tenant();
      const first = await recordManualAdSpend(db, { tenantId: t, platform: "tiktok", date: "2026-12-01", spendCents: 1500 });
      expect(first).toEqual({ ok: true });
      const second = await recordManualAdSpend(db, { tenantId: t, platform: "tiktok", date: "2026-12-01", spendCents: 2000, currency: "USD" }, { now: new Date(NOW.getTime() + 1000) });
      expect(second).toEqual({ ok: true });

      const { analyticsAdSpendDaily: sp } = await import("../schema.js");
      const rows = await db.select().from(sp).where(eq(sp.tenantId, t));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ platform: "tiktok", date: "2026-12-01", level: "manual", entityId: "", spendCents: 2000, source: "manual" });
    } finally {
      await close();
    }
  });

  it("refuses a bad date or a negative amount, and writes nothing", async () => {
    const { db, close } = await createTestDb();
    try {
      const t = tenant();
      const result = await recordManualAdSpend(db, { tenantId: t, platform: "google", date: "not-a-date", spendCents: -5 });
      expect(result).toEqual({ ok: false, errors: ["Give a date (YYYY-MM-DD).", "Spend can't be negative."] });
      const { analyticsAdSpendDaily: sp } = await import("../schema.js");
      expect(await db.select().from(sp).where(eq(sp.tenantId, t))).toEqual([]);
    } finally {
      await close();
    }
  });

  it("keeps two platforms' manual rows for the same tenant and day separate", async () => {
    const { db, close } = await createTestDb();
    try {
      const t = tenant();
      await recordManualAdSpend(db, { tenantId: t, platform: "tiktok", date: "2026-12-01", spendCents: 1000 });
      await recordManualAdSpend(db, { tenantId: t, platform: "google", date: "2026-12-01", spendCents: 2000 });
      const { analyticsAdSpendDaily: sp } = await import("../schema.js");
      const rows = await db.select().from(sp).where(eq(sp.tenantId, t));
      expect(rows.map((r) => [r.platform, r.spendCents]).sort()).toEqual([
        ["google", 2000],
        ["tiktok", 1000],
      ]);
    } finally {
      await close();
    }
  });
});
