import { describe, expect, it } from "vitest";
import {
  buildInsightsUrl,
  DEFAULT_IMPORT_DAYS,
  importWindow,
  manualAdSpendErrors,
  mapInsightsRows,
  META_INSIGHTS_FIELDS,
  normalizeAdAccountId,
  parseDaysParam,
  redactToken,
  resolveMetaAdSpendConfig,
  spendToCents,
  type MetaInsightsRow,
} from "../ad-spend.js";

/**
 * The pure half of `./ad-spend` — config resolution, the import window,
 * the Insights URL, dollar→cents mapping and token redaction — ported from
 * TrailDek's already-correct `metaAdSpend.ts` (its own test file was the
 * model for these). The orchestration (`runMetaAdSpendImport`,
 * `recordManualAdSpend`) is covered against real Postgres in
 * ad-spend.integration.test.ts.
 */

const TOKEN = "EAAB-secret-token";
const NOW = new Date("2026-12-29T18:00:00Z");

function insightsRow(overrides: Partial<MetaInsightsRow> = {}): MetaInsightsRow {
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

describe("resolveMetaAdSpendConfig", () => {
  it("names both env vars when nothing is set", () => {
    expect(resolveMetaAdSpendConfig({})).toEqual({ configured: false, missing: ["META_AD_ACCOUNT_ID", "META_MARKETING_ACCESS_TOKEN"] });
  });

  it("names only the missing one, and treats blanks as missing", () => {
    expect(resolveMetaAdSpendConfig({ adAccountId: "123", accessToken: "  " })).toEqual({ configured: false, missing: ["META_MARKETING_ACCESS_TOKEN"] });
    expect(resolveMetaAdSpendConfig({ adAccountId: "act_", accessToken: TOKEN })).toEqual({ configured: false, missing: ["META_AD_ACCOUNT_ID"] });
  });

  it("accepts the account id with or without act_", () => {
    expect(normalizeAdAccountId("act_998877")).toBe("998877");
    expect(normalizeAdAccountId(" 998877 ")).toBe("998877");
    expect(resolveMetaAdSpendConfig({ adAccountId: "ACT_42", accessToken: TOKEN })).toEqual({ configured: true, accountId: "42", accessToken: TOKEN });
  });
});

describe("parseDaysParam", () => {
  it("takes whole days from 1 to 90, else the default", () => {
    expect(parseDaysParam("30")).toBe(30);
    expect(parseDaysParam("90")).toBe(90);
    expect(parseDaysParam(null)).toBeNull();
    expect(parseDaysParam("")).toBeNull();
    expect(parseDaysParam("0")).toBeNull();
    expect(parseDaysParam("91")).toBeNull();
    expect(parseDaysParam("2.5")).toBeNull();
    expect(parseDaysParam("abc")).toBeNull();
  });
});

describe("importWindow", () => {
  it("is the last 7 UTC days by default, today included", () => {
    expect(importWindow(NOW)).toEqual({ since: "2026-12-23", until: "2026-12-29" });
    expect(DEFAULT_IMPORT_DAYS).toBe(7);
  });

  it("uses the given zone, not UTC, when the ad account's day differs", () => {
    // 05:00 UTC on Dec 29 is still Dec 28 in Denver (UTC-7 in winter).
    expect(importWindow(new Date("2026-12-29T05:00:00Z"), 1, "America/Denver")).toEqual({ since: "2026-12-28", until: "2026-12-28" });
  });

  it("caps a backfill at 90 days", () => {
    expect(importWindow(NOW, 500).since).toBe("2026-10-01");
  });
});

describe("buildInsightsUrl", () => {
  it("asks for one row per ad per day over the window", () => {
    const url = new URL(buildInsightsUrl({ accountId: "123", accessToken: TOKEN, since: "2026-12-23", until: "2026-12-29" }));
    expect(url.origin).toBe("https://graph.facebook.com");
    expect(url.pathname).toBe("/v21.0/act_123/insights");
    expect(url.searchParams.get("access_token")).toBe(TOKEN);
    expect(url.searchParams.get("level")).toBe("ad");
    expect(url.searchParams.get("time_increment")).toBe("1");
    expect(url.searchParams.get("fields")).toBe("campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,clicks");
    expect(META_INSIGHTS_FIELDS).toHaveLength(9);
    expect(JSON.parse(url.searchParams.get("time_range")!)).toEqual({ since: "2026-12-23", until: "2026-12-29" });
  });
});

describe("spendToCents", () => {
  it("turns Meta's dollar strings into whole cents", () => {
    expect(spendToCents("12.34")).toBe(1234);
    expect(spendToCents("0.29")).toBe(29);
    expect(spendToCents("1.1")).toBe(110);
    expect(spendToCents("0")).toBe(0);
    expect(spendToCents(5)).toBe(500);
    expect(spendToCents(undefined)).toBe(0);
  });

  it("refuses anything that isn't a non-negative number", () => {
    expect(spendToCents("abc")).toBeNull();
    expect(spendToCents("-1.00")).toBeNull();
  });
});

describe("mapInsightsRows", () => {
  const syncedAt = new Date("2026-12-29T18:00:00Z");
  const tenantId = "co_1";

  it("maps an Insights row to a tenant-scoped, ad-level api row", () => {
    expect(mapInsightsRows([insightsRow()], { tenantId, accountId: "123", syncedAt })).toEqual([
      {
        tenantId,
        platform: "meta",
        date: "2026-12-28",
        level: "ad",
        entityId: "a1",
        accountId: "123",
        campaignId: "c1",
        campaignName: "Winter Sale",
        adsetId: "s1",
        adsetName: "Utah 25-54",
        adId: "a1",
        adName: "Carousel A",
        spendCents: 1234,
        impressions: 1500,
        clicks: 42,
        currency: "USD",
        source: "api",
        updatedAt: syncedAt,
      },
    ]);
  });

  it("falls back to the configured account and leaves missing counts empty", () => {
    const [row] = mapInsightsRows([insightsRow({ account_id: undefined, impressions: undefined, clicks: "" })], { tenantId, accountId: "999", syncedAt });
    expect(row!.accountId).toBe("999");
    expect(row!.impressions).toBeNull();
    expect(row!.clicks).toBeNull();
  });

  it("drops rows with no ad id, no or bad day, or a bad spend", () => {
    const rows = mapInsightsRows(
      [
        insightsRow({ ad_id: undefined }),
        insightsRow({ ad_id: "  " }),
        insightsRow({ date_start: undefined }),
        insightsRow({ date_start: "Dec 28" }),
        insightsRow({ spend: "n/a" }),
        insightsRow({ ad_id: "ok" }),
      ],
      { tenantId, accountId: "123", syncedAt },
    );
    expect(rows.map((r) => r.entityId)).toEqual(["ok"]);
  });

  it("keeps one row per (day, ad), the last copy", () => {
    const rows = mapInsightsRows([insightsRow({ spend: "1.00" }), insightsRow({ spend: "2.00" }), insightsRow({ date_start: "2026-12-27" })], { tenantId, accountId: "123", syncedAt });
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.date === "2026-12-28")!.spendCents).toBe(200);
  });
});

describe("redactToken", () => {
  it("removes the raw and URL-encoded token", () => {
    const token = "a/b+c";
    expect(redactToken(`x ${token} y ${encodeURIComponent(token)}`, token)).toBe("x [redacted] y [redacted]");
  });
});

describe("manualAdSpendErrors", () => {
  it("wants a real calendar day and a non-negative amount", () => {
    expect(manualAdSpendErrors({ tenantId: "co_1", platform: "tiktok", date: "2026-12-01", spendCents: 500 })).toEqual([]);
    expect(manualAdSpendErrors({ tenantId: "co_1", platform: "tiktok", date: "Dec 1", spendCents: 500 })).toEqual(["Give a date (YYYY-MM-DD)."]);
    expect(manualAdSpendErrors({ tenantId: "co_1", platform: "tiktok", date: "2026-12-01", spendCents: -1 })).toEqual(["Spend can't be negative."]);
  });

  it("REGRESSION: refuses an impossible calendar date that still matches YYYY-MM-DD's shape (Date.UTC itself would silently roll it into the next month)", () => {
    expect(manualAdSpendErrors({ tenantId: "co_1", platform: "tiktok", date: "2027-02-30", spendCents: 500 })).toEqual(["That date doesn't exist on the calendar."]);
    expect(manualAdSpendErrors({ tenantId: "co_1", platform: "tiktok", date: "2027-04-31", spendCents: 500 })).toEqual(["That date doesn't exist on the calendar."]);
    expect(manualAdSpendErrors({ tenantId: "co_1", platform: "tiktok", date: "2027-13-01", spendCents: 500 })).toEqual(["That date doesn't exist on the calendar."]);
    expect(manualAdSpendErrors({ tenantId: "co_1", platform: "tiktok", date: "2027-00-10", spendCents: 500 })).toEqual(["That date doesn't exist on the calendar."]);
    // A real leap day is fine; the same month/day one year later (not a leap year) is not.
    expect(manualAdSpendErrors({ tenantId: "co_1", platform: "tiktok", date: "2028-02-29", spendCents: 500 })).toEqual([]);
    expect(manualAdSpendErrors({ tenantId: "co_1", platform: "tiktok", date: "2027-02-29", spendCents: 500 })).toEqual(["That date doesn't exist on the calendar."]);
  });
});
