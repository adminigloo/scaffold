/**
 * MARKETING PRO (create-app 0.5x): server-side ad conversions, the daily ad-
 * spend import + Paid Campaigns/ROAS, the catalog feed, Meta/Pinterest
 * verification tags, and the four admin panels — as one flip
 * (`--marketing-pro`, `create-app add marketing-pro`) that implies ads.
 */

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ADDABLE_FEATURES, FeatureAlreadyPresentError, planAdd, applyAdd } from "../add.js";
import { adsOn, capabilitiesFor, DEFAULT_ANSWERS, hasCatalog, optionalEnvFor, packagesFor, type Answers } from "../answers.js";
import { collectAnswers, parseArgs } from "../cli.js";
import { planEmit, schemaOwners, type EmitPlan } from "../emit.js";
import type { Prompter } from "../prompt.js";
import { TEMPLATE_DIR } from "./configurations.js";

function answers(overrides: Partial<Answers> = {}): Answers {
  return { ...DEFAULT_ANSWERS, projectName: "igloo-market", ...overrides };
}

function plan(overrides: Partial<Answers> = {}): Promise<EmitPlan> {
  return planEmit(TEMPLATE_DIR, "/out", answers(overrides));
}

function file(p: EmitPlan, path: string): string {
  const contents = p.files.get(join(...path.split("/")));
  if (contents === undefined) throw new Error(`the plan has no ${path}`);
  return contents;
}
const has = (p: EmitPlan, path: string) => p.files.has(join(...path.split("/")));

const ALWAYS_DEFAULTS: Partial<Answers> = { adminShell: "full", businessModel: "one-time", includeStore: true, includeSeo: true, includeAnalytics: true, includeMarketing: true };

const refuseToPrompt: Prompter = {
  text: (_q, fallback) => Promise.resolve(fallback),
  select: (_q, _choices, fallback) => Promise.resolve(fallback),
  confirm: (question, fallback) => (/marketing pro/i.test(question) ? Promise.reject(new Error(`prompted: ${question}`)) : Promise.resolve(fallback)),
  close: () => undefined,
};

async function fromFlags(...flags: string[]): Promise<Answers> {
  return collectAnswers(parseArgs(["igloo-market", "--yes", "--tenant-noun", "none", "--model", "none", "--admin", "minimal", ...flags]), refuseToPrompt);
}

describe("marketing pro", () => {
  it("is never prompted for, off by default", async () => {
    const a = await fromFlags();
    expect(a.includeMarketingPro).toBe(false);
  });

  it("--marketing-pro turns it on without being asked", async () => {
    const a = await fromFlags("--marketing-pro");
    expect(a.includeMarketingPro).toBe(true);
  });

  it("IMPLIES ADS: --no-ads --marketing-pro still runs the ad tags (adsOn)", async () => {
    const a = await fromFlags("--marketing", "--no-ads", "--marketing-pro");
    expect(a.includeAds).toBe(false);
    expect(adsOn(a)).toBe(true);
  });

  it("with no public site, marketing-pro's own files still emit but ad tags stay inert (adsOn false)", () => {
    const a = answers({ includeMarketing: false, businessModel: "none", includeMarketingPro: true });
    expect(adsOn(a)).toBe(false);
  });

  it("emits the server module, the tracking route and the ad-spend cron — unconditionally once the feature is on", async () => {
    const p = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true });
    expect(file(p, "src/server/marketing-pro.ts")).toContain("export const MARKETING_PRO_TENANT");
    expect(file(p, "src/server/marketing-pro.ts")).toContain("toLinkedInCapiConversions");
    expect(file(p, "app/api/tracking/conversion/route.ts")).toContain("sendSiteConversion");
    expect(file(p, "app/api/cron/ad-spend/route.ts")).toContain("runMetaAdSpendImport");
    expect(file(p, "app/api/cron/ad-spend/route.ts")).toContain("runLinkedInAdSpendImport");
    expect(file(p, "vercel.json")).toContain("/api/cron/ad-spend");
  });

  describe("the tracking route is server-verified (review, 0.9.3/0.53.2) — it used to trust value/email/conversionKey straight from the body, with no auth and no rate limit", () => {
    it("REGRESSION: the body's own type carries only kind/eventId — never value, email or conversionKey, which the OLD route trusted directly", async () => {
      const p = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true, includeStore: true });
      const route = file(p, "app/api/tracking/conversion/route.ts");
      expect(route).toContain("Partial<{ kind: string; eventId: string }>");
      expect(route).not.toContain("input.value");
      expect(route).not.toContain("input.email");
      expect(route).not.toContain("input.conversionKey");
      expect(route).not.toContain("conversionKey: input.conversionKey");
    });

    it("refuses a cross-origin POST before it ever reads the body", async () => {
      const p = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true });
      const route = file(p, "app/api/tracking/conversion/route.ts");
      expect(route).toContain("fromThisSite(request)");
      expect(route).toContain("sec-fetch-site");
      expect(route).toMatch(/cross-origin[\s\S]*status: 403/);
    });

    it("with a catalog (--store, or --model one-time/both), a purchase is looked up in this site's own orders — paid only — and email/value come from THAT row", async () => {
      const p = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true, includeStore: true, businessModel: "one-time" });
      const route = file(p, "app/api/tracking/conversion/route.ts");
      expect(route).toContain("verifiedPurchase");
      expect(route).toContain("orders.email");
      expect(route).toContain("orders.totalMinor");
      expect(route).toContain('inArray(orders.status, ["paid", "fulfilled", "refunded"])');
      expect(route).toContain("occurredAt: verified.occurredAt");
      // sign_up/lead are still refused even with a catalog — they have no record here to check.
      expect(route).toContain("isn't verified by this route");
    });

    it("with NO catalog, every kind is refused — no commerce/orders import at all", async () => {
      const p = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true, includeStore: false, businessModel: "subscription" });
      const route = file(p, "app/api/tracking/conversion/route.ts");
      expect(route).not.toContain("commerce/schema");
      expect(route).not.toContain("verifiedPurchase");
      expect(route).toContain("no record to verify a conversion against");
    });
  });

  it("the server-side LinkedIn send uses the Conversions API's OWN ids, never the Insight Tag's — toLinkedInConversions (browser-only) must not feed ServerConversionIds.linkedin", async () => {
    const p = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true });
    const server = file(p, "src/server/marketing-pro.ts");
    expect(server).toMatch(/linkedin:\s*toLinkedInCapiConversions\(ids\)/);
    expect(server).not.toMatch(/linkedin:\s*toLinkedInConversions\(ids\)/);
  });

  it("emits nothing marketing-pro-specific when the answer is off", async () => {
    const p = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: false });
    expect(has(p, "src/server/marketing-pro.ts")).toBe(false);
    expect(has(p, "app/api/tracking/conversion/route.ts")).toBe(false);
    expect(has(p, "app/api/cron/ad-spend/route.ts")).toBe(false);
    expect(has(p, "app/admin/marketing/page.tsx")).toBe(false);
    expect(has(p, "app/feeds/catalog.csv/route.ts")).toBe(false);
    expect(file(p, "vercel.json")).not.toContain("ad-spend");
    expect(packagesFor(answers({ ...ALWAYS_DEFAULTS, includeMarketingPro: false, includeSeo: false, includeAnalytics: false, includeStore: false, businessModel: "none" }))).not.toContain("@adminigloo/seo");
  });

  it("the admin page and its forms need an admin shell", async () => {
    const withShell = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true, adminShell: "full" });
    expect(file(withShell, "app/admin/marketing/page.tsx")).toContain("staff.marketing_pro.view");

    const noShell = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true, adminShell: "none" });
    expect(has(noShell, "app/admin/marketing/page.tsx")).toBe(false);
    expect(has(noShell, "src/server/marketing-pro-actions.ts")).toBe(false);
    // Still sends and imports without a shell — those need no admin page.
    expect(has(noShell, "src/server/marketing-pro.ts")).toBe(true);
    expect(has(noShell, "app/api/tracking/conversion/route.ts")).toBe(true);
  });

  it("Market Readiness and Paid Campaigns need --analytics too; without it the page says so instead of importing a client that doesn't exist", async () => {
    const withAnalytics = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true, includeAnalytics: true });
    expect(file(withAnalytics, "app/admin/marketing/page.tsx")).toContain("MarketReadiness");
    expect(file(withAnalytics, "app/admin/marketing/page.tsx")).toContain("PaidCampaigns");

    const withoutAnalytics = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true, includeAnalytics: false });
    const page = file(withoutAnalytics, "app/admin/marketing/page.tsx");
    expect(page).not.toContain("MarketReadiness");
    expect(page).not.toContain("@/server/website");
    expect(page).toContain("ServerConversionsPanel");
    expect(page).toContain("need --analytics");
  });

  it("the catalog feed needs a catalog (--store, or --model one-time/both)", async () => {
    const withCatalog = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true, includeStore: true });
    expect(hasCatalog(answers({ ...ALWAYS_DEFAULTS, includeStore: true }))).toBe(true);
    expect(has(withCatalog, "app/feeds/catalog.csv/route.ts")).toBe(true);
    expect(file(withCatalog, "app/feeds/catalog.csv/route.ts")).toContain("toCatalogCsv");

    const noCatalog = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true, includeStore: false, businessModel: "subscription" });
    expect(hasCatalog(answers({ includeStore: false, businessModel: "subscription" }))).toBe(false);
    expect(has(noCatalog, "app/feeds/catalog.csv/route.ts")).toBe(false);
  });

  it("verification tags need --seo; src/seo.ts gains facebookDomain/pinterest only with both", async () => {
    const withSeo = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true, includeSeo: true });
    expect(file(withSeo, "src/seo.ts")).toContain("facebookDomain: env.NEXT_PUBLIC_FACEBOOK_DOMAIN_VERIFICATION");
    expect(file(withSeo, "src/seo.ts")).toContain("pinterest: env.NEXT_PUBLIC_PINTEREST_DOMAIN_VERIFICATION");

    const noSeo = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true, includeSeo: false });
    expect(file(noSeo, "src/seo.ts")).not.toContain("facebookDomain");
  });

  it("the lead-signup server action sends a server-side copy with the SAME id the browser tag will use", async () => {
    const p = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true, includeSignups: true });
    const action = file(p, "src/server/signup-action.ts");
    expect(action).toContain("sendSiteConversion");
    expect(action).toContain("leadId");
    const home = file(p, "src/components/marketing/HomeSignup.tsx");
    expect(home).toContain('"leadId" in result && result.leadId');

    // Without marketing-pro, the old client-generated-id behaviour is unchanged.
    const without = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: false, includeSignups: true });
    expect(file(without, "src/server/signup-action.ts")).not.toContain("sendSiteConversion");
  });

  it("src/legal.ts discloses the server-side copy and the ad-spend import as subprocessor rows, for Meta and LinkedIn alike", async () => {
    const p = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true });
    const legal = file(p, "src/legal.ts");
    expect(legal).toContain("With marketing pro, a server-side copy");
    expect(legal).toContain("Meta (ad spend import)");
    expect(legal).toContain('name: "LinkedIn"');
    expect(legal).toContain("LinkedIn (ad spend import)");
    expect(legal).toContain('activatedBy: "NEXT_PUBLIC_LINKEDIN_PARTNER_ID"');
  });

  it("every secret is optional, never required — LinkedIn's included", () => {
    const vars = optionalEnvFor(answers({ ...ALWAYS_DEFAULTS, includeMarketingPro: true }));
    for (const name of [
      "META_CAPI_ACCESS_TOKEN",
      "TIKTOK_EVENTS_ACCESS_TOKEN",
      "GA4_API_SECRET",
      "LINKEDIN_CAPI_ACCESS_TOKEN",
      "META_AD_ACCOUNT_ID",
      "META_MARKETING_ACCESS_TOKEN",
      "LINKEDIN_AD_ACCOUNT_ID",
      "LINKEDIN_MARKETING_ACCESS_TOKEN",
      "NEXT_PUBLIC_LINKEDIN_PURCHASE_CONVERSION_ID",
      "NEXT_PUBLIC_LINKEDIN_SIGN_UP_CONVERSION_ID",
      "NEXT_PUBLIC_LINKEDIN_LEAD_CONVERSION_ID",
      "LINKEDIN_PURCHASE_CAPI_CONVERSION_ID",
      "LINKEDIN_SIGN_UP_CAPI_CONVERSION_ID",
      "LINKEDIN_LEAD_CAPI_CONVERSION_ID",
    ]) {
      expect(vars).toContain(name);
    }
    // No test-event-code equivalent exists for LinkedIn (confirmed against its own docs).
    expect(vars).not.toContain("LINKEDIN_CAPI_TEST_EVENT_CODE");
  });

  it("the Conversions API's own conversion-rule-id env vars are NOT NEXT_PUBLIC_ — unlike the Insight Tag's, they're never read by the browser", () => {
    const vars = optionalEnvFor(answers({ ...ALWAYS_DEFAULTS, includeMarketingPro: true }));
    expect(vars).not.toContain("NEXT_PUBLIC_LINKEDIN_PURCHASE_CAPI_CONVERSION_ID");
    expect(vars).not.toContain("NEXT_PUBLIC_LINKEDIN_SIGN_UP_CAPI_CONVERSION_ID");
    expect(vars).not.toContain("NEXT_PUBLIC_LINKEDIN_LEAD_CAPI_CONVERSION_ID");
  });

  it("the ad tag form and ad spend panel gain LinkedIn's fields", async () => {
    const p = await plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true });
    const forms = file(p, "src/components/admin/MarketingProAdminForms.tsx");
    expect(forms).toContain("linkedinStatus");
    const page = file(p, "app/admin/marketing/page.tsx");
    expect(page).toContain("adSpendStatus.linkedin");
  });

  it("schemaOwners migrates analytics' tables even without --analytics, so marketing-pro's rows have somewhere to live", () => {
    expect(schemaOwners(answers({ includeAnalytics: false, includeMarketingPro: true }))).toContain("analytics");
    expect(schemaOwners(answers({ includeAnalytics: false, includeMarketingPro: true }))).not.toContain("audience");
  });

  it("claims capabilities the plan actually proves (assertCapabilitiesAreProvable runs inside planEmit itself, so a plan that resolves at all already proved them)", async () => {
    await expect(plan({ ...ALWAYS_DEFAULTS, includeMarketingPro: true })).resolves.toBeDefined();
    const keys = capabilitiesFor(answers({ ...ALWAYS_DEFAULTS, includeMarketingPro: true }));
    expect(keys).toEqual(expect.arrayContaining(["marketing-pro.server-conversions", "marketing-pro.ad-spend", "marketing-pro.admin", "marketing-pro.catalog-feed"]));
  });

  it("is listed in ADDABLE_FEATURES", () => {
    expect(ADDABLE_FEATURES).toContain("marketing-pro");
  });
});

describe("create-adminigloo-app add marketing-pro", () => {
  async function generate(dir: string, a: Answers): Promise<void> {
    const { writePlan } = await import("../emit.js");
    await writePlan(await planEmit(TEMPLATE_DIR, dir, a));
  }

  it("adds it to a project generated without it, and implies ads along the way", async () => {
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const dir = await mkdtemp(join(tmpdir(), "igloo-add-marketing-pro-"));
    try {
      const base = answers({ ...ALWAYS_DEFAULTS, includeAds: false, includeMarketingPro: false });
      await generate(dir, base);

      const addPlan = await planAdd(TEMPLATE_DIR, dir, "marketing-pro");
      expect(addPlan.newAnswers.includeMarketingPro).toBe(true);
      await applyAdd(addPlan);

      const { existsSync } = await import("node:fs");
      expect(existsSync(join(dir, "src", "server", "marketing-pro.ts"))).toBe(true);
      expect(existsSync(join(dir, "app", "api", "tracking", "conversion", "route.ts"))).toBe(true);
      expect(existsSync(join(dir, "src", "components", "SiteAdTags.tsx"))).toBe(true); // implied ads, really wired in
      expect([...addPlan.conflicts.keys()]).toEqual([]);

      // Adding it again refuses — it's already there.
      await expect(planAdd(TEMPLATE_DIR, dir, "marketing-pro")).rejects.toThrow(FeatureAlreadyPresentError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
