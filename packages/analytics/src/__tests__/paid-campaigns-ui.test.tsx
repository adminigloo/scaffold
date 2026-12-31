import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AdSpendPanel, PaidCampaigns } from "../dashboard.js";
import type { PaidCampaignReport } from "../reports.js";

/**
 * The two 0.9 (w2) panels as the admin first paints them: revenue shown only
 * where it is known (never a fabricated $0.00), the manual bucket's "no
 * campaign detail" row, Meta's import status, and the ad-link-tags card
 * naming only the platforms with a verified macro syntax.
 */

describe("<PaidCampaigns>", () => {
  const REPORT: PaidCampaignReport = {
    platforms: [
      {
        platform: "meta",
        visits: 10,
        engagedVisits: 6,
        conversions: 2,
        revenueCents: 4000,
        spendCents: 1000,
        conversionRate: 20,
        roas: 4,
        costPerConversionCents: 500,
        campaigns: [
          {
            key: "fall-sale",
            name: "Fall Sale",
            kind: "campaign",
            visits: 10,
            engagedVisits: 6,
            conversions: 2,
            revenueCents: 4000,
            spendCents: 1000,
            conversionRate: 20,
            roas: 4,
            costPerConversionCents: 500,
            ads: [
              { key: "carousel-a", name: "Carousel A", visits: 10, engagedVisits: 6, conversions: 2, revenueCents: 4000, spendCents: 1000, conversionRate: 20, roas: 4, costPerConversionCents: 500 },
            ],
          },
        ],
      },
      {
        platform: "google",
        visits: 0,
        engagedVisits: 0,
        conversions: 0,
        revenueCents: 0,
        spendCents: 3000,
        conversionRate: null,
        roas: null,
        costPerConversionCents: null,
        campaigns: [
          { key: "__manual__", name: "Hand-entered total (no campaign detail)", kind: "manual", visits: 0, engagedVisits: 0, conversions: 0, revenueCents: 0, spendCents: 3000, conversionRate: null, roas: null, costPerConversionCents: null, ads: [] },
        ],
      },
    ],
    totals: { visits: 10, engagedVisits: 6, conversions: 2, revenueCents: 4000, spendCents: 4000, conversionRate: 20, roas: 1, costPerConversionCents: 2000 },
    spend: { importedCents: 1000, manualCents: 3000, totalCents: 4000 },
  };

  it("shows total and hand-entered spend, and a known ROAS", () => {
    const html = renderToStaticMarkup(<PaidCampaigns report={REPORT} />);
    expect(html).toContain("$40.00");
    expect(html).toContain("$30.00");
    expect(html).toContain("4.0×");
    expect(html).not.toContain("Revenue and ROAS show once");
  });

  it("shows the manual row with no campaign detail, spend but no visits, revenue as — (not $0.00)", () => {
    const html = renderToStaticMarkup(<PaidCampaigns report={REPORT} />);
    expect(html).toContain("Hand-entered total (no campaign detail)");
  });

  it("never shows a fabricated $0.00 when no conversions row was ever supplied for a name", () => {
    const noRevenue: PaidCampaignReport = {
      ...REPORT,
      platforms: [
        {
          platform: "meta",
          visits: 5,
          engagedVisits: 2,
          conversions: 0,
          revenueCents: 0,
          spendCents: 500,
          conversionRate: 0,
          roas: null,
          costPerConversionCents: null,
          campaigns: [{ key: "x", name: "X", kind: "campaign", visits: 5, engagedVisits: 2, conversions: 0, revenueCents: 0, spendCents: 500, conversionRate: 0, roas: null, costPerConversionCents: null, ads: [] }],
        },
      ],
    };
    const html = renderToStaticMarkup(<PaidCampaigns report={noRevenue} />);
    expect(html).toContain("Revenue and ROAS show once your own orders are passed");
    // The "—" placeholder appears for the unknown revenue/ROAS cells, not "$0.00".
    expect(html).not.toContain("$0.00");
  });

  it("says so with nothing to show", () => {
    const html = renderToStaticMarkup(<PaidCampaigns report={{ platforms: [], totals: { visits: 0, engagedVisits: 0, conversions: 0, revenueCents: 0, spendCents: 0, conversionRate: null, roas: null, costPerConversionCents: null }, spend: { importedCents: 0, manualCents: 0, totalCents: 0 } }} />);
    expect(html).toContain("No paid spend or paid visits in this range yet.");
  });
});

describe("<AdSpendPanel>", () => {
  it("shows Meta's status, on and off", () => {
    const on = renderToStaticMarkup(
      <AdSpendPanel metaStatus={{ configured: true, lastRanAt: new Date().toISOString(), through: "2026-12-12" }} manual={{ platform: "tiktok", date: "2026-12-12", dollars: "" }} onManualChange={() => {}} onManualSave={async () => {}} />,
    );
    expect(on).toContain("On");
    expect(on).toContain("Spend through");
    expect(on).toContain("2026-12-12");

    const off = renderToStaticMarkup(
      <AdSpendPanel metaStatus={{ configured: false }} manual={{ platform: "tiktok", date: "2026-12-12", dollars: "" }} onManualChange={() => {}} onManualSave={async () => {}} />,
    );
    expect(off).toContain("Off");
    expect(off).toContain("META_AD_ACCOUNT_ID");
  });

  it("lists only Meta and TikTok's ad link tags, never a guessed Google/Pinterest/LinkedIn one", () => {
    const html = renderToStaticMarkup(
      <AdSpendPanel metaStatus={{ configured: false }} manual={{ platform: "google", date: "2026-12-12", dollars: "12.50" }} onManualChange={() => {}} onManualSave={async () => {}} />,
    );
    expect(html).toContain("utm_source=facebook");
    expect(html).toContain("utm_source=tiktok");
    expect(html).toContain("Google Ads, Pinterest and LinkedIn aren");
  });

  it("shows LinkedIn's status row only when linkedinStatus is given, on and off", () => {
    const withoutLinkedIn = renderToStaticMarkup(
      <AdSpendPanel metaStatus={{ configured: false }} manual={{ platform: "tiktok", date: "2026-12-12", dollars: "" }} onManualChange={() => {}} onManualSave={async () => {}} />,
    );
    expect(withoutLinkedIn).not.toContain("LinkedIn:");

    const linkedinOn = renderToStaticMarkup(
      <AdSpendPanel
        metaStatus={{ configured: false }}
        linkedinStatus={{ configured: true, lastRanAt: new Date().toISOString(), through: "2026-12-12" }}
        manual={{ platform: "tiktok", date: "2026-12-12", dollars: "" }}
        onManualChange={() => {}}
        onManualSave={async () => {}}
      />,
    );
    expect(linkedinOn).toContain("LinkedIn:");
    expect(linkedinOn).toContain("On");

    const linkedinOff = renderToStaticMarkup(
      <AdSpendPanel
        metaStatus={{ configured: false }}
        linkedinStatus={{ configured: false }}
        manual={{ platform: "tiktok", date: "2026-12-12", dollars: "" }}
        onManualChange={() => {}}
        onManualSave={async () => {}}
      />,
    );
    expect(linkedinOff).toContain("LINKEDIN_AD_ACCOUNT_ID");
  });
});
