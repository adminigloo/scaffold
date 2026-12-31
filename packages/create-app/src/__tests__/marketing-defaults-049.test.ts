/**
 * THE MARKETING DEFAULTS, AS THE GENERATOR WRITES THEM (create-app 0.49): ad
 * tags and the privacy choice, printed QR codes, email sign-ups, this site's
 * reviews, and the search defaults (the sitemap built on every request,
 * inlined CSS, the pricing page's Product JSON-LD, the IndexNow button, the
 * title-budget and banned-claims tests, the rank baseline). Read from the
 * PLAN as text; the generated project's own suite and build run the files.
 */

import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { answersFor } from "../add.js";
import {
  adsOn,
  assertAnswersCompatible,
  capabilitiesFor,
  DEFAULT_ANSWERS,
  deferredUntilDeployedFor,
  IncompatibleAnswersError,
  optionalEnvFor,
  packagesFor,
  requiredEnvFor,
  type Answers,
} from "../answers.js";
import { collectAnswers, parseArgs } from "../cli.js";
import { planEmit, schemaOwners, type EmitPlan } from "../emit.js";
import { forgetSteps } from "../forget-company-emit.js";
import { buildManifest, MANIFEST_FILENAME, renderManifest, type ProjectManifest } from "../manifest.js";
import { NO_AD_TAG_PATHS } from "../marketing-defaults-emit.js";
import type { Prompter } from "../prompt.js";
import { upgradeNotesFor } from "../upgrade-notes.js";
import { applyUpgrade, loadPreviousGenerator, parseAnswerOverride, planUpgrade } from "../upgrade.js";
import { TEMPLATE_DIR } from "./configurations.js";

function answers(overrides: Partial<Answers> = {}): Answers {
  return { ...DEFAULT_ANSWERS, projectName: "igloo-market", ...overrides };
}

const cache = new Map<string, Promise<EmitPlan>>();
function plan(overrides: Partial<Answers> = {}): Promise<EmitPlan> {
  const key = JSON.stringify(answers(overrides));
  let found = cache.get(key);
  if (!found) {
    found = planEmit(TEMPLATE_DIR, "/out", answers(overrides));
    cache.set(key, found);
  }
  return found;
}

function file(p: EmitPlan, path: string): string {
  const contents = p.files.get(join(...path.split("/")));
  if (contents === undefined) throw new Error(`the plan has no ${path}`);
  return contents;
}
const has = (p: EmitPlan, path: string) => p.files.has(join(...path.split("/")));
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/**
 * A prompter that takes every default, the way `--yes` does — and fails if it
 * is ever asked about the new answers, which are never prompted for.
 */
const NEVER_ASKED = /ad tags|email sign-ups|reviews|QR/i;
const refuseToPrompt: Prompter = {
  text: (_question, fallback) => Promise.resolve(fallback),
  select: (_question, _choices, fallback) => Promise.resolve(fallback),
  confirm: (question, fallback) => (NEVER_ASKED.test(question) ? Promise.reject(new Error(`prompted: ${question}`)) : Promise.resolve(fallback)),
  close: () => undefined,
};

async function fromFlags(...flags: string[]): Promise<Answers> {
  return collectAnswers(parseArgs(["igloo-market", "--yes", "--tenant-noun", "none", "--model", "none", "--admin", "minimal", ...flags]), refuseToPrompt);
}

/** A marketing site: the configuration the defaults are for. */
const MARKETING: Partial<Answers> = { includeMarketing: true, businessModel: "subscription", includeSignups: true };
/** Everything at once: a shop with every marketing default and search basics. */
const EVERYTHING: Partial<Answers> = {
  includeMarketing: true,
  businessModel: "both",
  includeEmail: true,
  includeAnalytics: true,
  includeSeo: true,
  includeSignups: true,
  includeReviews: true,
  includeQr: true,
};
/** An internal tool: no public face, nothing to advertise. */
const INTERNAL: Partial<Answers> = { includeMarketing: false, businessModel: "none" };

describe("the defaults", () => {
  it("a marketing site gets ad tags and email sign-ups; reviews and QR codes wait to be asked for", async () => {
    const a = await fromFlags("--marketing");
    expect(a.includeAds).toBe(true);
    expect(a.includeSignups).toBe(true);
    expect(a.includeReviews).toBe(false);
    expect(a.includeQr).toBe(false);
    expect(adsOn(a)).toBe(true);
  });

  it("a shop gets reviews; --no-* and --qr say otherwise", async () => {
    expect((await fromFlags("--model", "one-time")).includeReviews).toBe(true);
    expect((await fromFlags("--model", "subscription")).includeReviews).toBe(false);
    const a = await fromFlags("--marketing", "--no-ads", "--no-signups", "--qr", "--model", "both", "--no-reviews");
    expect([a.includeAds, a.includeSignups, a.includeReviews, a.includeQr]).toEqual([false, false, false, true]);
  });

  it("NEGATIVE CONTROL: no shell, no sign-ups or reviews by default; asking for them is refused in words", async () => {
    const bare = await collectAnswers(parseArgs(["igloo-market", "--yes", "--tenant-noun", "none", "--model", "both", "--admin", "none", "--marketing"]), refuseToPrompt);
    expect(bare.includeSignups).toBe(false);
    expect(bare.includeReviews).toBe(false);
    expect(() => assertAnswersCompatible(answers({ includeMarketing: true, adminShell: "none", includeSignups: true }))).toThrow(IncompatibleAnswersError);
    expect(() => assertAnswersCompatible(answers({ includeMarketing: false, includeSignups: true }))).toThrow(/marketing site/);
    expect(() => assertAnswersCompatible(answers({ adminShell: "none", includeReviews: true }))).toThrow(/admin panel/);
  });

  it("an older manifest without the new answers plans with ad tags on and the rest off", () => {
    const { includeAds: _ads, includeSignups: _signups, includeReviews: _reviews, includeQr: _qr, ...stored } = answers({ includeMarketing: true });
    const manifest = { ...buildManifest(answers(), "0.48.2"), answers: stored as Answers } as ProjectManifest;
    const upgraded = answersFor(manifest);
    expect([upgraded.includeAds, upgraded.includeSignups, upgraded.includeReviews, upgraded.includeQr]).toEqual([true, false, false, false]);
  });
});

describe("ad tags and the privacy choice", () => {
  it("are on the public pages through the layout's slot, never on the private ones", async () => {
    const p = await plan(MARKETING);
    expect(file(p, "app/(site)/layout.tsx")).toContain("<SiteAdTagsSlot />");
    const slot = code(file(p, "src/components/SiteAdTagsSlot.tsx"));
    expect(slot).toContain("meta={env.NEXT_PUBLIC_META_PIXEL_ID}");
    expect(slot).toContain("pinterest={env.NEXT_PUBLIC_PINTEREST_TAG_ID}");
    expect(slot).toContain("linkedin={env.NEXT_PUBLIC_LINKEDIN_PARTNER_ID}");
    const tags = file(p, "src/components/SiteAdTags.tsx");
    expect(tags.startsWith('"use client";')).toBe(true);
    expect(tags).toContain('import { AdTags } from "@adminigloo/analytics/ads";');
    expect(tags).toContain("disabled={adTagsOff(path)}");
    expect(code(tags)).toContain("linkedin={linkedin ?? null}");
    const off = file(p, "src/ad-tags.ts");
    for (const path of ["/account", "/checkout", "/store/thanks", "/invoice", "/book/manage", "/sign-in", "/t", "/email-list"]) {
      expect(NO_AD_TAG_PATHS).toContain(path);
      expect(off).toContain(JSON.stringify(path));
    }
    expect(has(p, "src/__tests__/ad-tags.test.ts")).toBe(true);
  });

  it("the footer carries Your privacy choices; /privacy-choices names only the platforms whose ID is set", async () => {
    const p = await plan(MARKETING);
    expect(file(p, "src/components/SiteFooter.tsx")).toContain("<PrivacyChoicesSlot />");
    expect(file(p, "src/components/PrivacyChoicesSlot.tsx")).toContain('<PrivacyChoicesLink privacyHref="/privacy"');
    const page = code(file(p, "app/(site)/privacy-choices/page.tsx"));
    expect(page).toContain("PLATFORMS.filter((platform) => platform.id)");
    expect(page).toContain('{ name: "LinkedIn", id: env.NEXT_PUBLIC_LINKEDIN_PARTNER_ID }');
    expect(page).toContain("runs no ad tags right now");
    expect(page).toContain("<h1");
    // No visit-counting claim in a project that counts no visits.
    expect(page).not.toContain("counts visits without cookies");
    expect(code(file(await plan({ ...MARKETING, includeAnalytics: true }), "app/(site)/privacy-choices/page.tsx"))).toContain("counts visits without cookies");
    expect(file(p, "src/site-pages.ts")).toContain('path: "/privacy-choices"');
  });

  it("the package's own bar and dialog claim a visit count only in a project that counts visits (countsVisits)", async () => {
    // Analytics' <AdTags> and <PrivacyChoicesLink> say "counts visits without
    // cookies" only with countsVisits; a project without --analytics runs no
    // visit counter, so it must never pass it.
    const without = await plan(MARKETING);
    expect(answers(MARKETING).includeAnalytics).toBe(false);
    for (const path of ["src/components/SiteAdTags.tsx", "src/components/PrivacyChoicesSlot.tsx", "app/(site)/privacy-choices/page.tsx"]) {
      expect(code(file(without, path)), path).not.toContain("countsVisits");
    }

    const counted = await plan({ ...MARKETING, includeAnalytics: true });
    expect(code(file(counted, "src/components/SiteAdTags.tsx"))).toMatch(/privacyHref="\/privacy"\s+countsVisits\s+disabled=\{adTagsOff\(path\)\}/);
    expect(code(file(counted, "src/components/PrivacyChoicesSlot.tsx"))).toContain('<PrivacyChoicesLink privacyHref="/privacy" countsVisits className=');
    expect(code(file(counted, "app/(site)/privacy-choices/page.tsx"))).toContain('<PrivacyChoicesLink privacyHref="/privacy" countsVisits className=');
  });

  it("the IDs are optional, shaped, in the client env and .env.example; the privacy policy names the platforms", async () => {
    const p = await plan(MARKETING);
    const env = file(p, "src/env.ts");
    for (const name of ["NEXT_PUBLIC_META_PIXEL_ID", "NEXT_PUBLIC_GOOGLE_TAG_ID", "NEXT_PUBLIC_TIKTOK_PIXEL_ID", "NEXT_PUBLIC_PINTEREST_TAG_ID", "NEXT_PUBLIC_LINKEDIN_PARTNER_ID"]) {
      expect(env).toContain(`${name}: process.env.${name}`);
      expect(file(p, ".env.example")).toContain(`${name}=`);
      expect(optionalEnvFor(answers(MARKETING))).toContain(name);
      expect(requiredEnvFor(answers(MARKETING))).not.toContain(name);
    }
    expect(env).toContain("NEXT_PUBLIC_META_PIXEL_ID: z.string().regex(/^\\d{6,20}$/");
    expect(env).toContain("NEXT_PUBLIC_LINKEDIN_PARTNER_ID: z.string().regex(/^\\d{4,15}$/");
    const legal = file(p, "src/legal.ts");
    expect(legal).toContain('activatedBy: "NEXT_PUBLIC_META_PIXEL_ID"');
    expect(legal).toContain('activatedBy: "NEXT_PUBLIC_LINKEDIN_PARTNER_ID"');
    expect(legal).toContain("Ad tags and your choice");
  });

  it("installs analytics alone for its ./ads entry when visits aren't counted", () => {
    const pkgs = packagesFor(answers(MARKETING));
    expect(pkgs).toContain("@adminigloo/analytics");
    expect(pkgs).not.toContain("@adminigloo/audience");
    expect(schemaOwners(answers(MARKETING))).not.toContain("analytics");
    expect(capabilitiesFor(answers(MARKETING))).toContain("ads.tags");
  });

  it("NEGATIVE CONTROL: an internal tool, or --no-ads, has none of it — and the slots render nothing", async () => {
    for (const overrides of [INTERNAL, { ...MARKETING, includeAds: false }]) {
      const p = await plan(overrides);
      expect(code(file(p, "src/components/SiteAdTagsSlot.tsx"))).toContain("return null;");
      expect(code(file(p, "src/components/PrivacyChoicesSlot.tsx"))).toContain("return null;");
      expect(has(p, "src/ad-tags.ts")).toBe(false);
      expect(has(p, "app/(site)/privacy-choices/page.tsx")).toBe(false);
      expect(file(p, "src/env.ts")).not.toContain("NEXT_PUBLIC_META_PIXEL_ID");
      expect(file(p, "src/env.ts")).not.toContain("NEXT_PUBLIC_LINKEDIN_PARTNER_ID");
      expect(capabilitiesFor(answers(overrides))).not.toContain("ads.tags");
    }
    expect(packagesFor(answers(INTERNAL))).not.toContain("@adminigloo/analytics");
  });

  it("the sign-up's ad conversion is a lead, beside the first-party one, and never for the honeypot", async () => {
    const p = await plan(MARKETING);
    const form = code(file(p, "src/components/marketing/HomeSignup.tsx"));
    expect(form).toContain('<AdConversion kind="lead" eventId={leadId} />');
    expect(form).toContain('if (result.ok && input.website.trim() === "") setLeadId(crypto.randomUUID());');
    const action = code(file(p, "src/server/signup-action.ts"));
    expect(action).toContain('await recordConversion("Joined the email list", { userId: null });');
    expect(code(file(await plan({ ...MARKETING, includeAds: false }), "src/components/marketing/HomeSignup.tsx"))).not.toContain("AdConversion");
  });
});

describe("printed QR codes (--qr)", () => {
  it("a short link through analytics' ./qr, a 307, out of search", async () => {
    const p = await plan({ ...MARKETING, includeQr: true });
    expect(code(file(p, "src/qr.ts"))).toContain("export const qrShortLinkTarget = createQrShortLink({");
    expect(file(p, "src/qr.ts")).toContain("export const PRINTED_QR_PATHS: readonly string[] = [];");
    const route = code(file(p, "app/q/[slug]/route.ts"));
    expect(route).toContain("NextResponse.redirect(new URL(qrShortLinkTarget(slug), request.url), 307)");
    expect(file(p, "src/seo-paths.ts")).toContain('"/q/"');
    expect(has(p, "src/__tests__/qr.test.ts")).toBe(true);
    expect(capabilitiesFor(answers({ ...MARKETING, includeQr: true }))).toContain("qr.short-links");
  });

  it("passes the printed paths to the visit counter, with --analytics", async () => {
    const counted = code(file(await plan({ ...MARKETING, includeQr: true, includeAnalytics: true }), "src/server/website.ts"));
    expect(counted).toContain('import { PRINTED_QR_PATHS } from "@/qr";');
    expect(counted).toContain("printedQrPaths: PRINTED_QR_PATHS,");
  });

  it("NEGATIVE CONTROL: none of it without --qr", async () => {
    const p = await plan({ ...MARKETING, includeAnalytics: true });
    expect(has(p, "app/q/[slug]/route.ts")).toBe(false);
    expect(has(p, "src/qr.ts")).toBe(false);
    expect(file(p, "src/server/website.ts")).not.toContain("printedQrPaths");
    expect(file(p, "src/seo-paths.ts")).not.toContain('"/q/"');
  });
});

describe("email sign-ups (--signups)", () => {
  it("registers the tables, the form on the landing page, the unsubscribe route and its confirm page", async () => {
    const p = await plan(MARKETING);
    expect(file(p, "src/db/schema.ts")).toContain('export * from "@adminigloo/signups/schema";');
    expect(packagesFor(answers(MARKETING))).toContain("@adminigloo/signups");
    expect(file(p, "app/(site)/page.tsx")).toContain("<SignupSlot />");
    expect(code(file(p, "src/components/marketing/SignupSlot.tsx"))).toContain("<HomeSignup />");
    const glue = code(file(p, "src/server/signups.ts"));
    expect(glue).toContain("export const signups = createSignups({");
    expect(glue).toContain("afterResponse: after,");
    expect(glue).toContain('confirmPage: "/email-list/unsubscribe"');
    expect(code(file(p, "app/api/signups/[...path]/route.ts"))).toContain("export const POST = handle;");
    const confirm = code(file(p, "app/(site)/email-list/unsubscribe/page.tsx"));
    expect(confirm).toContain('await suppress(db, signupTables, read.email, { reason: "unsubscribed", method: "link" });');
    expect(file(p, "src/seo-paths.ts")).toContain('"/email-list/"');
  });

  it("the rate limit is a visible setting, blank on purpose; the words promise nothing", async () => {
    const copy = file(await plan(MARKETING), "src/signups.ts");
    expect(copy).toContain("BLANK ON PURPOSE");
    expect(copy).toContain("export const SIGNUP_RATE_LIMIT: { readonly limit: number; readonly windowMs: number } | null = null;");
    // The words themselves (comments aside) promise no guide, schedule or discount.
    expect(code(copy)).not.toMatch(/free|guide|weekly|daily|discount|tips/i);
  });

  it("SIGNUPS_UNSUBSCRIBE_SECRET: required on a deployment, with how to make one", async () => {
    const p = await plan(MARKETING);
    expect(requiredEnvFor(answers(MARKETING))).toContain("SIGNUPS_UNSUBSCRIBE_SECRET");
    expect(deferredUntilDeployedFor(answers(MARKETING))).toContain("SIGNUPS_UNSUBSCRIBE_SECRET");
    expect(file(p, "src/env.ts")).toContain('SIGNUPS_UNSUBSCRIBE_SECRET: z.string().min(32');
    expect(file(p, "src/env.ts")).toMatch(/optionalUntilDeployed = \[[\s\S]*"SIGNUPS_UNSUBSCRIBE_SECRET"/);
    expect(file(p, ".env.example")).toContain("openssl rand -base64 48");
  });

  it("the list and its export at /admin/email-list, each call on a staff key", async () => {
    const p = await plan(MARKETING);
    expect(code(file(p, "app/admin/email-list/page.tsx"))).toContain("<EmailListPanel />");
    const actions = file(p, "src/server/email-list-admin.ts");
    expect(actions.startsWith('"use server";')).toBe(true);
    expect(actions).toContain('await requireStaffKey("staff.signups.export");');
    expect(file(p, "src/permissions/catalog.ts")).toContain('"staff.signups.view": {');
    expect(file(p, "src/components/admin/AdminNav.tsx")).toContain('href: "/admin/email-list"');
  });

  it("with --email: bulk mail asks the suppression list; the welcome email is off until filled in", async () => {
    const p = await plan({ ...MARKETING, includeEmail: true });
    const glue = code(file(p, "src/server/signups.ts"));
    expect(glue).toContain("isSuppressed: (address) => isSuppressed(db, signupTables, address),");
    expect(glue).toContain('category: "bulk",');
    expect(glue).toContain("if (WELCOME_EMAIL === null || POSTAL_ADDRESS === null) return;");
    expect(file(p, "src/signups.ts")).toContain("export const POSTAL_ADDRESS: string | null = null;");
    // NEGATIVE CONTROL: no mailer and no welcome without --email.
    expect(file(await plan(MARKETING), "src/server/signups.ts")).not.toContain("createEmailSender");
  });

  it("NEGATIVE CONTROL: without --signups the landing page's slot renders nothing", async () => {
    const p = await plan({ ...MARKETING, includeSignups: false });
    expect(code(file(p, "src/components/marketing/SignupSlot.tsx"))).toContain("return null;");
    expect(has(p, "src/server/signups.ts")).toBe(false);
    expect(file(p, "src/db/schema.ts")).not.toContain("signups");
  });
});

describe("reviews (--reviews)", () => {
  const REVIEWS: Partial<Answers> = { ...MARKETING, businessModel: "one-time", includeReviews: true, includeSeo: true };

  it("the form at /reviews, every review pending until approved at /admin/reviews", async () => {
    const p = await plan(REVIEWS);
    expect(file(p, "src/db/schema.ts")).toContain('export * from "@adminigloo/reviews/schema";');
    const glue = code(file(p, "src/server/reviews.ts"));
    expect(glue).toContain("createReviewsPublicHandlers({");
    expect(glue).toContain('authorize: authorizeStaffFor(REVIEWS_STAFF_KEYS, "Sign in to moderate reviews."),');
    expect(code(file(p, "app/(site)/reviews/page.tsx"))).toContain('<ReviewForm baseUrl="/api/reviews"');
    expect(code(file(p, "app/admin/reviews/page.tsx"))).toContain('<ReviewsSection baseUrl="/api/admin/reviews" />');
    expect(file(p, "src/permissions/catalog.ts")).toContain('"staff.reviews.manage": {');
    expect(has(p, "src/server/staff-access.ts")).toBe(true);
  });

  it("quotes only from approved reviews, and nothing below two, on the landing and pricing pages", async () => {
    const p = await plan(REVIEWS);
    expect(file(p, "app/(site)/page.tsx")).toContain("<ReviewsSlot />");
    expect(code(file(p, "src/components/marketing/ReviewsSlot.tsx"))).toContain("if (!hasEnoughQuotes(quotes)) return null;");
    expect(file(p, "app/(site)/pricing/page.tsx")).toContain("<InlineReviewSlot />");
    expect(code(file(p, "src/components/marketing/pricing/InlineReviewSlot.tsx"))).toContain("<InlineReviewQuote quotes={quotes}");
  });

  it("the pricing page's Product JSON-LD is rated only from real reviews", async () => {
    const p = await plan(REVIEWS);
    const ld = code(file(p, "src/components/marketing/pricing/PricingJsonLd.tsx"));
    expect(ld).toContain("const aggregateRating = await siteReviewRating();");
    expect(ld).toContain("...(aggregateRating ? { aggregateRating } : {}),");
    expect(code(file(p, "src/server/reviews.ts"))).toContain('listReviews(db, SITE_REVIEWS, { status: "approved", limit: 200 })');
    // Without reviews, no rating at all.
    expect(file(await plan({ ...REVIEWS, includeReviews: false }), "src/components/marketing/pricing/PricingJsonLd.tsx")).not.toContain("aggregateRating ?");
  });

  it("a deleted company's reviews are forgotten (none are written today, under the site's fixed id)", () => {
    const company = answers({ ...REVIEWS, tenantNoun: "Company", adminShell: "full" });
    expect(forgetSteps(company).map((step) => step.pkg)).toContain("reviews");
  });

  it("NEGATIVE CONTROL: without --reviews the slots render nothing and nothing is installed", async () => {
    const p = await plan({ ...REVIEWS, includeReviews: false });
    expect(code(file(p, "src/components/marketing/ReviewsSlot.tsx"))).toContain("return null;");
    expect(code(file(p, "src/components/marketing/pricing/InlineReviewSlot.tsx"))).toContain("return null;");
    expect(has(p, "app/(site)/reviews/page.tsx")).toBe(false);
    expect(packagesFor(answers({ ...REVIEWS, includeReviews: false }))).not.toContain("@adminigloo/reviews");
  });
});

describe("search defaults", () => {
  it("the sitemap is built on every request, in both variants; next.config inlines CSS with its caveat", async () => {
    for (const overrides of [MARKETING, { ...MARKETING, includeSeo: true }]) {
      const p = await plan(overrides);
      const sitemap = code(file(p, "app/sitemap.ts"));
      expect(sitemap).toContain('export const dynamic = "force-dynamic";');
      expect(sitemap).not.toContain("export const revalidate");
      expect(sitemap).not.toContain("new Date()");
      const config = file(p, "next.config.ts");
      expect(config).toContain("inlineCss: true,");
      expect(config).toContain("Measure");
    }
  });

  it("the pricing page emits each plan on sale as software Product JSON-LD, with --seo", async () => {
    const p = await plan({ ...MARKETING, includeSeo: true });
    expect(file(p, "app/(site)/pricing/page.tsx")).toContain("<PricingJsonLd currency={currency} />");
    const ld = code(file(p, "src/components/marketing/pricing/PricingJsonLd.tsx"));
    expect(ld).toContain("pricingPlanProduct(site, {");
    expect(ld).toContain("sku: row.tierKey,");
    expect(ld).toContain("tier.isActive && tier.onSale === true");
    // Without --seo: no package to build it, nothing rendered.
    expect(code(file(await plan(MARKETING), "src/components/marketing/pricing/PricingJsonLd.tsx"))).toContain("return null;");
  });

  it("an admin IndexNow button over the seo package's handler, on its own staff key", async () => {
    const p = await plan({ ...MARKETING, includeSeo: true });
    expect(code(file(p, "src/server/indexnow-actions.ts"))).toContain(
      'return indexNowSubmitAllHandler(site, { key: env.INDEXNOW_KEY, keyLocation: "/indexnow-key.txt", dryRun });',
    );
    expect(file(p, "app/admin/indexnow/page.tsx")).toContain("<IndexNowButton />");
    expect(file(p, "src/components/admin/IndexNowButton.tsx")).not.toMatch(/window\.(confirm|alert)|\bconfirm\(/);
    expect(file(p, "src/permissions/catalog.ts")).toContain('"staff.indexnow.send": {');
    // NEGATIVE CONTROL: no shell, or no --seo, no button.
    expect(has(await plan({ ...MARKETING, includeSeo: true, adminShell: "none", includeSignups: false }), "app/admin/indexnow/page.tsx")).toBe(false);
    expect(has(p, "app/indexnow-key.txt/route.ts")).toBe(true);
    expect(has(await plan(MARKETING), "app/admin/indexnow/page.tsx")).toBe(false);
  });

  it("every project gets the title-budget and banned-claims tests, the helper's with --seo", async () => {
    for (const [overrides, helper] of [
      [INTERNAL, false],
      [{ ...MARKETING, includeSeo: true }, true],
    ] as const) {
      const p = await plan(overrides);
      const titles = file(p, "src/__tests__/title-budget.test.ts");
      const claims = file(p, "src/__tests__/llms-claims.test.ts");
      expect(titles).toContain("const SUFFIX = ` · ${SITE_NAME}`;");
      expect(titles.includes("@adminigloo/seo/testing")).toBe(helper);
      expect(claims.includes("expectNoBannedClaims")).toBe(helper);
      // The project's list starts empty, every example commented out.
      expect(code(claims)).toMatch(/const BANNED_CLAIMS: readonly string\[\] = \[\s*\];/);
    }
  });

  it("docs/seo/baseline-template.md is the seo package's, byte for byte, and the README says to fill it first", async () => {
    const p = await plan(INTERNAL);
    const source = readFileSync(join(__dirname, "..", "..", "..", "seo", "docs", "baseline-template.md"), "utf8");
    expect(file(p, "docs/seo/baseline-template.md")).toBe(source);
    expect(file(p, "README.md")).toContain("docs/seo/baseline-template.md");
  });
});

describe("upgrading", () => {
  it("brings an untouched 0.48.2 marketing site to a fresh 0.49 generation: ad tags in, nothing else switched on", async () => {
    const project = await mkdtemp(join(tmpdir(), "igloo-049-project-"));
    const previousDir = await mkdtemp(join(tmpdir(), "igloo-049-previous-"));
    try {
      // What 0.48.2 wrote, stood in for by this version with no ad tags, and
      // its manifest from before the four answers existed.
      const before = answers({ includeMarketing: true, businessModel: "subscription", includeAds: false });
      const old = new Map((await planEmit(TEMPLATE_DIR, project, before)).files);
      const { includeAds: _a, includeSignups: _s, includeReviews: _r, includeQr: _q, ...stored } = before;
      old.set(MANIFEST_FILENAME, renderManifest({ ...buildManifest(before, "0.48.2"), answers: stored as Answers }));
      for (const [rel, body] of old) {
        await mkdir(dirname(join(project, rel)), { recursive: true });
        await writeFile(join(project, rel), body, "utf8");
      }
      await mkdir(join(previousDir, "dist"), { recursive: true });
      await mkdir(join(previousDir, "template"), { recursive: true });
      await writeFile(join(previousDir, "package.json"), JSON.stringify({ name: "@adminigloo/create-app", version: "0.48.2" }), "utf8");
      await writeFile(join(previousDir, "dist", "plan.json"), JSON.stringify(Object.fromEntries(old)), "utf8");
      await writeFile(
        join(previousDir, "dist", "index.js"),
        [
          'import { readFileSync } from "node:fs";',
          "export async function planEmit() {",
          '  return { files: new Map(Object.entries(JSON.parse(readFileSync(new URL("./plan.json", import.meta.url), "utf8")))) };',
          "}",
          "",
        ].join("\n"),
        "utf8",
      );

      const upgrade = await planUpgrade(TEMPLATE_DIR, project, { previous: await loadPreviousGenerator(previousDir) });
      await applyUpgrade(upgrade);
      expect([...upgrade.conflicts.keys()]).toEqual([]);

      const fresh = await planEmit(TEMPLATE_DIR, project, answers({ includeMarketing: true, businessModel: "subscription" }));
      const mismatches: string[] = [];
      for (const [rel, want] of fresh.files) {
        if (rel === ".env.local") continue;
        const path = join(project, rel);
        const got = existsSync(path) ? await readFile(path, "utf8") : null;
        if (got !== want) mismatches.push(`${rel}: ${got === null ? "missing" : "differs"}`);
      }
      expect(mismatches, mismatches.join("\n")).toEqual([]);
      expect(existsSync(join(project, "app", "(site)", "privacy-choices", "page.tsx"))).toBe(true);
      // Sign-ups are not forced on an existing site: `add signups` is the way in.
      expect(existsSync(join(project, "src", "server", "signups.ts"))).toBe(false);
    } finally {
      await rm(project, { recursive: true, force: true });
      await rm(previousDir, { recursive: true, force: true });
    }
  }, 60_000);

  it("--set ads=false (and signups, reviews, qr) switches an answer, by the feature's flag name", () => {
    expect(parseAnswerOverride("ads=false")).toEqual({ includeAds: false });
    expect(parseAnswerOverride("signups=true")).toEqual({ includeSignups: true });
    expect(parseAnswerOverride("reviews=true")).toEqual({ includeReviews: true });
    expect(parseAnswerOverride("qr=true")).toEqual({ includeQr: true });
  });

  it("tells a project with visits to reclassify its sources once, and only when crossing 0.49", () => {
    const counted = answers({ ...MARKETING, includeAnalytics: true });
    expect(upgradeNotesFor(counted, "0.48.2").join("\n")).toContain("analytics.reclassifySources({ tenantId: SITE_ANALYTICS })");
    expect(upgradeNotesFor(counted, "0.48.2").join("\n")).toContain("create-app add <feature>");
    expect(upgradeNotesFor(counted, "0.49.0").join("\n")).not.toContain("reclassifySources");
    // NEGATIVE CONTROL: no visits counted, nothing to reclassify.
    expect(upgradeNotesFor(answers(MARKETING), "0.48.2").join("\n")).not.toContain("reclassifySources");
  });
});
