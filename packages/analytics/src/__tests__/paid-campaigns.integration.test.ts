import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAnalytics, type Analytics } from "../instance.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";
import { analyticsTables } from "../schema.js";

/**
 * `getPaidCampaigns` against real Postgres: spend joined to visits by
 * normalized platform + campaign/ad NAME (never an id), the three critics'
 * requirements this exists to prove —
 *
 *   1. a mismatched UTM/campaign-name fixture is caught (shows as two rows,
 *      never silently dropped or silently merged),
 *   2. one tenant's spend and visits never leak into another's report,
 *   3. revenue and ROAS stay null until `conversions` is supplied, and never
 *      double-count the free "converted" count once it is.
 *
 * Sessions are inserted directly (not through the beacon) so their
 * source_bucket and utm columns are exact, not a product of the classifier.
 */

const RANGE = { from: new Date("2026-12-01T00:00:00Z"), to: new Date("2026-12-08T00:00:00Z") };

let tdb: TestDb;
let analytics: Analytics;
beforeAll(async () => {
  tdb = await createTestDb();
  analytics = createAnalytics({ db: tdb.db });
});
afterAll(async () => {
  await tdb?.close();
});

let n = 0;
async function session(tenantId: string, over: { bucket?: string; utmSource?: string | null; utmCampaign?: string | null; utmContent?: string | null; engaged?: boolean; converted?: boolean } = {}) {
  n += 1;
  await tdb.db.insert(analyticsTables.sessions).values({
    id: `s-${n}`,
    tenantId,
    visitorKey: `v-${n}`,
    landingPath: "/",
    sourceBucket: over.bucket ?? "paid",
    utmSource: over.utmSource ?? "facebook",
    utmCampaign: over.utmCampaign ?? null,
    utmContent: over.utmContent ?? null,
    isEngaged: over.engaged ?? false,
    converted: over.converted ?? false,
    startedAt: new Date("2026-12-03T12:00:00Z"),
    lastSeenAt: new Date("2026-12-03T12:01:00Z"),
  });
}

async function spend(tenantId: string, over: { platform?: string; date?: string; level?: "ad" | "campaign" | "manual"; entityId?: string; campaignName?: string | null; adName?: string | null; spendCents: number }) {
  await tdb.db.insert(analyticsTables.adSpendDaily).values({
    id: `sp-${(n += 1)}`,
    tenantId,
    platform: over.platform ?? "meta",
    date: over.date ?? "2026-12-03",
    level: over.level ?? "ad",
    entityId: over.entityId ?? "ad-1",
    campaignName: over.campaignName ?? "Fall Sale",
    adName: over.adName ?? null,
    spendCents: over.spendCents,
    source: over.level === "manual" ? "manual" : "api",
  });
}

describe("getPaidCampaigns", () => {
  it("joins spend to visits by normalized name, case and spacing ignored", async () => {
    const t = tenant("paid");
    await spend(t, { campaignName: "Fall  Sale", adName: "Carousel A", spendCents: 2000 });
    await session(t, { utmCampaign: " fall sale ", utmContent: "carousel a" });

    const report = await analytics.getPaidCampaigns({ tenantId: t, ...RANGE });
    expect(report.platforms).toHaveLength(1);
    const [platform] = report.platforms;
    expect(platform!.platform).toBe("meta");
    expect(platform!.campaigns).toHaveLength(1);
    const [campaign] = platform!.campaigns;
    expect(campaign!.kind).toBe("campaign");
    expect(campaign!.spendCents).toBe(2000);
    expect(campaign!.visits).toBe(1);
    expect(campaign!.ads).toHaveLength(1);
    expect(campaign!.ads[0]!.name).toBe("Carousel A");
    expect(campaign!.ads[0]!.spendCents).toBe(2000);
    expect(campaign!.ads[0]!.visits).toBe(1);
  });

  it("a double-encoded tag stored before ingest cleaned them still joins its spend, under the platform's name", async () => {
    const t = tenant("paid");
    await spend(t, { campaignName: "Utah Deck - IG post 60 hikes - Sales", adName: "IG post - 60 hikes", spendCents: 2500 });
    await session(t, { utmCampaign: "Utah+Deck+-+IG+post+60+hikes+-+Sales", utmContent: "IG+post+-+60+hikes" });

    const report = await analytics.getPaidCampaigns({ tenantId: t, ...RANGE });
    const campaigns = report.platforms[0]!.campaigns;
    expect(campaigns).toHaveLength(1);
    expect(campaigns[0]!.name).toBe("Utah Deck - IG post 60 hikes - Sales");
    expect(campaigns[0]!.spendCents).toBe(2500);
    expect(campaigns[0]!.visits).toBe(1);
    expect(campaigns[0]!.ads).toHaveLength(1);
    expect(campaigns[0]!.ads[0]!.visits).toBe(1);
  });

  it("a visits-only campaign from an old double-encoded tag shows its readable name", async () => {
    const t = tenant("paid");
    await session(t, { utmCampaign: "Spring+Shades+-+Retarget" });
    const report = await analytics.getPaidCampaigns({ tenantId: t, ...RANGE });
    expect(report.platforms[0]!.campaigns.map((c) => c.name)).toEqual(["Spring Shades - Retarget"]);
  });

  it("a mismatched campaign name shows as two separate rows — spend never silently dropped or wrongly merged", async () => {
    const t = tenant("paid");
    await spend(t, { campaignName: "Winter Sale", spendCents: 1500 });
    await session(t, { utmCampaign: "Winter Promo" }); // a typo'd tag — does NOT match "Winter Sale"

    const report = await analytics.getPaidCampaigns({ tenantId: t, ...RANGE });
    const names = report.platforms[0]!.campaigns.map((c) => c.name).sort();
    expect(names).toEqual(["Winter Promo", "Winter Sale"]);
    const spendRow = report.platforms[0]!.campaigns.find((c) => c.name === "Winter Sale")!;
    expect(spendRow.spendCents).toBe(1500);
    expect(spendRow.visits).toBe(0);
    const visitRow = report.platforms[0]!.campaigns.find((c) => c.name === "Winter Promo")!;
    expect(visitRow.spendCents).toBe(0);
    expect(visitRow.visits).toBe(1);
  });

  it("groups by platform from the visit's utm_source and the spend row's own platform", async () => {
    const t = tenant("paid");
    await spend(t, { platform: "tiktok", campaignName: "Launch", spendCents: 500 });
    await session(t, { utmSource: "tiktok", utmCampaign: "Launch" });
    await session(t, { utmSource: "pinterest", utmCampaign: "Launch" });

    const report = await analytics.getPaidCampaigns({ tenantId: t, ...RANGE });
    expect(report.platforms.map((p) => p.platform).sort()).toEqual(["pinterest", "tiktok"]);
  });

  it("buckets a hand-entered manual total under its platform, with no campaign detail", async () => {
    const t = tenant("paid");
    await spend(t, { platform: "google", level: "manual", entityId: "", campaignName: null, spendCents: 3000 });

    const report = await analytics.getPaidCampaigns({ tenantId: t, ...RANGE });
    expect(report.spend).toEqual({ importedCents: 0, manualCents: 3000, totalCents: 3000 });
    const [platform] = report.platforms;
    expect(platform!.platform).toBe("google");
    expect(platform!.campaigns).toEqual([expect.objectContaining({ kind: "manual", spendCents: 3000, visits: 0, roas: null })]);
  });

  it("leaves revenue and ROAS null by default, never fabricated from spend and visits alone", async () => {
    const t = tenant("paid");
    await spend(t, { spendCents: 1000 });
    await session(t, { utmCampaign: "Fall Sale", converted: true });

    const report = await analytics.getPaidCampaigns({ tenantId: t, ...RANGE });
    const campaign = report.platforms[0]!.campaigns[0]!;
    // The free, rough count from `sessions.converted` shows...
    expect(campaign.conversions).toBe(1);
    // ...but revenue and ROAS are never invented from it.
    expect(campaign.revenueCents).toBe(0);
    expect(campaign.roas).toBeNull();
  });

  it("once `conversions` is supplied, it REPLACES the rough count (no double-counting) and ROAS is real", async () => {
    const t = tenant("paid");
    await spend(t, { spendCents: 1000 });
    await session(t, { utmCampaign: "Fall Sale", converted: true });

    const report = await analytics.getPaidCampaigns({
      tenantId: t,
      ...RANGE,
      conversions: [{ utmSource: "facebook", utmCampaign: "Fall Sale", utmContent: null, conversions: 3, revenueCents: 4000 }],
    });
    const campaign = report.platforms[0]!.campaigns[0]!;
    expect(campaign.conversions).toBe(3); // not 1 (session) + 3 (supplied) = 4
    expect(campaign.revenueCents).toBe(4000);
    expect(campaign.roas).toBe(4); // $40 revenue / $10 spend
    expect(campaign.conversionRate).toBe(300); // 3 conversions / 1 visit × 100
  });

  it("never mixes one tenant's spend or visits into another's report", async () => {
    const [a, b] = [tenant("paid"), tenant("paid")];
    await spend(a, { campaignName: "A's campaign", spendCents: 100 });
    await session(a, { utmCampaign: "A's campaign" });
    await spend(b, { campaignName: "B's campaign", spendCents: 200 });
    await session(b, { utmCampaign: "B's campaign" });

    const reportA = await analytics.getPaidCampaigns({ tenantId: a, ...RANGE });
    expect(reportA.platforms[0]!.campaigns.map((c) => c.name)).toEqual(["A's campaign"]);
    expect(reportA.totals.spendCents).toBe(100);
  });

  it("leaves out non-paid-bucket visits (organic, direct, …), even with a matching campaign tag", async () => {
    const t = tenant("paid");
    await spend(t, { spendCents: 500 });
    await session(t, { bucket: "organic", utmCampaign: "Fall Sale" });

    const report = await analytics.getPaidCampaigns({ tenantId: t, ...RANGE });
    const campaign = report.platforms[0]!.campaigns[0]!;
    expect(campaign.visits).toBe(0);
    expect(campaign.spendCents).toBe(500);
  });

  it("only reads spend rows inside the query's own range", async () => {
    const t = tenant("paid");
    await spend(t, { date: "2026-11-01", campaignName: "Too early", spendCents: 900 });
    await spend(t, { date: "2026-12-03", campaignName: "In range", spendCents: 400 });

    const report = await analytics.getPaidCampaigns({ tenantId: t, ...RANGE });
    expect(report.platforms[0]!.campaigns.map((c) => c.name)).toEqual(["In range"]);
    expect(report.totals.spendCents).toBe(400);
  });

  it("is empty, not an error, with nothing to show", async () => {
    const t = tenant("paid");
    const report = await analytics.getPaidCampaigns({ tenantId: t, ...RANGE });
    expect(report).toEqual({ platforms: [], totals: { visits: 0, engagedVisits: 0, conversions: 0, revenueCents: 0, spendCents: 0, conversionRate: null, roas: null, costPerConversionCents: null }, spend: { importedCents: 0, manualCents: 0, totalCents: 0 } });
  });
});
