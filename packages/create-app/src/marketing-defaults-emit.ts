/**
 * THE MARKETING DEFAULTS (create-app 0.49): what every marketing site built
 * by hand before its first ad, out of the box.
 *
 *   ads (--ads, on)           src/ad-tags.ts                 where the tags never load
 *                             src/components/SiteAdTags.tsx  <AdTags> on the public pages
 *                             app/(site)/privacy-choices     the platforms this deployment runs
 *                             (and, in EVERY project, the two slots the (site)
 *                             layout and the footer render: SiteAdTagsSlot and
 *                             PrivacyChoicesSlot — the real thing or nothing)
 *   qr (--qr, off)            src/qr.ts, app/q/[slug]/route.ts, its test
 *   signups (--signups)       src/signups.ts (the words and the settings),
 *                             src/server/signups.ts (the glue), the form's
 *                             action, the unsubscribe route and confirm page,
 *                             /admin/email-list
 *   reviews (--reviews)       src/reviews.ts, src/server/reviews.ts, /reviews,
 *                             /admin/reviews, the two routes
 *   the landing page's slots  SignupSlot and ReviewsSlot (in every marketing
 *                             project), the pricing page's PricingJsonLd and
 *                             InlineReviewSlot (in every pricing page)
 *   seo                       /admin/indexnow (--seo with a shell), and in
 *                             every project the title-budget and banned-claims
 *                             tests
 *
 * No emitted file asks which answers it was made with: each slot is written
 * in the variant these answers need, and the static pages that render a slot
 * render it unconditionally.
 */

import { adsOn, type Answers } from "./answers.js";
import { displayNameOf } from "./emit.js";

/** A rendered file: its path (forward slashes) and its contents. */
type FileEntry = readonly [path: string, body: string];

// ---------------------------------------------------------------------------
// Ads and the privacy choice
// ---------------------------------------------------------------------------

/**
 * Where the ad tags never load: signed-in, account, checkout and every
 * private-link page a generated project can have. A fixed list (like the visit
 * counter's own, overlays/analytics/src/components/SiteAnalytics.tsx), because
 * it is a runtime filter on the page's address: a path this project doesn't
 * have is simply never asked about.
 */
export const NO_AD_TAG_PATHS: readonly string[] = [
  // Signed-in screens and the sign-in pages: accounts, not visitors.
  "/app",
  "/dashboard",
  "/settings",
  "/onboarding",
  "/members",
  "/invite",
  "/setup",
  "/account",
  "/admin",
  "/sign-in",
  "/sign-up",
  "/sign-out",
  "/welcome",
  // Checkout and its return pages: the address carries Stripe's client secret
  // or an order reference, and a pixel sends the whole address to the platform.
  "/checkout",
  "/store/thanks",
  // Private links: each address is one customer's key.
  "/quote",
  "/visit",
  "/invoice",
  "/book/manage",
  "/unsubscribe",
  "/email-list",
  // A company's own pages are the company's, not this site's to advertise from.
  "/t",
  // The QR short link only redirects.
  "/q",
];

export function renderAdTagsModule(): string {
  return `/**
 * WHERE THE AD TAGS NEVER LOAD (create-app 0.49, playbook 10.4). The tags are
 * analytics' <AdTags> (src/components/SiteAdTags.tsx), mounted once in the
 * (site) layout: nothing loads until an ID is set (src/env.ts,
 * NEXT_PUBLIC_META_PIXEL_ID and friends); then US visitors unless they turn
 * them off under "Your privacy choices", everyone else only after they allow
 * them, never with Global Privacy Control or Do Not Track.
 *
 * NEVER ON THESE PAGES, which the (site) layout also wraps:
 *   - the signed-in screens and the sign-in pages (accounts, not visitors);
 *   - checkout and its return pages, whose address carries Stripe's client
 *     secret or an order reference;
 *   - every page reached by a private link (a quote, a visit, an invoice, a
 *     call's manage page, an unsubscribe link): an ad pixel sends the full
 *     address, query string and all, to the platform;
 *   - a company's own pages (/t/…), which are that company's, not this site's.
 *
 * A RUNTIME filter on the page's address, like the visit counter's own list
 * (src/components/SiteAnalytics.tsx): a path this project doesn't have is
 * never asked about. Add any page of yours that carries a private link.
 */
export const NO_AD_TAG_PATHS: readonly string[] = ${JSON.stringify(NO_AD_TAG_PATHS, null, 2)};

/** True on a page where the ad tags must never load: the path, or anything under it. */
export function adTagsOff(path: string): boolean {
  return NO_AD_TAG_PATHS.some((prefix) => path === prefix || path.startsWith(\`\${prefix}/\`));
}
`;
}

export function renderSiteAdTags(answers: Answers): string {
  const counted = answers.includeAnalytics;
  return `"use client";

import { usePathname } from "next/navigation";
import { AdTags } from "${answers.scope}/analytics/ads";
import { adTagsOff } from "@/ad-tags";

/**
 * THE AD TAGS (create-app 0.49, analytics 0.8), mounted once in the (site)
 * layout by src/components/SiteAdTagsSlot.tsx, which reads the IDs from
 * src/env.ts. With no ID set nothing loads at all. Never on the pages
 * src/ad-tags.ts names. The package decides everything else: the visitor's
 * choice, Global Privacy Control, Do Not Track, the opt-in bar outside the US,
 * and loading only after the page has gone quiet.
 *
 * No country from the server: reading it here would make every page dynamic,
 * so the visitor's time zone decides the default rule.
 *
${counted ? ` * countsVisits: this project counts visits without cookies (--analytics,
 * src/components/SiteAnalytics.tsx), so the opt-in bar says so. Drop it if
 * the visit counter ever goes.` : ` * No countsVisits: this project counts no visits (no --analytics), so the
 * opt-in bar never claims it does. \`create-app add analytics\` adds it.`}
 */
export interface SiteAdTagsProps {
  readonly meta?: string | undefined;
  readonly google?: string | undefined;
  readonly tiktok?: string | undefined;
  readonly pinterest?: string | undefined;
}

export function SiteAdTags({ meta, google, tiktok, pinterest }: SiteAdTagsProps) {
  const path = usePathname() ?? "/";
  return (
    <AdTags
      meta={meta ?? null}
      google={google ?? null}
      tiktok={tiktok ?? null}
      pinterest={pinterest ?? null}
      privacyHref="/privacy"${counted ? "\n      countsVisits" : ""}
      disabled={adTagsOff(path)}
    />
  );
}
`;
}

/** src/components/SiteAdTagsSlot.tsx, in EVERY project: the (site) layout renders it. */
export function renderSiteAdTagsSlot(answers: Answers): string {
  if (!adsOn(answers)) {
    return `import type { ReactNode } from "react";

/**
 * The ad tags (create-app 0.49), on every page of the (site) layout. Nothing:
 * ${answers.includeAds ? "this project has no public site to advertise (no --marketing, and it takes no money)" : "this project was generated with --no-ads"}. GENERATED in two
 * variants; \`create-app add ads\` writes the other where there is a public site.
 */
export function SiteAdTagsSlot(): ReactNode {
  return null;
}
`;
  }
  return `import type { ReactNode } from "react";
import { SiteAdTags } from "@/components/SiteAdTags";
import { env } from "@/env";

/**
 * The ad tags (create-app 0.49), on every page of the (site) layout: inert
 * until an ID is set in the environment (NEXT_PUBLIC_META_PIXEL_ID,
 * NEXT_PUBLIC_GOOGLE_TAG_ID, NEXT_PUBLIC_TIKTOK_PIXEL_ID,
 * NEXT_PUBLIC_PINTEREST_TAG_ID), and never on the pages src/ad-tags.ts names.
 * GENERATED in two variants; --no-ads writes the other.
 */
export function SiteAdTagsSlot(): ReactNode {
  return (
    <SiteAdTags
      meta={env.NEXT_PUBLIC_META_PIXEL_ID}
      google={env.NEXT_PUBLIC_GOOGLE_TAG_ID}
      tiktok={env.NEXT_PUBLIC_TIKTOK_PIXEL_ID}
      pinterest={env.NEXT_PUBLIC_PINTEREST_TAG_ID}
    />
  );
}
`;
}

/** src/components/PrivacyChoicesSlot.tsx, in EVERY project: the footer renders it. */
export function renderPrivacyChoicesSlot(answers: Answers): string {
  if (!adsOn(answers)) {
    return `import type { ReactNode } from "react";

/**
 * "Your privacy choices" in the footer (create-app 0.49). Nothing: this
 * project runs no ad tags. GENERATED in two variants.
 */
export function PrivacyChoicesSlot(): ReactNode {
  return null;
}
`;
  }
  return `import type { ReactNode } from "react";
import { PrivacyChoicesLink } from "${answers.scope}/analytics/ads";

/**
 * "Your privacy choices" in the footer of every public page (create-app 0.49,
 * playbook 10.6): opens analytics' own small dialog, where a visitor turns
 * the ad tags on or off. The choice lasts 400 days, Chrome's cap on any
 * cookie. /privacy-choices says the same on a page of its own. GENERATED in
 * two variants; --no-ads writes the other.
 *
${answers.includeAnalytics ? ` * countsVisits: this project counts visits without cookies (--analytics), so
 * the dialog says so.` : ` * No countsVisits: this project counts no visits (no --analytics), so the
 * dialog never claims it does.`}
 */
export function PrivacyChoicesSlot(): ReactNode {
  return <PrivacyChoicesLink privacyHref="/privacy"${answers.includeAnalytics ? " countsVisits" : ""} className="min-h-11 text-sm text-ink-muted hover:text-ink sm:min-h-0" />;
}
`;
}

export function renderPrivacyChoicesPage(answers: Answers): string {
  const counted = answers.includeAnalytics;
  return `import type { Metadata } from "next";
import Link from "next/link";
import { PrivacyChoicesLink } from "${answers.scope}/analytics/ads";
import { env } from "@/env";
import { metadataFor, SITE_NAME } from "@/seo";

export const metadata: Metadata = metadataFor({
  path: "/privacy-choices",
  title: "Your privacy choices",
  description: "Which ad tags this site can run, who they tell, and how to turn them off.",
});

/**
 * YOUR PRIVACY CHOICES (create-app 0.49): the ad tags this deployment can run,
 * named ONLY when their ID is set (src/env.ts), and the button that turns them
 * off. The footer's "Your privacy choices" opens the same choice as a dialog.
 *
 * The rules are the package's (${answers.scope}/analytics/ads), not this page's: in the US the tags are
 * on unless a visitor turns them off; everywhere else they're off until a
 * visitor allows them; never with Global Privacy Control or Do Not Track;
 * never on the pages src/ad-tags.ts names. Change those rules and this page
 * stops telling the truth: change both.
 */
const PLATFORMS: readonly { readonly name: string; readonly id: string | undefined }[] = [
  { name: "Meta (Facebook and Instagram)", id: env.NEXT_PUBLIC_META_PIXEL_ID },
  { name: "Google", id: env.NEXT_PUBLIC_GOOGLE_TAG_ID },
  { name: "TikTok", id: env.NEXT_PUBLIC_TIKTOK_PIXEL_ID },
  { name: "Pinterest", id: env.NEXT_PUBLIC_PINTEREST_TAG_ID },
];

export default function PrivacyChoicesPage() {
  const running = PLATFORMS.filter((platform) => platform.id).map((platform) => platform.name);
  return (
    <main className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-semibold tracking-tight text-ink">Your privacy choices</h1>
${counted ? `      <p className="mt-4 text-base leading-relaxed text-ink-muted">
        {SITE_NAME} counts visits without cookies, and that count never identifies you. Turning ad tags off doesn&rsquo;t change it.
      </p>
` : ""}      <h2 className="mt-8 text-xl font-semibold text-ink">Ad tags</h2>
      {running.length === 0 ? (
        <p className="mt-3 text-base leading-relaxed text-ink-muted">
          {SITE_NAME} runs no ad tags right now. If it starts to, they&rsquo;ll be named here, and the choice you make below already applies to them.
        </p>
      ) : (
        <>
          <p className="mt-3 text-base leading-relaxed text-ink-muted">
            With ad tags on, these platforms learn which ads led to a visit or a purchase here, and may use that to show you ads elsewhere:
          </p>
          <ul className="mt-3 list-disc pl-6 text-base text-ink">
            {running.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </>
      )}
      <h2 className="mt-8 text-xl font-semibold text-ink">Who gets them</h2>
      <ul className="mt-3 list-disc space-y-1 pl-6 text-base leading-relaxed text-ink-muted">
        <li>In the US, they&rsquo;re on unless you turn them off.</li>
        <li>Everywhere else, they&rsquo;re off until you allow them.</li>
        <li>Never when your browser sends Global Privacy Control or Do Not Track.</li>
        <li>Never on the sign-in, account, checkout or private-link pages.</li>
      </ul>
      <p className="mt-8">
        <PrivacyChoicesLink privacyHref="/privacy"${counted ? " countsVisits" : ""} className="min-h-11 text-base font-medium text-accent">
          Change your choice
        </PrivacyChoicesLink>
      </p>
      <p className="mt-6 text-sm text-ink-muted">
        Your choice is kept in this browser for 400 days. The <Link href="/privacy">privacy policy</Link> says what else {SITE_NAME} keeps.
      </p>
    </main>
  );
}
`;
}

export function renderAdTagsTest(): string {
  return `import { describe, expect, it } from "vitest";
import { adTagsOff } from "@/ad-tags";

/**
 * WHERE THE AD TAGS NEVER LOAD (create-app 0.49, playbook 10.4): the sign-in
 * and account screens, checkout's return pages, and every page reached by a
 * private link, whose address an ad pixel would send to the platform.
 */
describe("ad tags stay off", () => {
  it.each([
    "/sign-in",
    "/sign-up/verify",
    "/settings/billing",
    "/dashboard",
    "/app/estimates",
    "/account/billing/checkout/done",
    "/checkout/success",
    "/invite/abc123",
    "/welcome",
    "/quote/tok",
    "/visit/tok",
    "/invoice/9f8e7d",
    "/book/manage/A_VKxeQVXvbDmFeGZBOyHlzyX2WfTCZUvyA4o2QrYTc",
    "/store/thanks/cs_123",
    "/email-list/unsubscribe",
    "/t/acme",
    "/admin",
  ])("on %s", (path) => {
    expect(adTagsOff(path)).toBe(true);
  });

  it.each(["/", "/pricing", "/products", "/book", "/store", "/reviews", "/privacy", "/privacy-choices", "/invoices-guide", "/apples"])("NEGATIVE CONTROL: but run on %s", (path) => {
    expect(adTagsOff(path)).toBe(false);
  });
});
`;
}

// ---------------------------------------------------------------------------
// Printed QR codes
// ---------------------------------------------------------------------------

export function renderQrModule(answers: Answers): string {
  return `import { createQrShortLink } from "${answers.scope}/analytics/qr";

/**
 * PRINTED QR CODES (create-app 0.49, analytics 0.8): a code printed on a
 * flyer, a sign or a package encodes https://<this site>/q/<slug>, and
 * app/q/[slug]/route.ts sends the scan to the page named below, tagged
 * ?utm_source=qr&utm_medium=physical&utm_content=<slug> — so the visit counts
 * as "offline" (a printed code), not "direct", and the slug says which code
 * brought it.
 *
 * ADD A CODE BY ADDING A LINE: a slug (lower-case letters and digits in
 * hyphen-separated words) and the path on THIS site it opens. Print the code
 * only after the line is deployed. A slug that isn't listed opens the home
 * page, tagged the same way. Nothing here can send a scan to another site:
 * the slug is checked before it's looked up, and the path again after.
 */
export const QR_CODES: Readonly<Record<string, string>> = {
  // "spring-flyer": "/pricing",
};

/**
 * Codes ALREADY PRINTED before /q/ existed, that encode a plain path with no
 * tags ("/go", say): a visit landing on one with no referrer and no tags
 * counts as "offline" too.${answers.includeAnalytics ? " The visit counter reads this list (src/server/website.ts)." : " Read by the visit counter once --analytics is added."}
 * Leave it empty for new codes: they use /q/<slug>.
 */
export const PRINTED_QR_PATHS: readonly string[] = [];

/** Where a scan of /q/<slug> lands: always a path on this site, always tagged. */
export const qrShortLinkTarget = createQrShortLink({
  resolve: (slug) => (Object.prototype.hasOwnProperty.call(QR_CODES, slug) ? QR_CODES[slug] : null),
  fallbackPath: "/",
});
`;
}

export function renderQrRoute(): string {
  return `import { NextResponse } from "next/server";
import { qrShortLinkTarget } from "@/qr";

/**
 * /q/<slug>, a printed QR code's short link (create-app 0.49): a redirect to
 * the page src/qr.ts names for the slug, tagged so the scan counts as a
 * printed code. Never anywhere off this site.
 *
 * 307, NOT 308: a browser remembers a permanent redirect, and a code already
 * printed must follow the line you change in src/qr.ts next month. /q/ is out
 * of search (robots.txt) and out of the ad tags.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }): Promise<NextResponse> {
  const { slug } = await params;
  return NextResponse.redirect(new URL(qrShortLinkTarget(slug), request.url), 307);
}
`;
}

export function renderQrTest(answers: Answers): string {
  return `import { describe, expect, it } from "vitest";
import { isSameSitePath } from "${answers.scope}/analytics/qr";
import { PRINTED_QR_PATHS, QR_CODES, qrShortLinkTarget } from "@/qr";

/**
 * PRINTED QR CODES (create-app 0.49): every code you list opens a page on this
 * site, tagged with its own slug; anything else — an unknown slug or a hostile
 * one — opens the home page, tagged, and never another site.
 *
 * Each target is also resolved exactly the way app/q/[slug]/route.ts resolves
 * it (\`new URL(target, request.url)\`), because that parser, not this list, is
 * what the visitor's browser follows: it deletes a tab or a line break before
 * it reads the address, so "/\\t/evil.example" would land on evil.example.
 */
const SITE = "https://this-site.example";
const landsOnThisSite = (target: string) => new URL(target, \`\${SITE}/q/code\`).origin === SITE;

describe("printed QR codes", () => {
  it("every listed code opens its page on this site, tagged with its slug", () => {
    for (const [slug, path] of Object.entries(QR_CODES)) {
      expect(isSameSitePath(path), \`\${slug} -> \${path}\`).toBe(true);
      const target = qrShortLinkTarget(slug);
      expect(landsOnThisSite(target), slug).toBe(true);
      expect(target.startsWith(path.split("?")[0] ?? path), slug).toBe(true);
      expect(target, slug).toContain("utm_source=qr");
      expect(target, slug).toContain(\`utm_content=\${slug}\`);
    }
  });

  it("NEGATIVE CONTROL: an unknown or hostile slug opens the home page, never another site", () => {
    const hostile = ["//evil.example", "https://evil.example/x", "..%2f..%2fadmin", "../admin", "/\\t/evil.example", "a".repeat(5000), "no-such-code-is-listed-here"];
    for (const slug of hostile) {
      const target = qrShortLinkTarget(slug);
      expect(isSameSitePath(target), slug).toBe(true);
      expect(landsOnThisSite(target), slug).toBe(true);
      expect(target.startsWith("/?"), slug).toBe(true);
      expect(target, slug).toContain("utm_medium=physical");
    }
  });

  it("NEGATIVE CONTROL: a path with a tab or a line break in it is not a path on this site", () => {
    for (const path of ["/\\t/evil.example", "/\\n/evil.example", "/\\r/evil.example"]) {
      expect(landsOnThisSite(path), JSON.stringify(path)).toBe(false);
      expect(isSameSitePath(path), JSON.stringify(path)).toBe(false);
    }
  });

  it("codes printed before /q/ existed are paths on this site", () => {
    for (const path of PRINTED_QR_PATHS) expect(isSameSitePath(path), path).toBe(true);
  });
});
`;
}

// ---------------------------------------------------------------------------
// Email sign-ups
// ---------------------------------------------------------------------------

export function renderSignupsCopy(answers: Answers): string {
  const email = answers.includeEmail;
  return `/**
 * THE EMAIL LIST'S WORDS AND SETTINGS (create-app 0.49, ${answers.scope}/signups):
 * the one file to edit for the "join the list" form on the landing page.
 *
 * THE WORDS ARE PLACEHOLDERS, and they promise nothing this project doesn't
 * do — no "weekly tips", no free guide, no discount. Say what a person will
 * really get, once you really send it.
 */

/** Where a form sits, each its own \`source\` (the list's "where they signed up" column). */
export const SIGNUP_SOURCES = ["home"] as const;

export const SIGNUP_COPY = {
  heading: "Hear from us",
  body: "Leave your email address to hear from us now and then. You can unsubscribe at any time.",
  confirmation: "Thanks. You're on the list.",
  /** Under the button, with a link to the privacy policy. */
  privacyNote: "How we use your address:",
} as const;

/**
 * HOW MANY SIGN-UPS ONE VISITOR MAY SEND — BLANK ON PURPOSE, so there is no
 * cap until you choose one. With none, the honeypot field still stops the
 * simple bots, and nothing stops a script that tries hard: every row it adds
 * is a row on your list. Set it before you advertise the form, e.g.
 *
 *   export const SIGNUP_RATE_LIMIT = { limit: 5, windowMs: 60 * 60 * 1000 }; // five an hour from one address
 *
 * It counts in Upstash when UPSTASH_REDIS_REST_URL is set, else per server.
 */
export const SIGNUP_RATE_LIMIT: { readonly limit: number; readonly windowMs: number } | null = null;
${email ? `
/**
 * THE WELCOME EMAIL — OFF until you fill in both of these. A new address gets
 * one email (once a day at most, never to someone who unsubscribed), sent
 * after the visitor's answer, with a one-click unsubscribe and your postal
 * address in its footer. Only real links in \`resources\`: what you actually
 * promised on the form.
 *
 *   export const WELCOME_EMAIL = {
 *     subject: "Your guide",
 *     headline: "Here's the guide you asked for",
 *     intro: "Thanks for signing up. Here it is:",
 *     resources: [{ label: "The guide (PDF)", href: "https://example.com/guide.pdf" }],
 *   };
 */
export const WELCOME_EMAIL: {
  readonly subject: string;
  readonly headline: string;
  readonly intro: string;
  readonly resources: readonly { readonly label: string; readonly href: string }[];
  readonly signOff?: string;
} | null = null;

/** Your real mailing address, printed in every list email's footer (the US CAN-SPAM Act requires one). */
export const POSTAL_ADDRESS: string | null = null;
` : ""}`;
}

export function renderSignupsGlue(answers: Answers): string {
  const scope = answers.scope;
  const email = answers.includeEmail;
  const imports = [
    `import { after } from "next/server";`,
    `import {`,
    `  createSignups,`,
    `  createUnsubscribeHandlers,`,
    ...(email ? [`  isSuppressed,`, `  signUnsubscribeToken,`] : []),
    `  type SignupRateLimitDecision,`,
    `  type SignupRateLimitInfo,`,
    `  type UnsubscribeHandlers,`,
    `} from "${scope}/signups";`,
    `import { defineSignupTables } from "${scope}/signups/schema";`,
    ...(email ? [`import { createEmailSender } from "${scope}/email";`, `import { renderLeadMagnetEmail } from "${scope}/email/emails";`] : []),
    `import { db } from "@/db";`,
    `import { env } from "@/env";`,
    `import { log } from "@/server/logger";`,
    `import { limiter } from "@/server/rate-limit";`,
    ...(email ? [`import { SITE_NAME } from "@/seo";`] : []),
    `import { ${email ? "POSTAL_ADDRESS, SIGNUP_RATE_LIMIT, SIGNUP_SOURCES, WELCOME_EMAIL" : "SIGNUP_RATE_LIMIT, SIGNUP_SOURCES"} } from "@/signups";`,
  ];
  return `${imports.join("\n")}

/**
 * THE EMAIL LIST (create-app 0.49, ${scope}/signups): the visitors who joined
 * it from the landing page's form, and the addresses that must never be
 * written to again — two tables, kept apart on purpose, so a form can never
 * switch a suppression back off.
 *
 * Everything a visitor can see answers the same way for a new address, one
 * already on the list, one that unsubscribed and a bot that filled the hidden
 * field, so the form never tells anyone who is on the list. Errors are
 * logged by name, database code and the address's domain only, never the
 * address.
 */
export const signupTables = defineSignupTables();

/** The settings' rate limit (src/signups.ts), blank on purpose until set: then counted per visitor address. */
async function rateLimit(info: SignupRateLimitInfo): Promise<SignupRateLimitDecision> {
  if (SIGNUP_RATE_LIMIT === null) return { ok: true };
  const result = await limiter.limit({ key: \`signups:\${info.source}:\${info.ip ?? "unknown"}\`, policy: SIGNUP_RATE_LIMIT });
  if (result.allowed) return { ok: true };
  return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((result.resetAt.getTime() - Date.now()) / 1000)) };
}
${email ? `
/**
 * THE MAILER FOR LIST EMAIL. Every message it sends as \`category: "bulk"\`
 * asks the suppression list first and skips an address that unsubscribed,
 * bounced or complained (a "suppressed" skip, no network call). Send your
 * newsletters through this one, never the transactional sender, and with
 * \`listEmailHeaders(email)\` on each, so every list email has a one-click
 * unsubscribe.
 */
export const listMailer = createEmailSender({
  apiKey: env.RESEND_API_KEY,
  from: env.EMAIL_FROM ?? "list@example.invalid",
  replyTo: env.EMAIL_REPLY_TO,
  isSuppressed: (address) => isSuppressed(db, signupTables, address),
});

/** The one-click unsubscribe link for one address, or null until SIGNUPS_UNSUBSCRIBE_SECRET and the site's address are set. */
export function unsubscribeUrlFor(address: string): string | null {
  const secret = env.SIGNUPS_UNSUBSCRIBE_SECRET;
  if (!secret || !env.NEXT_PUBLIC_APP_URL) return null;
  const url = new URL("/api/signups/v1/unsubscribe", env.NEXT_PUBLIC_APP_URL);
  url.searchParams.set("t", signUnsubscribeToken(secret, address));
  return url.toString();
}

/** The welcome email (src/signups.ts), when both it and the postal address are filled in. */
async function sendWelcome(input: { readonly email: string }): Promise<void> {
  if (WELCOME_EMAIL === null || POSTAL_ADDRESS === null) return;
  const unsubscribeUrl = unsubscribeUrlFor(input.email);
  if (unsubscribeUrl === null) {
    log.warn({ feature: "signups" }, "signups: no welcome email: set SIGNUPS_UNSUBSCRIBE_SECRET and NEXT_PUBLIC_APP_URL");
    return;
  }
  const rendered = renderLeadMagnetEmail({ ...WELCOME_EMAIL, productName: SITE_NAME, postalAddress: POSTAL_ADDRESS, unsubscribeUrl });
  const outcome = await listMailer.send({
    to: input.email,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    headers: rendered.headers,
    category: "bulk",
    template: "signups-welcome",
  });
  // By the error's name only: a provider's message can carry the address.
  if (outcome.status === "failed") log.warn({ feature: "signups", error: outcome.error.name }, "signups: the welcome email failed");
}
` : ""}
/** The form's server function: zod, the honeypot, the allowed sources, the rate limit, one atomic write. */
export const signups = createSignups({
  db,
  tables: signupTables,
  sources: SIGNUP_SOURCES,
  rateLimit,${email ? `
  sendWelcome,` : ""}
  // The welcome email (and any event) runs after the visitor has their answer.
  afterResponse: after,
  onError: (info) => log.warn({ signups: info }, "signups: a step failed"),
});

/**
 * The unsubscribe link's handlers (/api/signups/v1/unsubscribe): a mail app's
 * one-click POST (RFC 8058) unsubscribes at once; a browser's GET goes to the
 * confirm page (/email-list/unsubscribe), because link scanners open every
 * link in an email. Null until SIGNUPS_UNSUBSCRIBE_SECRET is set (a deployment
 * refuses to start without it).
 */
export function unsubscribeHandlers(): UnsubscribeHandlers | null {
  const secret = env.SIGNUPS_UNSUBSCRIBE_SECRET;
  if (!secret) return null;
  return createUnsubscribeHandlers({
    db,
    tables: signupTables,
    secret,
    confirmPage: "/email-list/unsubscribe",
    onError: (error, context) => log.error({ err: error, feature: "signups", ...context }, "signups: the unsubscribe link failed"),
  });
}
`;
}

export function renderSignupAction(answers: Answers): string {
  return `"use server";

import { headers } from "next/headers";
import { clientIpFromHeaders } from "${answers.scope}/observability/request";
import type { SignupResult } from "${answers.scope}/signups";
import { recordConversion } from "@/server/conversions";
import { signups } from "@/server/signups";

/**
 * The landing page's "join the list" form (create-app 0.49). The same answer
 * for a new address, one already on the list, one that unsubscribed and a
 * bot that filled the hidden field: the form never tells anyone who is on it.
 * A real sign-up is marked on the visitor's visit, the first-party record
 * (src/server/conversions.ts${answers.includeAnalytics ? "" : ", nothing without --analytics"}); the ad platforms hear of it from the
 * browser (src/components/marketing/HomeSignup.tsx), with the visitor's choice.
 */
export async function joinListFromHome(input: { readonly email: string; readonly website: string }): Promise<SignupResult> {
  const request = await headers();
  const result = await signups.signUp({ email: input.email, website: input.website, source: "home", sourcePath: "/" }, { ip: clientIpFromHeaders(request) });
  if (result.ok && input.website.trim() === "") await recordConversion("Joined the email list", { userId: null });
  return result;
}
`;
}

export function renderHomeSignup(answers: Answers): string {
  const ads = adsOn(answers);
  return `"use client";

import Link from "next/link";
${ads ? `import { useState } from "react";\nimport { AdConversion } from "${answers.scope}/analytics/ads";\n` : ""}import { SignupForm } from "${answers.scope}/signups/ui";
import { joinListFromHome } from "@/server/signup-action";
import { SIGNUP_COPY } from "@/signups";

/**
 * The landing page's "join the list" form (create-app 0.49), the package's
 * <SignupForm>: the honeypot out of sight and out of the tab order, every
 * answer in a polite live region with focus following it, 44px controls, no
 * browser dialogs. Its words are src/signups.ts's.${ads ? `
 *
 * AND THE AD CONVERSION, beside the first-party one the action records: a
 * "lead" for each real sign-up, sent once to each ad platform whose ID is
 * set, with the visitor's choice (src/components/SiteAdTags.tsx). Never for a
 * bot that filled the hidden field.` : ""}
 */
export function HomeSignup() {${ads ? `
  const [leadId, setLeadId] = useState<string | null>(null);
  const action = async (input: { readonly email: string; readonly website: string }) => {
    const result = await joinListFromHome(input);
    if (result.ok && input.website.trim() === "") setLeadId(crypto.randomUUID());
    return result;
  };` : `
  const action = joinListFromHome;`}
  return (
    <div className="max-w-xl">
      <SignupForm
        source="home"
        sourcePath="/"
        action={action}
        headingLevel="h2"
        copy={{
          heading: SIGNUP_COPY.heading,
          body: SIGNUP_COPY.body,
          confirmation: SIGNUP_COPY.confirmation,
          privacyNote: (
            <>
              {SIGNUP_COPY.privacyNote} <Link href="/privacy">privacy policy</Link>.
            </>
          ),
        }}
      />${ads ? `
      {leadId ? <AdConversion kind="lead" eventId={leadId} /> : null}` : ""}
    </div>
  );
}
`;
}

/** src/components/marketing/SignupSlot.tsx, in every marketing project: the landing page renders it. */
export function renderSignupSlot(answers: Answers): string {
  if (!answers.includeSignups) {
    return `import type { ReactNode } from "react";

/**
 * The landing page's "join the list" form (create-app 0.49). Nothing: this
 * project was generated without email sign-ups (--signups). GENERATED in two
 * variants; \`create-app add signups\` writes the other.
 */
export function SignupSlot(): ReactNode {
  return null;
}
`;
  }
  return `import { HomeSignup } from "@/components/marketing/HomeSignup";
import { Section } from "@/components/marketing/Section";

/**
 * The landing page's "join the list" form (create-app 0.49): its words in
 * src/signups.ts, the list at /admin/email-list. GENERATED in two variants.
 */
export function SignupSlot() {
  return (
    <Section id="join" label="Join the email list" tone="accent">
      <HomeSignup />
    </Section>
  );
}
`;
}

export function renderSignupsRoute(): string {
  return `import { unsubscribeHandlers } from "@/server/signups";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * THE EMAIL LIST'S UNSUBSCRIBE LINK (create-app 0.49): /api/signups/v1/unsubscribe?t=…
 *
 *   POST  a mail app's one-click unsubscribe (RFC 8058): done at once, 204-style answer
 *   GET   a person opening the link: sent to /email-list/unsubscribe to confirm
 *
 * 503 until SIGNUPS_UNSUBSCRIBE_SECRET is set: no link can be read without it.
 */
async function handle(req: Request): Promise<Response> {
  const handlers = unsubscribeHandlers();
  if (handlers === null) {
    return new Response("Unsubscribe links aren't set up on this site yet.", {
      status: 503,
      headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
    });
  }
  return handlers.handle(req);
}

export const GET = handle;
export const POST = handle;
`;
}

export function renderUnsubscribeConfirmPage(answers: Answers): string {
  return `import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { readUnsubscribeToken, suppress } from "${answers.scope}/signups";
import { buttonClass } from "@/components/ui";
import { db } from "@/db";
import { env } from "@/env";
import { signupTables } from "@/server/signups";
import { SITE_NAME } from "@/seo";

export const metadata: Metadata = { title: "Unsubscribe", robots: { index: false, follow: false } };

/**
 * WHERE AN EMAIL'S UNSUBSCRIBE LINK OPENS IN A BROWSER (create-app 0.49): one
 * button, because opening a link never unsubscribes anyone (a mail scanner
 * opens every link). A mail app's one-click unsubscribe never comes here: it
 * POSTs to /api/signups/v1/unsubscribe and is done at once.
 *
 * The address shown is the one the signed link was made for, and nobody
 * else's. Out of search and out of the ad tags: the address carries the key.
 */
async function unsubscribe(formData: FormData): Promise<void> {
  "use server";
  const token = String(formData.get("t") ?? "");
  const secret = env.SIGNUPS_UNSUBSCRIBE_SECRET;
  const read = secret ? readUnsubscribeToken(secret, token) : null;
  if (read === null) redirect("/email-list/unsubscribe");
  await suppress(db, signupTables, read.email, { reason: "unsubscribed", method: "link" });
  redirect("/email-list/unsubscribe?done=1");
}

export default async function UnsubscribePage({ searchParams }: { readonly searchParams: Promise<{ readonly t?: string; readonly done?: string }> }) {
  const params = await searchParams;
  const secret = env.SIGNUPS_UNSUBSCRIBE_SECRET;
  const read = secret && params.t ? readUnsubscribeToken(secret, params.t) : null;
  return (
    <main className="mx-auto max-w-xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-semibold tracking-tight text-ink">Unsubscribe</h1>
      {params.done ? (
        <p role="status" className="mt-4 text-base leading-relaxed text-ink-muted">
          Done. {SITE_NAME} won&rsquo;t send you list emails again.
        </p>
      ) : read === null ? (
        <p className="mt-4 text-base leading-relaxed text-ink-muted">
          This link isn&rsquo;t complete, or it has expired. Use the unsubscribe link in the most recent email you got from {SITE_NAME}.
        </p>
      ) : (
        <form action={unsubscribe} className="mt-4">
          <p className="text-base leading-relaxed text-ink-muted">
            Stop list emails from {SITE_NAME} to <strong className="text-ink">{read.email}</strong>?
          </p>
          <input type="hidden" name="t" value={params.t} />
          <button type="submit" className={\`mt-6 min-h-11 \${buttonClass("primary")}\`}>
            Unsubscribe
          </button>
        </form>
      )}
      <p className="mt-8 text-sm text-ink-muted">
        <Link href="/">Back to {SITE_NAME}</Link>
      </p>
    </main>
  );
}
`;
}

export function renderEmailListActions(answers: Answers): string {
  return `"use server";

import { exportSubscribersCsv, listSubscribers, signupStats } from "${answers.scope}/signups/admin";
import { db } from "@/db";
import { currentPrincipal } from "@/server/auth";
import { loadStaffPermissions } from "@/server/permissions";
import { signupTables } from "@/server/signups";

/**
 * THE EMAIL LIST'S ADMIN CALLS (create-app 0.49), for /admin/email-list's
 * panel: the count, one page of the list, and the CSV export. Each asks the
 * staff key on every call (a server action is an endpoint): staff.signups.view
 * to read, staff.signups.export to download every address.
 */
async function requireStaffKey(key: "staff.signups.view" | "staff.signups.export"): Promise<void> {
  const principal = await currentPrincipal();
  const can = principal ? await loadStaffPermissions({ principal }) : null;
  if (!can?.can(key)) throw new Error("You don't have permission to do that.");
}

export async function emailListStats() {
  await requireStaffKey("staff.signups.view");
  return signupStats(db, signupTables);
}

export async function emailListPage(input: { readonly search?: string; readonly source?: string; readonly page?: number }) {
  await requireStaffKey("staff.signups.view");
  const result = await listSubscribers(db, signupTables, {
    ...(input.search ? { search: input.search.slice(0, 200) } : {}),
    ...(input.source ? { source: input.source.slice(0, 64) } : {}),
    page: Math.max(1, Math.floor(input.page ?? 1)),
  });
  return {
    rows: result.rows.map((row) => ({
      id: row.id,
      email: row.email,
      source: row.source,
      createdAt: row.createdAt.toISOString(),
      suppressed: row.suppressed,
    })),
    total: result.total,
    pages: result.pages,
  };
}

export async function emailListCsv(input: { readonly search?: string; readonly source?: string }): Promise<string> {
  await requireStaffKey("staff.signups.export");
  return exportSubscribersCsv(db, signupTables, {
    ...(input.search ? { search: input.search.slice(0, 200) } : {}),
    ...(input.source ? { source: input.source.slice(0, 64) } : {}),
  });
}
`;
}

export function renderEmailListPanel(answers: Answers): string {
  return `"use client";

import { SubscribersAdminPanel, type SubscribersAdminTransport } from "${answers.scope}/signups/ui";
import { emailListCsv, emailListPage, emailListStats } from "@/server/email-list-admin";

/** The package's list screen over this project's server actions (src/server/email-list-admin.ts). */
const transport: SubscribersAdminTransport = {
  stats: () => emailListStats(),
  list: (input) => emailListPage(input),
  exportCsv: (input) => emailListCsv(input),
};

export function EmailListPanel() {
  return <SubscribersAdminPanel transport={transport} />;
}
`;
}

export function renderEmailListAdminPage(answers: Answers): string {
  return `import { isDbConfigured } from "${answers.scope}/db";
import { EmailListPanel } from "@/components/admin/EmailListPanel";
import { EmptyState, Notice, PageHeader } from "@/components/ui";
import { db } from "@/db";
import { currentPrincipal } from "@/server/auth";
import { loadStaffPermissions } from "@/server/permissions";

export const dynamic = "force-dynamic";

/**
 * THE EMAIL LIST (create-app 0.49): how many joined, from where, how many can
 * still be written to, the list itself and its CSV export. The words on the
 * form are src/signups.ts's. Unsubscribed addresses stay on the list, marked,
 * and are never written to again.
 */
export default async function EmailListPage() {
  if (!isDbConfigured(db)) {
    return (
      <>
        <PageHeader title="Email list" />
        <EmptyState title="No database yet">
          The email list is kept in this site&rsquo;s own database. Set DATABASE_URL and run the migrations.
        </EmptyState>
      </>
    );
  }
  const principal = await currentPrincipal();
  const can = principal ? await loadStaffPermissions({ principal }) : null;
  if (!can?.can("staff.signups.view")) {
    return (
      <>
        <PageHeader title="Email list" />
        <Notice tone="warn">You don&rsquo;t have permission to see the email list.</Notice>
      </>
    );
  }
  return (
    <>
      <PageHeader title="Email list" description="Everyone who joined the list from the site's forms. Unsubscribed addresses are kept, marked, and never written to again." />
      <EmailListPanel />
    </>
  );
}
`;
}

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------

export function renderReviewsCopy(answers: Answers): string {
  return `/**
 * THE REVIEWS' WORDS AND SETTINGS (create-app 0.49, ${answers.scope}/reviews): the one
 * file to edit for /reviews, the landing page's quotes and the pricing page's.
 */

export const REVIEW_FORM_COPY = {
  heading: "Leave a review",
  body: "Tell other people what it was like. A person reads every review before it appears on this site.",
  confirmation: "Thanks. Your review appears here once someone has read it.",
} as const;

/** The landing page's strip of quotes: shown only once two real reviews are approved. */
export const REVIEW_STRIP_COPY = {
  eyebrow: "Reviews",
  heading: "In their words.",
} as const;

/**
 * HOW MANY REVIEWS ONE VISITOR MAY SEND — BLANK ON PURPOSE, so there is no cap
 * until you choose one. Every review waits for a person's approval, so a
 * flood can't reach the page, only the queue. Set it before you ask for
 * reviews in public, e.g.
 *
 *   export const REVIEW_RATE_LIMIT = { limit: 3, windowMs: 24 * 60 * 60 * 1000 }; // three a day from one address
 */
export const REVIEW_RATE_LIMIT: { readonly limit: number; readonly windowMs: number } | null = null;
`;
}

export function renderReviewsGlue(answers: Answers): string {
  const scope = answers.scope;
  return `import { isDbConfigured } from "${scope}/db";
import { productReviewJsonLd, type AggregateRatingJsonLd, type ReviewQuote, type ReviewsPermission } from "${scope}/reviews";
import {
  createReviewsAdminHandlers,
  createReviewsPublicHandlers,
  listReviewQuotes,
  listReviews,
  type ReviewRateLimitDecision,
  type ReviewRateLimitInfo,
} from "${scope}/reviews/server";
import { db } from "@/db";
import { REVIEW_RATE_LIMIT } from "@/reviews";
import { log } from "@/server/logger";
import { limiter } from "@/server/rate-limit";
import { authorizeStaffFor } from "@/server/staff-access";

/**
 * THIS SITE'S OWN REVIEWS (create-app 0.49, ${scope}/reviews): what customers
 * say about this business, collected at /reviews, approved (or not) by staff
 * at /admin/reviews, and quoted on the landing and pricing pages. Every new
 * review lands "pending"; nothing reaches a page until a person approves it.
 * Quotes and ratings come only from approved, real (not test) reviews, and
 * nothing is shown below two.${answers.tenantNoun !== "none" ? `
 *
 * The site's own, not each company's: a company's reviews of its own
 * customers are a later release.` : ""}
 */
export const SITE_REVIEWS = "site";

/** The staff keys the moderation screen is checked against. */
export const REVIEWS_STAFF_KEYS: Readonly<Record<ReviewsPermission, string>> = {
  "reviews.view": "staff.reviews.view",
  "reviews.manage": "staff.reviews.manage",
};

/** The settings' rate limit (src/reviews.ts), blank on purpose until set: then counted per visitor address. */
async function rateLimit(info: ReviewRateLimitInfo): Promise<ReviewRateLimitDecision> {
  if (REVIEW_RATE_LIMIT === null) return { ok: true };
  const result = await limiter.limit({ key: \`reviews:\${info.ip ?? "unknown"}\`, policy: REVIEW_RATE_LIMIT });
  if (result.allowed) return { ok: true };
  return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((result.resetAt.getTime() - Date.now()) / 1000)) };
}

/** The review form's endpoint (/api/reviews/v1/submit): validated, the honeypot, the rate limit, always pending. */
export function buildReviewsPublicHandlers() {
  return createReviewsPublicHandlers({
    db,
    tenantId: SITE_REVIEWS,
    rateLimit,
    onError: (info) => log.warn({ reviews: info }, "reviews: a review couldn't be saved"),
  });
}

/** The moderation screen's routes (/api/admin/reviews/v1/…), on the staff ladder, asked on every call. */
export function buildReviewsAdminHandlers() {
  return createReviewsAdminHandlers({
    db,
    tenantId: SITE_REVIEWS,
    authorize: authorizeStaffFor(REVIEWS_STAFF_KEYS, "Sign in to moderate reviews."),
    onError: (error, context) => log.error({ err: error, ...context }, "reviews: a moderation step failed"),
  });
}

/** Up to three short quotes from approved reviews, or none below two. Never throws: a page with no database shows none. */
export async function siteReviewQuotes(): Promise<readonly ReviewQuote[]> {
  if (!isDbConfigured(db)) return [];
  try {
    return await listReviewQuotes(db, SITE_REVIEWS, { limit: 3 });
  } catch (error) {
    log.warn({ err: error, feature: "reviews" }, "reviews: the quotes couldn't be read");
    return [];
  }
}

/**
 * The rating a Product's JSON-LD may carry: from this site's approved, real
 * reviews only, and none at all until there is one. Never invented, never a
 * placeholder.
 */
export async function siteReviewRating(): Promise<AggregateRatingJsonLd | undefined> {
  if (!isDbConfigured(db)) return undefined;
  try {
    const { reviews } = await listReviews(db, SITE_REVIEWS, { status: "approved", limit: 200 });
    return productReviewJsonLd(reviews).aggregateRating;
  } catch (error) {
    log.warn({ err: error, feature: "reviews" }, "reviews: the rating couldn't be read");
    return undefined;
  }
}
`;
}

export function renderReviewsPublicRoute(): string {
  return `import { buildReviewsPublicHandlers } from "@/server/reviews";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * THE REVIEW FORM'S ENDPOINT (create-app 0.49): /reviews posts to
 * /api/reviews/v1/submit. Every review is saved "pending"; a bot that fills
 * the hidden field gets the same answer and nothing is saved. Never
 * cross-site.
 */
const { handle } = buildReviewsPublicHandlers();

export const POST = handle;
`;
}

export function renderReviewsAdminRoute(): string {
  return `import { buildReviewsAdminHandlers } from "@/server/reviews";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * THIS SITE'S REVIEWS, for its staff (create-app 0.49): /admin/reviews calls
 * /api/admin/reviews/v1/… — list, approve, reject, hide, feature. On the staff
 * ladder (staff.reviews.view to read, staff.reviews.manage to decide), asked
 * on every call. Never cross-site.
 */
const { handle } = buildReviewsAdminHandlers();

export const GET = handle;
export const POST = handle;
`;
}

export function renderReviewsPage(answers: Answers): string {
  return `import type { Metadata } from "next";
import { HomeReviewQuotes } from "${answers.scope}/reviews/ui";
import { ReviewForm } from "${answers.scope}/reviews/review-form";
import { REVIEW_FORM_COPY, REVIEW_STRIP_COPY } from "@/reviews";
import { siteReviewQuotes } from "@/server/reviews";
import { metadataFor, SITE_NAME } from "@/seo";

export const metadata: Metadata = metadataFor({
  path: "/reviews",
  title: "Reviews",
  description: "What customers say, and where to leave a review. A person reads every review before it appears.",
});

/** Reads the approved reviews on every request: a review approved a minute ago shows. */
export const dynamic = "force-dynamic";

/**
 * REVIEWS (create-app 0.49): the approved quotes (none below two, never a
 * made-up one) and the form, which posts to /api/reviews/v1/submit. Every
 * review waits for a person at /admin/reviews. The words are src/reviews.ts's.
 */
export default async function ReviewsPage() {
  const quotes = await siteReviewQuotes();
  return (
    <main className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-semibold tracking-tight text-ink">Reviews of {SITE_NAME}</h1>
      <HomeReviewQuotes quotes={quotes} eyebrow={REVIEW_STRIP_COPY.eyebrow} heading={REVIEW_STRIP_COPY.heading} />
      <div className="mt-10 max-w-xl">
        <ReviewForm baseUrl="/api/reviews" headingLevel="h2" copy={REVIEW_FORM_COPY} />
      </div>
    </main>
  );
}
`;
}

export function renderReviewsSection(answers: Answers): string {
  return `"use client";

import { useMemo } from "react";
import { createReviewsModerationTransport, ReviewsModeration } from "${answers.scope}/reviews/moderation";

/** The package's moderation screen, talking to this site's routes (/api/admin/reviews). */
export function ReviewsSection(props: { readonly baseUrl: string }) {
  const transport = useMemo(() => createReviewsModerationTransport({ baseUrl: props.baseUrl }), [props.baseUrl]);
  return <ReviewsModeration transport={transport} headingLevel="none" />;
}
`;
}

export function renderReviewsAdminPage(answers: Answers): string {
  return `import { isDbConfigured } from "${answers.scope}/db";
import { ReviewsSection } from "@/components/admin/ReviewsSection";
import { EmptyState, Notice, PageHeader } from "@/components/ui";
import { db } from "@/db";
import { currentPrincipal } from "@/server/auth";
import { loadStaffPermissions } from "@/server/permissions";

export const dynamic = "force-dynamic";

/**
 * THIS SITE'S REVIEWS (create-app 0.49): every review lands here pending.
 * Approve it to show it on /reviews, the landing page and the pricing page;
 * reject it with a reason; hide one already shown; feature the best. A test
 * review is always marked TEST and never counted.
 */
export default async function ReviewsAdminPage() {
  if (!isDbConfigured(db)) {
    return (
      <>
        <PageHeader title="Reviews" />
        <EmptyState title="No database yet">
          Reviews are kept in this site&rsquo;s own database. Set DATABASE_URL and run the migrations.
        </EmptyState>
      </>
    );
  }
  const principal = await currentPrincipal();
  const can = principal ? await loadStaffPermissions({ principal }) : null;
  if (!can?.can("staff.reviews.view")) {
    return (
      <>
        <PageHeader title="Reviews" />
        <Notice tone="warn">You don&rsquo;t have permission to see this site&rsquo;s reviews.</Notice>
      </>
    );
  }
  return (
    <>
      <PageHeader title="Reviews" description="Approve a review to show it on the site. Nothing shows until a person approves it." />
      <ReviewsSection baseUrl="/api/admin/reviews" />
    </>
  );
}
`;
}

/** src/components/marketing/ReviewsSlot.tsx, in every marketing project: the landing page renders it. */
export function renderReviewsSlot(answers: Answers): string {
  if (!answers.includeReviews) {
    return `import type { ReactNode } from "react";

/**
 * The landing page's review quotes (create-app 0.49). Nothing: this project
 * was generated without reviews (--reviews). GENERATED in two variants;
 * \`create-app add reviews\` writes the other.
 */
export function ReviewsSlot(): ReactNode {
  return null;
}
`;
  }
  return `import { hasEnoughQuotes } from "${answers.scope}/reviews";
import { HomeReviewQuotes } from "${answers.scope}/reviews/ui";
import { Section } from "@/components/marketing/Section";
import { REVIEW_STRIP_COPY } from "@/reviews";
import { siteReviewQuotes } from "@/server/reviews";

/**
 * The landing page's review quotes (create-app 0.49): up to three, from
 * approved real reviews — and NOTHING AT ALL below two, not even the section,
 * never a placeholder. GENERATED in two variants.
 */
export async function ReviewsSlot() {
  const quotes = await siteReviewQuotes();
  if (!hasEnoughQuotes(quotes)) return null;
  return (
    <Section label="Reviews">
      <HomeReviewQuotes quotes={quotes} eyebrow={REVIEW_STRIP_COPY.eyebrow} heading={REVIEW_STRIP_COPY.heading} reviewsHref="/reviews" />
    </Section>
  );
}
`;
}

/** src/components/marketing/pricing/InlineReviewSlot.tsx, with a pricing page: one quote near its buttons. */
export function renderInlineReviewSlot(answers: Answers): string {
  if (!answers.includeReviews) {
    return `import type { ReactNode } from "react";

/**
 * One review quote beside the pricing page's buttons (create-app 0.49).
 * Nothing: this project was generated without reviews. GENERATED in two
 * variants.
 */
export function InlineReviewSlot(): ReactNode {
  return null;
}
`;
  }
  return `import { InlineReviewQuote } from "${answers.scope}/reviews/ui";
import { siteReviewQuotes } from "@/server/reviews";

/**
 * One review quote beside the pricing page's buttons (create-app 0.49): from
 * an approved real review, and nothing below two. GENERATED in two variants.
 */
export async function InlineReviewSlot() {
  const quotes = await siteReviewQuotes();
  return <InlineReviewQuote quotes={quotes} reviewsHref="/reviews" />;
}
`;
}

/** src/components/marketing/pricing/PricingJsonLd.tsx, with a pricing page. */
export function renderPricingJsonLd(answers: Answers): string {
  if (!answers.includeSeo) {
    return `import type { ReactNode } from "react";

/**
 * The pricing page's Product JSON-LD (create-app 0.49). Nothing: it is built
 * by ${answers.scope}/seo, which this project doesn't install (--seo). GENERATED
 * in two variants; \`create-app add seo\` writes the other.
 */
export function PricingJsonLd(_props: { readonly currency: string }): ReactNode {
  return null;
}
`;
  }
  const reviews = answers.includeReviews;
  return `import { graph, pricingPlanProduct, type JsonLdNode } from "${answers.scope}/seo";
import { JsonLd } from "${answers.scope}/seo/react";
import { plans } from "@/plans";
import { SHARE_IMAGE, site } from "@/seo";${reviews ? `\nimport { siteReviewRating } from "@/server/reviews";` : ""}

/**
 * THE PRICING PAGE'S PRODUCT JSON-LD (create-app 0.49, ${answers.scope}/seo's
 * \`pricingPlanProduct\`): one Product per plan and cadence ON SALE, from
 * src/plans.ts — the same record the page draws, so the structured data and
 * the page can't disagree — in the currency the page shows. The plan's key is
 * its sku, never a barcode; the image is the site's share card (software has
 * no product photo, and Google requires one beside an offer).${reviews ? `
 *
 * RATED ONLY FROM REAL REVIEWS: an aggregateRating appears once this site has
 * an approved, real review (src/server/reviews.ts), and never before.` : `
 *
 * No rating: a Product's aggregateRating must come from real reviews, and
 * this project collects none (--reviews adds them).`}
 */
function decimalsOf(currency: string): number {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

export async function PricingJsonLd({ currency }: { readonly currency: string }) {${reviews ? `
  const aggregateRating = await siteReviewRating();` : ""}
  const onSale = new Set(plans.tiers.filter((tier) => tier.isActive && tier.onSale === true).map((tier) => tier.key));
  const scale = 10 ** decimalsOf(currency);
  const nodes: JsonLdNode[] = [];
  for (const row of plans.rows) {
    if (!onSale.has(row.tierKey) || row.currency !== currency) continue;
    const node = pricingPlanProduct(site, {
      path: "/pricing",
      name: row.name,
      ...(row.description ? { description: row.description } : {}),
      price: Number(row.priceMinor) / scale,
      currency: row.currency.toUpperCase(),
      ...(row.interval === "month" ? { cadence: "monthly" as const } : row.interval === "year" ? { cadence: "yearly" as const } : {}),
      image: SHARE_IMAGE.url,
      sku: row.tierKey,${reviews ? `
      ...(aggregateRating ? { aggregateRating } : {}),` : ""}
    });
    if (node !== null) nodes.push(node);
  }
  if (nodes.length === 0) return null;
  return <JsonLd data={graph(nodes)} />;
}
`;
}

// ---------------------------------------------------------------------------
// IndexNow, from the admin panel
// ---------------------------------------------------------------------------

export function renderIndexNowAction(answers: Answers): string {
  return `"use server";

import { indexNowSubmitAllHandler, type IndexNowAdminResult } from "${answers.scope}/seo";
import { env } from "@/env";
import { currentPrincipal } from "@/server/auth";
import { loadStaffPermissions } from "@/server/permissions";
import { site } from "@/seo";

/**
 * SEND EVERY SITEMAP PAGE TO INDEXNOW (create-app 0.49): Bing, Yandex and the
 * other IndexNow engines hear about every page the LIVE sitemap lists. The
 * key file must be live first (/indexnow-key.txt, from INDEXNOW_KEY), and a
 * deployment that isn't production sends nothing (its sitemap is empty and
 * it isn't indexable). Google doesn't take part; it reads the sitemap.
 *
 * By hand, after a launch or a batch of new pages: engines throttle a site
 * that submits too often. Staff with staff.indexnow.send only, asked on every
 * call. Never throws: the answer is a sentence for the screen.
 */
export async function sendSitemapToIndexNow(input: { readonly dryRun: boolean }): Promise<IndexNowAdminResult> {
  const dryRun = input.dryRun !== false;
  const principal = await currentPrincipal();
  const can = principal ? await loadStaffPermissions({ principal }) : null;
  if (!can?.can("staff.indexnow.send")) return { ok: false, message: "You don't have permission to do that.", submitted: 0, dryRun };
  if (!env.INDEXNOW_KEY) return { ok: false, message: "Set INDEXNOW_KEY on this deployment first (any 8 to 128 letters, digits or dashes).", submitted: 0, dryRun };
  return indexNowSubmitAllHandler(site, { key: env.INDEXNOW_KEY, keyLocation: "/indexnow-key.txt", dryRun });
}
`;
}

export function renderIndexNowButton(): string {
  return `"use client";

import { useRef, useState } from "react";
import { buttonClass } from "@/components/ui";
import { sendSitemapToIndexNow } from "@/server/indexnow-actions";

/**
 * "Send every sitemap page to IndexNow" (create-app 0.49): a dry run first
 * (how many pages, nothing sent), then the real send behind a confirm step on
 * the page itself — never a browser dialog. The answer is read out in a
 * polite live region.
 */
export function IndexNowButton() {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const status = useRef<HTMLParagraphElement>(null);

  const run = async (dryRun: boolean) => {
    setBusy(true);
    setConfirming(false);
    try {
      const result = await sendSitemapToIndexNow({ dryRun });
      setMessage(result.message);
    } catch {
      setMessage("That didn't go through. Try again in a moment.");
    } finally {
      setBusy(false);
      status.current?.focus();
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={\`min-h-11 \${buttonClass("secondary")}\`} disabled={busy} onClick={() => void run(true)}>
          Check what would be sent
        </button>
        {confirming ? (
          <>
            <button type="button" className={\`min-h-11 \${buttonClass("primary")}\`} disabled={busy} onClick={() => void run(false)}>
              Yes, send them now
            </button>
            <button type="button" className={\`min-h-11 \${buttonClass("secondary")}\`} disabled={busy} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" className={\`min-h-11 \${buttonClass("primary")}\`} disabled={busy} onClick={() => setConfirming(true)}>
            Send every sitemap page to IndexNow
          </button>
        )}
      </div>
      <p ref={status} tabIndex={-1} role="status" aria-live="polite" className="text-sm text-ink-muted">
        {busy ? "Working…" : message}
      </p>
    </div>
  );
}
`;
}

export function renderIndexNowAdminPage(answers: Answers): string {
  return `import { IndexNowButton } from "@/components/admin/IndexNowButton";
import { Notice, PageHeader } from "@/components/ui";
import { env } from "@/env";
import { currentPrincipal } from "@/server/auth";
import { loadStaffPermissions } from "@/server/permissions";
import { INDEXABLE } from "@/seo";

export const dynamic = "force-dynamic";

/**
 * INDEXNOW (create-app 0.49): tell Bing, Yandex and the other IndexNow engines
 * about every page in the live sitemap, by hand, after a launch or a batch of
 * new pages. The same as \`pnpm seo:indexnow\`, from the admin panel.
 */
export default async function IndexNowPage() {
  const principal = await currentPrincipal();
  const can = principal ? await loadStaffPermissions({ principal }) : null;
  if (!can?.can("staff.indexnow.send")) {
    return (
      <>
        <PageHeader title="IndexNow" />
        <Notice tone="warn">You don&rsquo;t have permission to send pages to IndexNow.</Notice>
      </>
    );
  }
  return (
    <>
      <PageHeader
        title="IndexNow"
        description="Tell Bing and the other IndexNow engines about every page in the sitemap. Google doesn't take part; it reads the sitemap."
      />
      <div className="flex flex-col gap-4">
        {env.INDEXNOW_KEY ? null : (
          <Notice tone="info" title="No IndexNow key yet">
            Set INDEXNOW_KEY on this deployment (any 8 to 128 letters, digits or dashes; openssl rand -hex 16). It is public by design: /indexnow-key.txt serves it.
          </Notice>
        )}
        {INDEXABLE ? null : (
          <Notice tone="info" title="Not the live site">
            This deployment isn&rsquo;t indexable, so its sitemap is empty and nothing would be sent. Use this on production.
          </Notice>
        )}
        <IndexNowButton />
      </div>
    </>
  );
}
`;
}

// ---------------------------------------------------------------------------
// The two SEO tests every project gets
// ---------------------------------------------------------------------------

export function renderTitleBudgetTest(answers: Answers): string {
  const seo = answers.includeSeo;
  return `import { describe, expect, it } from "vitest";
${seo ? `import { expectTitlesFit } from "${answers.scope}/seo/testing";\n` : ""}import { SITE_NAME } from "@/seo";
import { SITE_PAGES } from "@/site-pages";

/**
 * EVERY PUBLIC PAGE'S TITLE FITS A SEARCH RESULT (create-app 0.49): 60
 * characters with the brand once ("Pricing · ${displayNameOf(answers.projectName)}"), and no two pages with the
 * same title. Read from src/site-pages.ts, the one list of public pages; a
 * page whose own \`metadataFor({ title })\` says something else should say the
 * same there. A long SITE_NAME eats every page's budget: this is where that
 * shows.
 */
const SUFFIX = \` · \${SITE_NAME}\`;
const MAX = 60;

describe("page titles", () => {
  it("the home page's title, the brand alone, fits", () => {
    expect(SITE_NAME.trim().length).toBeGreaterThan(0);
    expect(SITE_NAME.length).toBeLessThanOrEqual(MAX);
  });

  it("every other public page's title fits with the brand, and none repeats", () => {
    const titles = Object.fromEntries(SITE_PAGES.filter((page) => page.path !== "/").map((page) => [page.path, page.title]));
${seo ? `    expect(expectTitlesFit(titles, { suffix: SUFFIX, max: MAX })).toEqual([]);` : `    const seen = new Map<string, string>();
    for (const [path, title] of Object.entries(titles)) {
      expect(title.trim(), path).not.toBe("");
      expect(\`\${title}\${SUFFIX}\`.length, \`\${path}: "\${title}\${SUFFIX}"\`).toBeLessThanOrEqual(MAX);
      const key = title.trim().toLowerCase();
      expect(seen.get(key), \`\${path} has the same title as \${seen.get(key)}\`).toBeUndefined();
      seen.set(key, path);
    }`}
  });
});
`;
}

export function renderBannedClaimsTest(answers: Answers): string {
  const seo = answers.includeSeo;
  return `import { describe, expect, it } from "vitest";
${seo ? `import { defineSite, llmsFullTxt, llmsTxt } from "${answers.scope}/seo";
import { expectNoBannedClaims } from "${answers.scope}/seo/testing";
import { llmsRegistry } from "@/llms";
import { SITE_DESCRIPTION, SITE_NAME, paths } from "@/seo";` : `import { llmsFullText, llmsText } from "@/llms";`}

/**
 * WHAT llms.txt MUST NEVER SAY (create-app 0.49): answer engines quote
 * llms.txt and llms-full.txt word for word, so a claim there is a claim an AI
 * makes about you. YOUR OWN LIST, EMPTY UNTIL YOU FILL IT: a price you don't
 * offer, a promise nobody keeps, a place you don't serve, a feature not built
 * yet, a competitor's name. Matched without regard to case, as a substring.
 */
const BANNED_CLAIMS: readonly string[] = [
  // "free forever",
  // "24/7 support",
  // "guaranteed",
  // "#1 rated",
];

${seo ? `function found(text: string): readonly string[] {
  return expectNoBannedClaims(text, BANNED_CLAIMS).matches.map((match) => match.phrase);
}` : `function found(text: string): readonly string[] {
  const lower = text.toLowerCase();
  return BANNED_CLAIMS.filter((phrase) => phrase.trim() !== "" && lower.includes(phrase.trim().toLowerCase()));
}`}

describe("llms.txt and llms-full.txt", () => {
  it("state nothing on the banned list", async () => {
${seo ? `    const live = defineSite({ url: "https://example.com", name: SITE_NAME, description: SITE_DESCRIPTION, indexable: true, paths });
    const registry = await llmsRegistry();
    expect(found(llmsTxt(live, registry).text)).toEqual([]);
    expect(found(llmsFullTxt(live, registry).text)).toEqual([]);` : `    expect(found(await llmsText())).toEqual([]);
    expect(found(await llmsFullText())).toEqual([]);`}
  });

  it("NEGATIVE CONTROL: the check finds a phrase that is there", () => {
    expect(${seo ? `expectNoBannedClaims("Plans are FREE FOREVER.", ["free forever"]).ok` : `"Plans are FREE FOREVER.".toLowerCase().includes("free forever")`}).toBe(${seo ? "false" : "true"});
  });
});
`;
}

// ---------------------------------------------------------------------------
// Every file, for these answers
// ---------------------------------------------------------------------------

/** Every marketing-default file these answers need, beyond the slots planEmit writes itself. */
export function marketingDefaultsFiles(answers: Answers): FileEntry[] {
  const out: FileEntry[] = [];
  const shell = answers.adminShell !== "none";
  // The two slots the template's (site) layout and footer render: in EVERY project.
  out.push(["src/components/SiteAdTagsSlot.tsx", renderSiteAdTagsSlot(answers)]);
  out.push(["src/components/PrivacyChoicesSlot.tsx", renderPrivacyChoicesSlot(answers)]);
  if (adsOn(answers)) {
    out.push(["src/ad-tags.ts", renderAdTagsModule()]);
    out.push(["src/components/SiteAdTags.tsx", renderSiteAdTags(answers)]);
    out.push(["app/(site)/privacy-choices/page.tsx", renderPrivacyChoicesPage(answers)]);
    out.push(["src/__tests__/ad-tags.test.ts", renderAdTagsTest()]);
  }
  if (answers.includeQr) {
    out.push(["src/qr.ts", renderQrModule(answers)]);
    out.push(["app/q/[slug]/route.ts", renderQrRoute()]);
    out.push(["src/__tests__/qr.test.ts", renderQrTest(answers)]);
  }
  // The landing page's slots, wherever there is a landing page.
  if (answers.includeMarketing) {
    out.push(["src/components/marketing/SignupSlot.tsx", renderSignupSlot(answers)]);
    out.push(["src/components/marketing/ReviewsSlot.tsx", renderReviewsSlot(answers)]);
  }
  // The pricing page's, wherever there is one (the marketing-pricing overlay's condition).
  if (answers.includeMarketing && answers.businessModel !== "none") {
    out.push(["src/components/marketing/pricing/PricingJsonLd.tsx", renderPricingJsonLd(answers)]);
    out.push(["src/components/marketing/pricing/InlineReviewSlot.tsx", renderInlineReviewSlot(answers)]);
  }
  if (answers.includeSignups) {
    out.push(["src/signups.ts", renderSignupsCopy(answers)]);
    out.push(["src/server/signups.ts", renderSignupsGlue(answers)]);
    out.push(["src/server/signup-action.ts", renderSignupAction(answers)]);
    out.push(["src/components/marketing/HomeSignup.tsx", renderHomeSignup(answers)]);
    out.push(["app/api/signups/[...path]/route.ts", renderSignupsRoute()]);
    out.push(["app/(site)/email-list/unsubscribe/page.tsx", renderUnsubscribeConfirmPage(answers)]);
    if (shell) {
      out.push(["src/server/email-list-admin.ts", renderEmailListActions(answers)]);
      out.push(["src/components/admin/EmailListPanel.tsx", renderEmailListPanel(answers)]);
      out.push(["app/admin/email-list/page.tsx", renderEmailListAdminPage(answers)]);
    }
  }
  if (answers.includeReviews) {
    out.push(["src/reviews.ts", renderReviewsCopy(answers)]);
    out.push(["src/server/reviews.ts", renderReviewsGlue(answers)]);
    out.push(["app/api/reviews/[...path]/route.ts", renderReviewsPublicRoute()]);
    out.push(["app/(site)/reviews/page.tsx", renderReviewsPage(answers)]);
    if (shell) {
      out.push(["app/api/admin/reviews/[...path]/route.ts", renderReviewsAdminRoute()]);
      out.push(["src/components/admin/ReviewsSection.tsx", renderReviewsSection(answers)]);
      out.push(["app/admin/reviews/page.tsx", renderReviewsAdminPage(answers)]);
    }
  }
  if (answers.includeSeo && shell) {
    out.push(["src/server/indexnow-actions.ts", renderIndexNowAction(answers)]);
    out.push(["src/components/admin/IndexNowButton.tsx", renderIndexNowButton()]);
    out.push(["app/admin/indexnow/page.tsx", renderIndexNowAdminPage(answers)]);
  }
  // In every project: the title budget and the banned-claims list.
  out.push(["src/__tests__/title-budget.test.ts", renderTitleBudgetTest(answers)]);
  out.push(["src/__tests__/llms-claims.test.ts", renderBannedClaimsTest(answers)]);
  return out;
}
