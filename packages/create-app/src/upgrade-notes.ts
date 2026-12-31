import { adsOn, consumerProduct, hasCatalog, personEmails, tenantLabel, tenantLabelPlural, type Answers } from "./answers.js";
import { cardPaymentsSetup } from "./payments-emit.js";
import { personalPlans } from "./personal-plans-emit.js";
import { chatBooking } from "./site-assistant-emit.js";

/** "1.2.3" → [1, 2, 3]; anything else → null. */
export function parseVersion(text: string): readonly [number, number, number] | null {
  const match = /^\^?~?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/.exec(text.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** -1, 0 or 1; null when either isn't a plain version (or caret range). */
export function compareVersions(a: string, b: string): number | null {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  for (let i = 0; i < 3; i += 1) {
    const l = left[i] ?? 0;
    const r = right[i] ?? 0;
    if (l !== r) return l < r ? -1 : 1;
  }
  return 0;
}

/**
 * What a person has to do about the versions crossed, beyond the files
 * (review BUY-01): the steps no file can take — a store to connect, rows to
 * hand to a business, lists to choose again. Keyed by the version that
 * brought them, so a project already past it isn't told again.
 */
export function upgradeNotesFor(answers: Answers, fromVersion: string): string[] {
  const notes: string[] = [];
  const companies = answers.tenantNoun !== "none";
  const noun = tenantLabel(answers).toLowerCase();
  const crossed = (version: string) => (compareVersions(fromVersion, version) ?? -1) < 0;
  // 0.54.0 — LinkedIn joins the ad stack (analytics 0.10): the Insight Tag
  // alongside the existing ad tags, and, with marketing pro, its Conversions
  // API send and ad-spend import.
  if (crossed("0.54.0")) {
    if (adsOn(answers)) {
      notes.push(
        "LinkedIn joins the ad tags (analytics 0.10's ./ads): src/components/SiteAdTagsSlot.tsx and src/components/SiteAdTags.tsx now also read " +
          "NEXT_PUBLIC_LINKEDIN_PARTNER_ID, and /privacy-choices names LinkedIn once it's set, same contract as Meta/Google/TikTok/Pinterest. " +
          "If you edited SiteAdTagsSlot.tsx, SiteAdTags.tsx or the privacy-choices page, fold their .new. " +
          "Set NEXT_PUBLIC_LINKEDIN_PARTNER_ID on production only, once you run LinkedIn ads. " +
          "src/legal.ts's \"Ad tags and your choice\" paragraph now names both choice cookies, kit_ads and the new kit_ads_auto (written when the tags start on their own for a US visitor who hasn't chosen); fold its .new if you edited it, and list both in any cookie table of your own.",
      );
    }
    if (answers.includeMarketingPro) {
      notes.push(
        "Marketing pro's server-side conversions and ad-spend import now also cover LinkedIn (analytics 0.10): " +
          "**run node_modules/@adminigloo/analytics/sql/upgrade-0.9-to-0.10.sql** (safe twice) before the code reading it deploys — it adds seven " +
          "nullable columns to analytics_ad_tags (a Partner ID, plus a purchase/sign-up/lead conversion RULE id for the Insight Tag, plus ANOTHER " +
          "purchase/sign-up/lead conversion rule id for the Conversions API — LinkedIn needs a separate conversion rule PER DATA SOURCE per event " +
          "type, paired only by event ID, never one rule id shared between the browser and the server). app/api/cron/ad-spend now also runs " +
          "runLinkedInAdSpendImport beside Meta's; it does nothing, cleanly, until LinkedIn approves this app for Advertising API reporting access " +
          "AND LINKEDIN_AD_ACCOUNT_ID/LINKEDIN_MARKETING_ACCESS_TOKEN are both set — **that approval has no fixed timeline in LinkedIn's own docs, " +
          "and several integration guides describe it as commonly slower than Meta's own app review**; use the Ad Spend panel's manual-entry form " +
          "for LinkedIn until it lands. /admin/marketing's ad tag form gains LinkedIn's Partner ID and its six conversion-rule-id fields (three " +
          "Insight Tag, three Conversions API — never the same rule, see docs/marketing-bundle.md's LinkedIn runbook), and its Ad Spend panel " +
          "shows LinkedIn's import status beside Meta's. src/legal.ts's ad-tag rows now also name LinkedIn, and gain a LinkedIn ad-spend-import " +
          "row. LINKEDIN_CAPI_ACCESS_TOKEN (Conversions API — LinkedIn has no test-event-code equivalent, so there's nothing to forget to unset " +
          "for it), LINKEDIN_PURCHASE_CAPI_CONVERSION_ID/_SIGN_UP_CAPI_CONVERSION_ID/_LEAD_CAPI_CONVERSION_ID, and " +
          "LINKEDIN_AD_ACCOUNT_ID/LINKEDIN_MARKETING_ACCESS_TOKEN are optional, like every other marketing-pro secret: unset, each is skipped, " +
          "named, and never thrown. Set them in the hosting provider only, never on this machine.",
      );
    }
  }
  // 0.54.0 — analytics 0.10 (the private kit's 0.9.3 fix): app/api/tracking/conversion now verifies
  // server-side (review) instead of trusting value/email/conversionKey from
  // the body.
  if (crossed("0.54.0") && answers.includeMarketingPro) {
    notes.push(
      "app/api/tracking/conversion (marketing-pro) now VERIFIES a conversion server-side instead of trusting the body: the browser may only send `kind` and the SAME `eventId` its own ad tag used, " +
        "and the route looks up the real record that id names (this site's own paid order, for a \"purchase\" — \"sign_up\"/\"lead\" are refused here; they're sent directly, server-side, from src/server/signup-action.ts, never through this open route), " +
        "taking `email`/`value` from THAT row. Before this, any caller could POST any amount for any address, with no auth and no rate limit, and have it reported to Meta/TikTok/GA4 as a real sale. " +
        "Re-run `create-app` (or `create-app add marketing-pro` into a fresh folder) to regenerate the route, or hand-apply the same check if you've edited it: a same-origin check, a body of only `{ kind, eventId }`, and a lookup of the real order before any send.",
    );
  }
  // 0.54.0 — analytics 0.10 (the private kit's 0.9.2 fix): the Meta pixel's automatic setup is off in code;
  // automatic advanced matching is a separate switch only the ad account has.
  if (crossed("0.54.0") && adsOn(answers)) {
    notes.push(
      "The Meta pixel now starts with automatic setup off (no button clicks or page metadata of its own). " +
        "Automatic advanced matching, where the pixel hashes what people type into forms, is a separate switch in Meta Events Manager: " +
        "open the pixel's Settings and turn it off. This project's privacy text tells visitors Meta gets the pages they visit and what they do (a purchase, a sign-up), not what they type into forms.",
    );
  }
  // 0.52.0 — marketing pro: server-side ad conversions, ad spend + Paid
  // Campaigns/ROAS, the catalog feed, and Meta/Pinterest verification tags.
  if (crossed("0.52.0") && answers.includeMarketingPro) {
    notes.push(
      "The marketing-pro bundle (analytics 0.9's ./server-conversions and ./ad-spend, seo 0.7's ./catalog-feed) is now in this project: " +
        "app/api/tracking/conversion sends a server-side copy of every ad conversion the lead-signup form already fires from the browser, " +
        "with the SAME event id; app/api/cron/ad-spend re-imports Meta's last 7 days of spend daily (vercel.json's new \"ad-spend\" schedule); " +
        (answers.adminShell !== "none"
          ? "/admin/marketing has the four panels — ad tag IDs, server-event status, ad spend + Paid Campaigns, and" +
            (answers.includeAnalytics ? " Market Readiness" : " (Market Readiness and Paid Campaigns need --analytics too, and sit out without it)") +
            "; "
          : "") +
        (answers.includeSeo
          ? "src/seo.ts's verification now also takes facebookDomain/pinterest; "
          : "") +
        (hasCatalog(answers) ? "app/feeds/catalog.csv lists this site's active, priced, photographed products for Meta/Instagram Shop and Google Merchant Center; " : "") +
        "src/legal.ts's ad-tag rows now also disclose the server-side copy, and gain a Meta ad-spend-import row. " +
        "Every secret (META_CAPI_ACCESS_TOKEN and friends, META_AD_ACCOUNT_ID/META_MARKETING_ACCESS_TOKEN) is optional — unset, each platform's send or import is skipped, named, and never thrown. " +
        "Set them in the hosting provider only, never on this machine.",
    );
  }
  // 0.51.0 — in-chat booking: the site assistant's card books in place, with --booking, one business.
  if (crossed("0.51.0") && chatBooking(answers)) {
    notes.push(
      "The public site assistant's card now books in place (booking 0.6's proposeCallTimes, booking-widget 0.7's <QuickBook>): " +
        "src/server/site-assistant.ts's siteAssistantCallTimes offers three of /book's open times on src/server/booking.ts's new bookingContext(), " +
        "src/components/SiteAssistantLauncher.tsx draws <QuickBook> over /api/calls for it, src/assistant/launcher.ts's intro and the privacy page's " +
        "chat paragraph say where a booking's name and email go, and src/assistant/lines.ts's `callTimes` and `book` lines say a time is picked and confirmed in the card or at /book. " +
        "If you edited any of them, fold their .new: until site-assistant.ts and the launcher both have it, the card stays link-only. " +
        "src/server/__tests__/site-assistant-booking.test.ts is new.",
    );
  }
  // 0.50.0 — the public site assistant, and the slot every (site) layout renders for it.
  if (crossed("0.50.0")) {
    notes.push(
      "app/(site)/layout.tsx renders src/components/SiteAssistantSlot.tsx, the public site assistant's launcher: " +
        (answers.includeSiteAssistant
          ? "drawn only while SITE_ASSISTANT_PUBLIC is on. "
          : "nothing in this project (it has no --site-assistant). ") +
        "If you edited the layout, fold its .new." +
        (answers.includeAi
          ? " src/server/ai.ts's MODEL_RATES gains Claude Sonnet 5's price. To add the public assistant: `upgrade --set site-assistant=true` (or `create-app add site-assistant`), then set SITE_ASSISTANT_SECRET (32+ characters, openssl rand -base64 48) in .env.local and on each deployment; it stays off until SITE_ASSISTANT_PUBLIC=on, and docs/assistant-testing.md says how to make it yours first."
          : ""),
    );
  }
  // 0.49.0 — the marketing defaults: what each marketing site of ours built
  // by hand, out of the box.
  if (crossed("0.49.0")) {
    if (answers.includeAnalytics) {
      notes.push(
        "@adminigloo/analytics 0.8: a visit that came only with Facebook's or Instagram's fbclid (every link out of their apps, ads or not) " +
          "now counts as social, not paid. Run this ONCE after the upgrade is deployed, so the visits already counted are read the same way: " +
          "`await analytics.reclassifySources({ tenantId: SITE_ANALYTICS })` (src/server/website.ts" +
          (answers.tenantNoun !== "none" ? "; and once per company with its own id" : "") +
          "). It is safe to run twice. Your \"paid\" share will drop and \"social\" will rise: that is the number becoming honest, not a loss of ads traffic.",
      );
    }
    if (adsOn(answers)) {
      notes.push(
        "Ad tags and \"Your privacy choices\" (analytics 0.8's ./ads) are now in every project with a public site, inert until an ID is set: " +
          "src/components/SiteAdTagsSlot.tsx in app/(site)/layout.tsx, src/components/PrivacyChoicesSlot.tsx in src/components/SiteFooter.tsx, " +
          "the pages they never load on (src/ad-tags.ts) and /privacy-choices. If you edited the layout or the footer, fold their .new. " +
          "Set NEXT_PUBLIC_META_PIXEL_ID, NEXT_PUBLIC_GOOGLE_TAG_ID, NEXT_PUBLIC_TIKTOK_PIXEL_ID or NEXT_PUBLIC_PINTEREST_TAG_ID on production " +
          "only when you run ads. `upgrade --set ads=false` takes them out.",
      );
    }
    notes.push(
      "app/sitemap.ts is now built on every request (`export const dynamic = \"force-dynamic\"`): a `revalidate` there still served the " +
        "sitemap frozen at the build. next.config.ts turns on experimental.inlineCss; measure the home page on the deployed site " +
        "(PageSpeed Insights) before and after, and delete the block if it got slower. Fold their .new if you edited them.",
      "`pnpm dev` and `pnpm start` now listen on this machine only (`-H localhost` in package.json" +
        (answers.businessModel !== "none" ? " and scripts/dev.ts" : "") +
        "), never the network. On Windows localhost is ::1, so http://127.0.0.1:<port> stops answering: open " +
        "http://localhost:<port>, or http://<name>.localhost:<port> when another project's Clerk cookies get in the way. " +
        "If you run `pnpm start` on a server or in a container (not Vercel), start it with `pnpm exec next start -H 0.0.0.0` instead.",
      "New tests in src/__tests__: title-budget.test.ts (every public page's title fits 60 characters with the brand) and " +
        "llms-claims.test.ts (an empty list of claims llms.txt must never make: fill it in). docs/seo/baseline-template.md is the rank " +
        "baseline to fill in before you change any title.",
      "New features you can add with `create-app add <feature>`: signups (an email list: a form on the landing page, one-click " +
        "unsubscribe, the list at /admin/email-list; needs --marketing, an admin panel and SIGNUPS_UNSUBSCRIBE_SECRET), reviews " +
        "(this site's reviews: /reviews, approved at /admin/reviews, quoted on the landing and pricing pages; needs an admin panel) and " +
        "qr (printed QR codes' short links at /q/<slug>, from src/qr.ts). `add` lists the steps each one needs.",
    );
  }
  // 0.48.2 — the trial checkout saves the card first. Files only; an edited
  // plan-payments.ts left as it was would save a trial's card and start no plan.
  if (crossed("0.48.2") && answers.businessModel !== "none") {
    notes.push(
      "0.48.2 (stripe 0.9): during a free trial the checkout page saves the card first, and the subscription is made only " +
        "once the card is saved, so opening the page never signs anyone up. src/server/plan-payments.ts (saveCardFrom now starts " +
        "the plan through subscribeFromTrialCard), the billing router's finishSetup and app/api/webhooks/stripe/route.ts changed: fold their " +
        ".new if you edited them, or a trial's saved card starts no plan. Nothing to migrate.",
    );
  }
  // 0.48.1 — the staging test's fixes. Files only; what an edited copy must fold in.
  if (crossed("0.48.1") && answers.businessModel !== "none") {
    notes.push(
      "0.48.1 (billing 0.7.1, stripe 0.8.1): src/server/plan-gate.ts gains forgetPlanStanding, which the billing router " +
        "imports; if you edited plan-gate.ts, fold its .new (or add `export function forgetPlanStanding(tenantId: string): void " +
        "{ planGate.forget?.(tenantId); }`) or the build fails. " +
        (companies
          ? "src/components/CompanyGate.tsx now says the plan sentence (src/plan-banner-words.ts none/ended) with a link to " +
            "Billing when a page is refused because the plan is closed; src/components/PlanBannerSlot.tsx says dates in the " +
            noun + "'s time zone: fold their .new if you edited them. "
          : "") +
        "Plans are card-only by default: add planPaymentMethods: [\"card\", \"us_bank_account\"] to src/server/billing-options.ts " +
        "to take a US bank account too. Nothing to migrate.",
    );
  }
  // 0.48.0 — selling a plan to each company: two billing tables, a new staff
  // key, and the webhook events a plan bought outright needs.
  if (crossed("0.48.0") && answers.businessModel !== "none") {
    notes.push(
      "Billing 0.7 adds two tables (company_prices, company_billing_terms): run pnpm db:generate and read the migration; " +
        "the deploy job migrates. scripts/deploy-seeds.ts now writes the plan rows from src/plans.ts on every deploy " +
        "(scripts/seed-deploy.ts runs it): fold the .new if you changed seed-deploy.ts.",
      "New staff key staff.billing.manage (admin only) for a " + noun + "'s own price, switching, cancelling and test " +
        "clocks: if you edited src/permissions/catalog.ts, fold its .new, then pnpm db:seed (the deploy does it on the servers).",
      "Plans are now paid for on this site's own pages, never Stripe's hosted checkout or portal: " +
        "/account/billing/checkout (?plan=&interval=month|year|once&currency=), /account/billing/checkout/done (the return), " +
        "/account/billing/card (Update card), with the shop's Payment Element form shared from src/components/checkout/ " +
        "(StripeProvider.tsx moved there from the shop overlay; PaymentElementForm.tsx is new). Fold the .new of " +
        "app/(site)/account/billing/page.tsx, PlanChooser.tsx and SubscriptionActions.tsx if you edited them. " +
        "Run pnpm install: @stripe/stripe-js and @stripe/react-stripe-js are now dependencies of every project that takes money, " +
        "and NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY must be set wherever STRIPE_SECRET_KEY is.",
      "Billing 0.7 also adds subscriptions.stripe_payment_intent_id and stripe_invoice_id (a plan bought outright keeps the " +
        "payment that bought it; only that payment's refund ends it): included in the same pnpm db:generate.",
      "On BOTH Stripe webhook endpoints (Events on your account) enable: customer.subscription.created, .updated, .deleted, " +
        "invoice.paid, invoice.payment_failed, payment_intent.succeeded, payment_intent.payment_failed, setup_intent.succeeded " +
        "and charge.refunded (DEPLOYMENT.md lists them). checkout.session.* only if you opt in to hosted checkout " +
        "(hostedCheckout in src/server/billing-options.ts; the customer portal is customerPortal there). " +
        "To sell a plan outright, add a once: price to a tier in src/plans.ts. " +
        "CHECKOUT_PROMOTION_CODES (hosted checkout only) and CHECKOUT_AUTOMATIC_TAX are new switches, off unless set to true.",
    );
    if (companies) {
      notes.push(
        "A " + noun + "'s Billing card mounts on /admin/companies/[id] through src/components/admin/CompanyPanels.tsx. " +
          "If your staff pages live elsewhere (/ops), render <CompanyPanels tenantId={id} /> on your own " + noun + " page, " +
          "and pass detailBase=\"/ops/companies\" to <CompanyPlans>.",
      );
    }
  }
  // 0.45.0 — what adminigloo-studio learned: the project's own tables and alert
  // kinds get files of their own, and every page starts with a skip link.
  if (crossed("0.45.0")) {
    notes.push(
      "Your own tables now go in src/db/app-schema.ts, which src/db/schema.ts imports, re-exports (for drizzle-kit) and spreads " +
        "into `schema`, like a package's. If you added tables to src/db/schema.ts, move them into app-schema.ts and take the new " +
        "schema.ts (written beside yours as schema.ts.new when you had edited it). The old advice there, a table below `schema` " +
        "named inside it, threw a ReferenceError when the module loaded. The tables themselves don't change, so there's nothing to migrate.",
    );
    if (answers.includeNotifications) {
      notes.push(
        `Alert kinds of your own go in src/server/app-alerts.ts (APP_ALERT_KINDS, APP_ALERT_HREFS${companies ? "" : " and APP_ALERT_STAFF_KEYS"}), ` +
          "which src/server/alerts.ts composes into its registry. If you added kinds to alerts.ts by hand, move them there, then take the new alerts.ts.",
      );
    }
    if (answers.includeEstimator) {
      notes.push(
        "@adminigloo/estimator 0.8 no longer keeps an unsalted hash of each visitor's address: a visitor's key is now a hash " +
          "under that UTC day's random salt, and it's cleared after the day. Run `pnpm db:generate` and `pnpm db:migrate` for " +
          "its two new tables (estimator_requester_salts, estimator_photo_requests). The keys 0.7 stored are cleared the " +
          "first time a photo is sent or the estimator cron runs, so each visitor's daily photo count starts again that day; " +
          "the daily budget still holds." +
          (answers.includeAi
            ? ` Every photo sent to be read is now logged for 30 days (src/server/estimator-photo-log.ts) and shown at ` +
              `${companies ? "/app/estimates/photos" : "/admin/estimator/photos"}, on the permission that sees estimate costs` +
              (answers.includeNotifications ? ", with alerts near the day's budget, at it, and on unusual traffic." : ".") +
              (answers.includeMarketing || answers.businessModel !== "none"
                ? " The privacy page lists the log; read it before you publish."
                : "")
            : ""),
      );
    }
    notes.push(
      'Every page starts with a "Skip to content" link (src/components/SkipLink.tsx) that jumps past the header to the page, ' +
        'wrapped in id="content" by src/components/SiteFrame.tsx. If you restyled SiteFrame.tsx, copy the skip link and the ' +
        'id="content" wrapper from SiteFrame.tsx.new. `pnpm test:pages` now checks both, and that no heading after the <h1> skips a level.',
    );
  }
  // 0.44.1 — from the 2026-11-16 audit of two earlier apps: no payment
  // is taken that can't be recorded, restricted Stripe keys work, and CI stops
  // paying twice for every push.
  if (crossed("0.44.1") && answers.businessModel !== "none") {
    notes.push(
      "Checkout won't take a payment it can't record: with STRIPE_SECRET_KEY set and no STRIPE_WEBHOOK_SECRET, the checkout " +
        "and the plan chooser now say so instead of charging the card (the webhook refused every delivery, so the order or plan " +
        "was never written). Set STRIPE_WEBHOOK_SECRET on every deployment that has a secret key, then redeploy. " +
        "@adminigloo/stripe 0.7.1 also takes a restricted key (rk_…) as STRIPE_SECRET_KEY, so an override of it in src/env.ts " +
        "is no longer needed.",
    );
  }
  if (crossed("0.44.1")) {
    notes.push(
      "CI (.github/workflows/ci.yml) now runs on pull requests, and by hand from Actions → CI, never on a push: a push to " +
        "staging or main is checked once, by deploy.yml's verify job, instead of twice. Nothing to set.",
    );
  }
  // 0.44.0 — refunds and disputes come back from Stripe, and staff see the
  // shop's orders. No tables are new; the two Stripe events are.
  if (crossed("0.44.0") && (answers.businessModel === "one-time" || answers.businessModel === "both")) {
    notes.push(
      "Refunds: enable charge.refunded and charge.dispute.created on BOTH Stripe webhook endpoints (test and live). " +
        "A refund made in Stripe now marks the order refunded (or part refunded) and takes back the refunded share of what it granted " +
        "(credits from the buyer's wallet, never below zero; a whole refund also ends entitlements and marks license keys revoked); " +
        "a dispute does all of that at once and flags the order. Run pnpm db:seed for the new shop.orders.view staff key" +
        (answers.adminShell === "none" ? "." : "; staff see every order at /admin/orders."),
    );
  }
  // 0.44.0 — assistant 0.11: who wrote each version of a section, a person or
  // the code, so a code default can follow the code without overwriting edits.
  if (crossed("0.44.0") && answers.includeAssistant) {
    notes.push(
      "The assistant now records who wrote each version of a section, a person or the code (assistant 0.11): run " +
        "`pnpm db:generate` and migrate (one new column, assistant_section_versions.created_by_kind, defaulting to 'person', so " +
        "every existing edit stays yours). A guardrail you edited at /admin/assistant now says so, with \"Use the default text\" " +
        "to go back to the package's. If your own code seeds sections, use `ensureSection` instead of `createSection` on first " +
        "read: it keeps the section in step with your code and never writes over an edit. If that code already published " +
        "versions under ids of its own, mark them as the code's once: node_modules/@adminigloo/assistant/sql/upgrade-0.10-to-0.11.sql, " +
        "after `select set_config('assistant.code_actors', '<id>,<id>', false);` in the same session.",
    );
  }
  // 0.44.0 — from a fan site: one address in search, the engines' tokens and
  // IndexNow (--seo), a disclaimer slot (every project), and CI's placeholder URL.
  if (crossed("0.44.0")) {
    notes.push(
      "src/seo.ts has SITE_DISCLAIMER (undefined): set it to one line when the site is built around somebody else's work " +
        '("An unofficial fan site; not affiliated with …") and the footer shows it on every page. CI\'s build step now sets a ' +
        "placeholder NEXT_PUBLIC_APP_URL, so `next build` stops failing with \"Invalid URL\" there.",
    );
    if (answers.includeSeo) {
      notes.push(
        "With --seo (seo 0.4): INDEXABLE now also needs a real public NEXT_PUBLIC_APP_URL (not localhost, an IP or *.vercel.app), " +
          "so set it to your domain on production. proxy.ts sends a production page read on any other host (www., the *.vercel.app " +
          "aliases) to that address with a 308; if you serve several domains on purpose, take `toCanonicalHost` out of `handle`. " +
          "New, all optional: GOOGLE_SITE_VERIFICATION and BING_SITE_VERIFICATION (the HTML-tag token, written as a meta tag), and " +
          "INDEXNOW_KEY, served at /indexnow-key.txt; after a launch run `pnpm seo:indexnow --origin https://your-domain` to tell " +
          "Bing and the other IndexNow engines about every page. llms.txt carries the disclaimer, and llms-full.txt keeps each " +
          "page's summary above its body. docs/content-for-answer-engines.md has the writing habits that get pages quoted.",
      );
    }
  }
  // 0.44.0 — "the key pays only for the live site": the AI client is built only
  // inside the running app. No files move; a laptop's own setup might.
  if (crossed("0.44.0") && answers.includeAi) {
    notes.push(
      "The AI client now builds only inside the running app (mayCallModels, ai 0.5): a script, an eval or a coding " +
        "agent's test harness gets the same null a missing key gives, never a working client. If you have ANTHROPIC_API_KEY " +
        "in your own .env.local for local work outside `pnpm dev`/`next build`, that use stops working; set " +
        "AI_OWNER_APPROVED_SCRIPT_RUN=yes for that one run instead of adding it back for every run. New: CLAUDE.md, and " +
        "src/__tests__/no-unmetered-ai.test.ts, which fails if anything outside src/server/ai.ts builds its own client or reads the key.",
    );
  }
  // 0.43.0 — credits: a shop's products can put a spendable balance in the
  // buyer's account. The tables are new, so a migration is all there is to do.
  const shop = answers.businessModel === "one-time" || answers.businessModel === "both";
  if (crossed("0.43.0") && shop) {
    notes.push(
      "Credits: products can now grant credits (a Credits grant in the product builder: a unit such as crowns and an amount), " +
        "held in @adminigloo/wallet's wallet_balances and wallet_ledger. Run pnpm db:generate && pnpm db:migrate for the two tables, " +
        "pnpm db:seed for the credits.balances.view and credits.balances.adjust staff keys, and name your units in src/credits.ts. " +
        "Spend them in your own code with spendWallet from @adminigloo/wallet/server; staff see and adjust balances at /admin/credits.",
    );
  }
  // 0.40.0 — SEO by default (every project), and each person's own emails
  // (a consumers project with --email).
  if (crossed("0.40.0")) {
    notes.push(
      "SEO by default: new files give every project a tab icon and home-screen icons (app/icon.tsx, app/apple-icon.tsx, " +
        "/icon-192.png, /icon-512.png, /manifest.webmanifest) and a share card at a fixed address (/og.png, named by src/seo.ts) " +
        "drawn from your name and src/brand.ts — keep src/brand.ts in step with --color-accent in app/globals.css, or put your own " +
        "art in app/ and delete the generated files. ONE list of public pages (src/site-pages.ts) now feeds the sitemap, /llms.txt " +
        "and the new /llms-full.txt, and `dynamicPages()` in src/dynamic-pages.ts adds database-backed pages to all three: if you " +
        "added pages to app/sitemap.ts or wrote your own llms.txt, move them there and take the generated version (or keep yours " +
        "and delete the generated file). The sitemap and both llms files are cached for an hour (they were built once, at build).",
      "proxy.ts is generated now: every answer under a private route (sign-in, sign-up, /account, /admin, /api, /setup, /welcome …) " +
        "carries X-Robots-Tag, from src/seo-paths.ts — the same list robots.txt reads" +
        (answers.includeAnalytics ? ", and every AI crawler's read of any page is logged after the answer (app/llms.txt no longer logs its own)" : "") +
        ". If you had changed proxy.ts (redirects, a sign-in check), it comes back as proxy.ts.new: move your additions into `handle`. " +
        "The generated public pages export `metadataFor({ path, title, description })` (src/seo.ts) for their canonical and share card.",
    );
    if (answers.includeSeo) {
      notes.push(
        "With --seo (seo 0.3): the path list moved from src/seo.ts to src/seo-paths.ts (src/seo.ts re-exports `paths`), so the proxy " +
          "can read it; its public paths are src/site-pages.ts's. robots.txt is ONE group now (`combine: true`): the AI crawlers are " +
          "named in the `*` group and the private rules written once — the same answer for every bot and path. New in the package: " +
          "`dataset()` for a page that publishes a table of data, and `pageMetadata(site, { ownImage: true })` for a page with its own " +
          "opengraph-image.tsx.",
      );
    }
    if (personEmails(answers)) {
      notes.push(
        "Each person's own emails (@adminigloo/digest 0.1, email 0.5): run `pnpm db:generate` and `pnpm db:migrate` — three new " +
          "tables (digest_preferences, digest_subscriptions, digest_sends) and nothing else moves. Everyone starts with every email OFF. " +
          "Write your morning digest's sections in src/digests.ts (a server function of the person and the day returning " +
          "{ title, text, html } or null); until a digest has one it is offered nowhere. /account/email is each person's preferences " +
          "page (a new Email tab), the sign-up page offers each digest unticked (app/(site)/sign-up renders <SignUpEmailSlot />: if " +
          "you changed that page, add the slot under Clerk's form), and /welcome keeps what they ticked. /api/cron/digest sends one " +
          "email per person per local day (vercel.json runs it daily; hourly on Vercel Pro) and needs CRON_SECRET; every email has " +
          "one-click unsubscribe, and staff with \"Preview people's emails\" see anybody's digest at /api/email/v1/preview. " +
          "src/server/mail.ts's sendEmail takes `headers` and `idempotencyKey` and answers { status, error, retryable } on a failure " +
          "(code reading `.status` is unchanged). Set EMAIL_LINK_SECRET (32+ characters) if you'd rather the unsubscribe links not " +
          "be signed with a key made from CLERK_SECRET_KEY.",
      );
    }
  }
  // 0.39.0 — consumer fit: plans without a shop, one person per account,
  // crawlable public pages, one plan presentation, conversions.
  if (crossed("0.39.0")) {
    if (answers.businessModel === "subscription") {
      notes.push(
        "A project that sells plans has no shop any more (--model subscription): /products, /checkout, /account/orders, the " +
          "product builder (/admin/products), license keys and seed-shop are gone, and so are the catalog and commerce packages. " +
          "`pnpm db:generate` writes a migration that DROPS their tables (products, orders, discounts, shipments…): read it before " +
          "`pnpm db:migrate`. If you ever sold anything through the shop, switch to --model both instead " +
          "(`create-app upgrade --set businessModel=both`), which keeps it.",
      );
    }
    notes.push(
      "The public pages are crawlable: app/(site)/loading.tsx is gone (it streamed every page into hidden blocks, so crawlers read " +
        "\"Loading\", a redirect answered 200 with a meta refresh and a missing page answered 200). If you had changed it, delete it " +
        "yourself. `pnpm build && pnpm test:pages` checks each page in your sitemap answers a real 200 with its <h1> in the first " +
        "HTML, a missing page a real 404, and a signed-in page asked for signed out a real 307.",
    );
    if (answers.businessModel !== "none") {
      // `free:` only where something enforces it (review): in a companies
      // project a company with no plan is paused once its trial ends, so a
      // Free column there would advertise what nobody can use.
      notes.push(
        "Plans are shown one way everywhere (the pricing page, the landing page's plans, /account/billing): what each includes " +
          "(never \"No …\"), whole-dollar prices, yearly first, and \"Most popular\" only where src/plans.ts sets `highlight`. " +
          (personalPlans(answers)
            ? "New in src/plans.ts: `free: { features }` (what an account with no plan gets — the plan check, the pricing page's " +
              "Free column and the chooser all read it, and the next tier up says \"Everything in Free, plus:\") and "
            : "New in src/plans.ts: ") +
          "`onSale: \"coming\"` (shown with its price, refused at checkout and never published to Stripe) or `onSale: false` (sold by " +
          "hand only).",
      );
      notes.push(
        "Run `pnpm db:generate`: billing 0.6 adds one nullable column, `subscriptions.price_minor` — what each subscriber is " +
          "actually charged, which a repricing in src/plans.ts doesn't change for people already on the old price. Each " +
          "subscription's next Stripe event fills it in; until then the dashboard counts the plan's own price. Nothing else moves.",
      );
    }
    if (consumerProduct(answers)) notes.push(onePersonPerAccountNote());
    if (answers.includeAnalytics) {
      notes.push(
        "Conversions: a NEW account's sign-up (through /welcome) and its first payment (back from Stripe's checkout, once Stripe " +
          "says it was paid — a free trial isn't) each mark the visit converted, once per person, so /admin/analytics shows which " +
          "pages bring people who sign up and people who pay.",
      );
    }
  }
  // 0.38.0 — billing 0.5: product lines and personal plans. Two columns and
  // two per-line indexes on subscriptions; existing rows satisfy both.
  if (crossed("0.38.0") && answers.businessModel !== "none") {
    notes.push(
      "Run `pnpm db:generate` and `pnpm db:migrate` (billing 0.5, product lines): `subscriptions` gains `line` — every existing row " +
        "lands on the one line a plan record without lines has (`main`) — and `stripe_item_id`, and its two unique indexes become per " +
        "line (at most one live subscription per company and line; one row per Stripe subscription and line). Existing rows already " +
        "fit both, so nothing else moves. A one-line src/plans.ts keeps working exactly as it did.",
      "To sell several things that stack on one bill (Weather and Sports, say), declare them as product lines: " +
        "`definePlans({ lines: { weather: { name, features, tiers }, sports: { … } } })`. A " +
        (companies ? noun : "customer") +
        " then holds one tier of each line on ONE Stripe subscription; /account/billing shows a card per line, adding a line is " +
        "prorated and charged that day, and stopping one line puts its unused time on the account as credit toward the next bill. " +
        "Keep your tier keys as they are: a tier moved " +
        "into a named line is read by its key, and its rows are relabeled by their next Stripe event.",
    );
    if ((answers.businessModel === "subscription" || answers.businessModel === "both") && companies) {
      notes.push(
        "New: src/server/access.ts and src/components/Entitled.tsx — `requireEntitlement(feature)` for a tRPC procedure, " +
          "`withEntitlement(feature, handler)` for a route handler, and `<Entitled feature>` (or `pageEntitlement`) on a page — one " +
          `question for any paid feature, with the sentence to show when a ${noun}'s plan doesn't include it.`,
      );
    }
    notes.push(
      "The shop's recurring products: what a product's subscription grants now ends when that subscription does (it used to last " +
        "for ever). Purchases made before this release don't know their subscription, so they keep what they were granted (end one " +
        "by setting `expires_at` on its `entitlements` row). " +
        (companies
          ? `A ${noun}'s plans are on the ${noun}'s one Stripe customer; what a member buys for themselves in the shop stays on ` +
            "their own customer, never the " + noun + "'s."
          : "Plan and shop checkouts now share each account's one Stripe customer, so one portal shows every card and invoice; a " +
            "box from the shop never counts as a plan, nor uses up a free trial."),
    );
  }
  // 0.37.0 — history and housekeeping: deleting a company, past records with
  // their real dates, past visits brought in, and sales recorded by hand. New
  // nullable columns only; the files carry the rest.
  if (crossed("0.37.0")) {
    const columns = [
      ...(answers.includeEstimator ? ["estimator_estimates.entered_at/entered_by"] : []),
      ...(answers.includeInvoicing ? ["invoices.entered_at/entered_by"] : []),
      ...(answers.includeScheduling ? ["scheduling_bookings.entered_at/entered_by"] : []),
      ...(answers.includeAnalytics ? ["analytics_sessions.import_key (and its index)"] : []),
      ...(answers.includeStore || answers.businessModel !== "none" ? ["orders.payment_method/payment_reference/recorded_by"] : []),
    ];
    notes.push(
      `Delete a ${noun} for good from its page under /admin/companies (staff with "Delete ${tenantLabelPlural(answers).toLowerCase()} for good" — ` +
        "administrators by default — typing its web address again; one still paying for a plan needs \"delete it anyway\" and a reason). " +
        "**src/server/forget-company.ts** is new: it runs every installed package's `forgetTenant` on the deletion's transaction and deletes the " +
        `${noun}'s files after it commits; **src/server/tenancy.ts** hands it to the tenancy service as \`deletion\`. If you added a package that keeps ` +
        `${noun} rows, add its forget there — src/server/__tests__/forget-company.test.ts plants a row in every table with a ${noun} column and fails, ` +
        "naming the table, until you do. Run `pnpm db:seed` so administrators get the new staff key.",
    );
    if (columns.length > 0) {
      notes.push(
        `Run \`pnpm db:generate\` and \`pnpm db:migrate\`: new nullable columns only (${columns.join(", ")}), every existing row unchanged. ` +
          "They hold past records' real dates (staff entering a business's old quotes, invoices, payments and visits give the day each happened; " +
          "when and by whom it was typed in is kept beside it)" +
          (answers.includeAnalytics ? ", past visits brought in with `importVisits`" : "") +
          (answers.includeStore ? ", and how a sale recorded by hand was paid" : "") +
          ".",
      );
    }
  }
  // 0.36.2 — polish 3: Stripe's refusals are reported and worded, primary
  // actions sit in the page header, and "See all" opens the same list.
  if (crossed("0.36.2")) {
    const paid = answers.includeInvoicing || answers.includeStore;
    if (paid) {
      notes.push(
        (companies
          ? "Connect Stripe (and Pay now, and Check out) no longer fails as \"Something went wrong\": every Stripe refusal is now a line in the log " +
            "and a row on /admin/errors with Stripe's own words, owners read \"Card payments aren't switched on for this site yet. We've told whoever runs it.\", " +
            "and the site's staff see Stripe's message and the link to fix it on the payments screen (@adminigloo/stripe 0.5, `describeStripeFailure`). "
          : "Pay now and Check out no longer fail as \"Something went wrong\": every Stripe refusal is now a line in the log and a row on /admin/errors " +
            "with Stripe's own words (@adminigloo/stripe 0.5, `describeStripeFailure`), and the customer is told nothing was charged. ") +
          (companies
            ? "If a company's Connect Stripe failed before, look at /admin/errors after its next try: when Stripe says this site hasn't signed up for Connect, " +
              "sign the platform's Stripe account up at https://dashboard.stripe.com/connect (and finish its platform profile), then press Connect Stripe again."
            : "Nothing to do unless one shows up there."),
      );
    }
    const headed = [
      ...(answers.includeInvoicing ? ["New invoice"] : []),
      ...(answers.includeEstimator ? ["New estimate"] : []),
      ...(answers.includeScheduling ? ["New visit"] : []),
      ...(companies && answers.includeCustomers ? ["Add customer"] : []),
      ...(answers.includeFeedback && answers.adminShell !== "none" ? ["New epic"] : []),
    ];
    if (headed.length > 0 || companies) {
      notes.push(
        "Every work page's primary action now sits in its page header, beside the title" +
          (headed.length > 0 ? ` (${headed.join(", ")})` : "") +
          ": the screen below takes `actionsInHeader` and the page renders its companion (`<InvoicesLedgerActions>` and the like). " +
          "A page you changed by hand keeps working as it was; to match, copy the header from the regenerated page." +
          (companies && (answers.includeInvoicing || answers.includeEstimator || answers.includeScheduling)
            ? ` The ${noun} dashboard's "See all" now opens the same list${answers.includeInvoicing ? " (/app/invoices?status=overdue)" : ""}${answers.includeEstimator ? " (/app/estimates?filter=leads)" : ""}${answers.includeScheduling ? " (today's day on the schedule)" : ""}.`
            : "") +
          " No database change.",
      );
    }
  }
  // 0.36.1 — the dashboard keeps its numbers while setup is unfinished, and
  // lists the day's work under them. No database change; the files carry it.
  if (crossed("0.36.1") && companies) {
    const lists = [
      ...(answers.includeScheduling ? ["today's visits"] : []),
      ...(answers.includeEstimator ? ["the newest leads"] : []),
      ...(answers.includeInvoicing ? ["the overdue invoices"] : []),
    ];
    const listed = lists.length < 2 ? (lists[0] ?? "") : `${lists.slice(0, -1).join(", ")} and ${lists[lists.length - 1]}`;
    notes.push(
      `The ${noun} dashboard no longer hides its numbers while setup is unfinished: what's left is one card above them ` +
        `("2 things left to set up") that opens into the list (@adminigloo/tenancy-widget 0.4, \`<SetupChecklist collapsible>\`), and it's gone ` +
        `once everything is done or skipped.` +
        (lists.length > 0
          ? ` Under the numbers, up to five lines each of ${listed}, for whoever may open their pages, read by \`dashboardOverview\` in ` +
            "src/server/dashboard.ts (`dashboardNumbers` still answers the numbers alone) and drawn by src/components/Dashboard.tsx." +
            (answers.includeEstimator ? " New leads now counts exactly what the Estimates page's Leads shows." : "")
          : "") +
        " No database change.",
    );
  }
  // 0.36.0 — the showroom: how every screen looks to an owner and their
  // customers. No database change; the files carry it.
  if (crossed("0.36.0")) {
    notes.push(
      "The showroom (0.36): one calm \"things to finish\" card per page instead of a stack of banners; owners read plain words and never a " +
        "setting's name, a file path or a link to /setup (staff of the site still see the detail); every work page has the same width and header; " +
        "empty lists say what the screen does once it's in use; buttons are 44px. No database change.",
    );
    if (answers.includeMarketing) {
      notes.push(
        "The landing page is rewritten for business owners, and every word of it is now in **src/marketing-copy.ts** — edit `TRADE` there first " +
          "so it speaks your trade. Product screenshots appear by themselves once you save them in public/screenshots/ under the names " +
          "`SCREENSHOTS` lists (dashboard.png first). If you had edited src/components/marketing/Features.tsx or SocialProof.tsx, move those " +
          "words into src/marketing-copy.ts: the page no longer uses them.",
      );
    }
    if (companies) {
      notes.push(
        `${noun.charAt(0).toUpperCase()}${noun.slice(1)} settings gain two sections: **Your public page** (a one-line tagline, where you work, ` +
          `your hours — shown on /t/{web address} and given to search engines) and **Dates and money** (en-US unless a ${noun} picks another). ` +
          `Each ${noun}'s /t/{web address} is now a small website: its name and tagline, one big button${answers.includeEstimator ? " (Get an instant estimate)" : ""}, ` +
          `${answers.includeEstimator ? "its price book's website products with \"from $X\", " : ""}the other pages it offers customers, and how to reach it.`,
        `The ${noun} dashboard shows Today, New leads, Money owed and Paid this week ` +
          "(src/server/dashboard.ts, generated for your features) — no more grid of links that repeats the sidebar.",
      );
    }
    if (answers.businessModel !== "none") {
      notes.push(
        "Plans read in owner language: each plan's description is its one-line promise (src/plans.ts), the plans pages lead with " +
          "\"Everything included\" and the few numbers in `HEADLINE_FEATURES` (src/plans.ts), and the rest sit under \"What's included\". " +
          "The plans pages open on US dollars where the record prices in them (`DEFAULT_CURRENCY`). Run `pnpm db:seed:plans` if you changed the record.",
      );
    }
    if (companies && answers.includeComms) {
      notes.push(
        `With no email provider set up, a ${noun}'s emails no longer use up its sending allowance (they are logged as skipped, never held or failed, ` +
          "and raise no alerts): src/server/comms-senders.ts asks the allowance only when email can actually leave.",
      );
    }
  }
  // 0.35.0 — the customer list (`create-app add customers`). A project made
  // before it has no customer list until it is added; one that has it gets the
  // tables and the backfill.
  if (crossed("0.35.0") && answers.includeCustomers) {
    notes.push(
      "One customer list (@adminigloo/customers 0.1, with @adminigloo/invoicing 0.6 and @adminigloo/comms 0.5). **Before you deploy, run " +
        "node_modules/@adminigloo/customers/sql/customers-0.1.0.sql** (or the statements `pnpm db:generate` writes; safe twice): it adds the customers, " +
        "customer_addresses, customer_links and customer_merges tables and changes nothing else.",
      `Then run \`pnpm customers:backfill\` once against each database: it puts every quote, visit, invoice, call, order and message ${companies ? `each ${noun}` : "the business"} already has on its customer's timeline, finding or creating each customer by email, else phone${companies ? ` — always inside its own ${noun}` : ""}. Safe to run again. New ones are linked as they happen; customers are at ${companies ? "/app/customers" : "/admin/customers"}.`,
    );
  } else if (
    crossed("0.35.0") &&
    (answers.includeEstimator || answers.includeScheduling || answers.includeInvoicing || answers.includeBooking || answers.includeStore || answers.includeComms) &&
    (companies || answers.adminShell !== "none")
  ) {
    notes.push(
      "New in 0.35: one customer list — each customer once, with every quote, visit, invoice, call, order and message of theirs on one timeline, " +
        "search, merge, and CSV import and export. `npx @adminigloo/create-app add customers`, then `pnpm customers:backfill`.",
    );
  }
  // 0.34.0 — getting paid, part 2: a store of its own (`create-app add store`).
  // Any project with commerce gets the 0.2 columns on orders; one with the store
  // gets the steps to take its first order.
  if (crossed("0.34.0") && (answers.includeStore || answers.businessModel !== "none")) {
    notes.push(
      "@adminigloo/commerce 0.2 adds a store of its own for every business. **Before you deploy, run " +
        "node_modules/@adminigloo/commerce/sql/upgrade-0.1-to-0.2.sql and node_modules/@adminigloo/catalog/sql/upgrade-0.2-to-0.3.sql** (or the statements `pnpm db:generate` writes; both safe twice): they add product_variants.held, " +
        "orders.refunded_minor, the order flags and email marks, and the store_checkouts, store_alerts and store_settings tables, and keep every existing order and product." +
        (answers.businessModel !== "none" ? " This site's own plans and products stay in the catalog under \"*\"; its checkout now refuses any product that isn't one of them." : ""),
    );
    if (answers.includeStore) {
      notes.push(
        (companies
          ? `Each ${noun} adds its products at /app/store and connects its own Stripe account at /app/payments; its store is /t/{web address}/store. `
          : "Add products at /admin/store; the store is /store. ") +
          "The store needs no new Stripe webhook events: it reads the ones card payments already listen to" +
          (answers.includeInvoicing ? "." : " — set up the endpoint as below."),
      );
      if (!answers.includeInvoicing) notes.push(cardPaymentsSetup(answers, "####").trim());
    }
  }
  // 0.33.0 — getting paid, part 1: customers pay invoices and deposits online.
  if (crossed("0.33.0") && answers.includeInvoicing) {
    notes.push(
      "Invoices can be paid by card now (@adminigloo/invoicing 0.5, @adminigloo/stripe 0.4). **Before you deploy, run " +
        "node_modules/@adminigloo/invoicing/sql/upgrade-0.4-to-0.5.sql and node_modules/@adminigloo/stripe/sql/upgrade-0.3-to-0.4.sql** " +
        "(or the statements `pnpm db:generate` writes; both safe twice): they add the deposit columns, the payment flag, invoice_checkouts " +
        "and stripe_connected_accounts, and keep every row. Existing invoices ask no deposit until you set one.",
      // The whole setup, the same words as README and DEPLOYMENT ("Taking card payments").
      cardPaymentsSetup(answers, "####").trim(),
    );
  }
  // 0.32.0 — Tenancy 2b-4c: book a call, a new answer (`create-app add booking`).
  // Nothing to move for a project that didn't have it; one that wired
  // @adminigloo/booking 0.1 by hand gets the steps.
  if (crossed("0.32.0") && answers.includeBooking) {
    notes.push(
      "Book a call runs on @adminigloo/booking 0.2's own handlers (src/server/booking.ts). If you had booking 0.1 tables already, " +
        "**run node_modules/@adminigloo/booking/sql/upgrade-0.1-to-0.2.sql BEFORE you deploy** — 0.2 on a 0.1 database fails every booking " +
        "request — in place of the booking statements `pnpm db:generate` wrote (safe twice): it adds booking_hosts.user_id, " +
        "booking_bookings.reminded_at and booking_bookings.reminder_attempts and keeps every row. A site that passed a fixed tenantId to 0.1 keeps passing " +
        "the same one; this project's calls are written for " +
        (companies ? `each ${noun}'s own id.` : '"primary" (BOOKING_TENANT in src/server/booking.ts).'),
      (companies
        ? `Each ${noun} sets up its calls at /app/calls: add someone from the team to take calls (they must already be a member), their weekly ` +
          `hours and a call type, then share /t/{web address}/book. Only owners and admins change hours, people and call types.`
        : "Set up calls at /admin/calls: add who takes calls, their weekly hours and a call type, then share /book.") +
        (answers.includeEmail
          ? " Confirmations, moves, cancellations and a reminder the day before go out with RESEND_API_KEY set; the reminder runs from /api/cron/booking (it needs CRON_SECRET)."
          : " This project has no email, so nobody is emailed about a call (`create-app add email`); the confirmation page's private link is the one to keep."),
    );
  }
  // 0.31.0 — Tenancy 2b-4b: the search check and AI mentions, per company, on
  // their packages' own handlers (the tRPC seo and aeo routers are gone).
  if (crossed("0.31.0") && answers.includeSeoReports) {
    notes.push(
      "The search check runs on @adminigloo/seo-reports 0.2's own handlers now; the tRPC `seo` router is gone. After `pnpm db:generate`, " +
        "replace the seo_reports statements in the migration it wrote with node_modules/@adminigloo/seo-reports/sql/upgrade-0.1-to-0.2.sql " +
        "(safe twice): your old reports become this site's own, at /admin/seo, on the new staff keys staff.seo_reports.view and staff.seo_reports.run.",
      ...(companies
        ? [
            `Each ${noun} now checks its own pages and websites from /app/website (owners and admins press Check now)` +
              (answers.businessModel === "subscription" || answers.businessModel === "both"
                ? ', with its plan\'s "Check now presses a month" (src/plans.ts; run `pnpm db:seed:plans` after setting them). The weekly check is free.'
                : " (20 a month)."),
          ]
        : []),
      "A check only reads public addresses: on a laptop, NEXT_PUBLIC_APP_URL=http://localhost:3000 is refused on purpose. The weekly re-check is " +
        "/api/cron/search-check (in vercel.json; it needs CRON_SECRET).",
    );
  }
  if (crossed("0.31.0") && answers.includeAeo) {
    notes.push(
      "AI mentions runs on @adminigloo/aeo 0.2's own handlers now; the tRPC `aeo` router and src/server/aeo-asker.ts are gone (move anything " +
        "you wired there into src/server/ai-mentions.ts). After `pnpm db:generate`, replace the aeo statements in the migration it wrote with " +
        "node_modules/@adminigloo/aeo/sql/upgrade-0.1-to-0.2.sql (safe twice). The questions you kept under the old fixed business become this " +
        "site's own (at /admin/aeo) with: `update aeo_queries set tenant_id = '*' where tenant_id = 'primary'; update aeo_checks set tenant_id = '*' " +
        "where tenant_id = 'primary'; update aeo_profiles set tenant_id = '*' where tenant_id = 'primary';`",
      answers.includeAi
        ? "Each check asks Claude Haiku 4.5 with web search — its cost is estimated; see /admin/aeo for the measured average. Every check is held " +
            "against the month's AI, AI_MENTIONS_DAILY_CENTS and AI_SITE_DAILY_CENTS before it's asked, and recorded in ai_usage as aeo_check, web " +
            "searches priced in (@adminigloo/ai 0.3). Each tracked question is re-asked weekly by /api/cron/ai-mentions (it needs CRON_SECRET)" +
            (answers.businessModel === "subscription" || answers.businessModel === "both"
              ? '; plans now sell "questions tracked by AI mentions" and "AI mention checks a month" (run `pnpm db:seed:plans`).'
              : ".")
        : "This project has no AI, so questions are kept but never asked: `create-app add ai` switches checks on.",
    );
  }
  // 0.29.0 — Tenancy 2b-3: an assistant per company. The tables gain a
  // company column; 0.8's one assistant becomes the site's own ("*").
  if (crossed("0.29.0") && answers.includeAssistant) {
    notes.push(
      "The assistant's tables gain a company on every row (assistant 0.9). After `pnpm db:generate`, replace the " +
        "assistant statements in the migration it wrote with node_modules/@adminigloo/assistant/sql/upgrade-0.8-to-0.9.sql " +
        "(safe twice): your one assistant becomes this site's own, at /admin/assistant. If your own chat route used " +
        "another assistant id, run `select set_config('assistant.upgrade_tenant', '<that id>', false);` first, in the same session.",
      ...(companies
        ? [
            `Each ${noun} now has its own assistant: the button on its pages, and what it knows at /app/assistant. Its ` +
              "monthly allowance is ASSISTANT_MONTHLY_MESSAGES in src/server/assistant.ts (its cents cap follows from it: assistantCentsCap)" +
              (answers.businessModel === "subscription" || answers.businessModel === "both"
                ? ', or "AI assistant messages a month" on its plan (src/plans.ts).'
                : "."),
          ]
        : []),
      ...(answers.includeAi
        ? [
            "AI now calls Claude Haiku 4.5 by default (src/server/ai.ts, AI_MODEL; the assistant's is ASSISTANT_MODEL), and " +
              "the whole site's AI stops for the day at AI_SITE_DAILY_CENTS. Raise it as you grow.",
          ]
        : []),
    );
  }
  // 0.26.0 — Tenancy 2b-2a: a feedback board per company (review H1: the
  // upgrade must keep the site's own board, its tickets and its key).
  if (crossed("0.26.0") && answers.includeFeedback) {
    notes.push(...feedbackUpgradeNotes(answers));
  }
  // 0.25.0 — billing 0.3: every company is charged a plan (review H4: an
  // upgraded project would otherwise close every company older than the
  // trial the moment it deploys).
  if (crossed("0.25.0") && companies && (answers.businessModel === "subscription" || answers.businessModel === "both")) {
    notes.push(
      `Every ${noun} now needs a plan. BEFORE you deploy this, set PLANS_ENFORCED_FROM to today's date (YYYY-MM-DD) ` +
        `in Vercel (Production and Preview): every existing ${noun} then gets a fresh free trial from today instead of ` +
        `being closed the moment this goes live. Give anyone who should keep going for free months with Give free months ` +
        `(Admin -> ${tenantLabel(answers)} plans), and set your prices in src/plans.ts.`,
    );
  }
  // 0.24.0 — Tenancy 2b-1: alerts and files.
  if (crossed("0.24.0")) {
    if (answers.includeStorage) {
      notes.push(
        "Photos and files are private now. In Vercel, connect a SECOND Blob store with access Private, " +
          "with the environment variable prefix BLOB_PRIVATE (it gives BLOB_PRIVATE_READ_WRITE_TOKEN), and redeploy " +
          '(DEPLOYMENT.md, "Photos and files"). Keep the store you have: it holds the logos. Until the private one is ' +
          "connected, new photos and files can't be added, and the screens say so.",
        "The files cron (/api/cron/files) moves the photos and files the old version kept at public addresses into " +
          "the private store, a batch every run; /setup says how many are left, and /admin/errors is told when a run " +
          "didn't finish. Same files, same links.",
        companies
          ? `Files your staff added on the old /admin/files page belong to no ${noun}, and no screen lists them now. ` +
              `To give them to one ${noun}, run once (its id is on /admin/companies): ` +
              `update stored_files set tenant_id = '<${noun} id>' where tenant_id = '*';  ` +
              `They are then on that ${noun}'s Files page. Either way the files cron makes them private.`
          : "Files staff added on the old Files page are the business's again after one statement, run once: " +
              "update stored_files set tenant_id = 'primary' where tenant_id = '*';  " +
              "Until then the Files page doesn't list them. Either way the files cron makes them private.",
      );
    }
    if (answers.includeNotifications) {
      notes.push(
        `Alerts are ${companies ? `each ${noun}'s own` : "each person's own"} now, and who hears about new work is chosen in Alert settings ` +
          `(${companies ? "/app/alerts/settings" : answers.adminShell !== "none" ? "/admin/alerts/settings" : "the admin panel"}). ` +
          "The old per-feature \"send new-request alerts to\" lists aren't read any more: choose the people again there. " +
          "The old inbox's entries aren't shown.",
      );
    }
  }
  return notes;
}

/** Where DEPLOYMENT.md's "Upgrading" section lists what each version crossed asks of a person. */
export const UPGRADE_NOTES_MARKER = "<!-- adminigloo:upgrade-notes -->";

/**
 * DEPLOYMENT.md §9's version notes, for this project's features (review
 * BUY-01): what `upgrade` prints, written down where the developer who runs
 * it will look again. Today one release: Tenancy 2a (create-app 0.23) to
 * Tenancy 2b-1.
 */
export function renderDeploymentUpgradeNotes(answers: Answers): string {
  // The 2b-1 section's own notes: the 0.26 (feedback) ones get a section of their own below.
  const later = new Set(upgradeNotesFor(answers, "0.25.0"));
  const notes = upgradeNotesFor(answers, "0.23.0").filter((note) => !later.has(note));
  const companies = answers.tenantNoun !== "none";
  const shell = answers.adminShell !== "none";
  // What 2a wrote that 2b-1 retires, for this project's answers (checked
  // against the real 2a generator's output by the upgrade run).
  const retired = [
    ...(answers.includeNotifications
      ? ["src/server/notify.ts", "src/server/routers/notifications.ts", ...(companies && shell ? ["app/admin/inbox/page.tsx"] : [])]
      : []),
    ...(answers.includeStorage
      ? ["src/server/blob-store.ts", "src/server/routers/files.ts", "app/api/files/route.ts", ...(companies && shell ? ["app/admin/files/page.tsx"] : [])]
      : []),
  ];
  return [
    "### From Tenancy 2a (create-app 0.23) to Tenancy 2b-1 (alerts and files)",
    "",
    `\`upgrade\` raises every package to its 2b-1 version${retired.length > 0 ? ` and removes the files 2b-1 retired (${retired.map((path) => `\`${path}\``).join(", ")}), replaced by this version's alerts and files` : ""}. After it:`,
    "",
    ...(notes.length > 0 ? notes.map((note) => `- ${note}`) : ["- Nothing more: this project has neither alerts nor files."]),
    "",
    ...(answers.includeFeedback
      ? [
          "### From create-app 0.25 to 0.26 (a feedback board per business)",
          "",
          "`upgrade` raises feedback and the feedback widget and removes the retired feedback router (`src/server/routers/feedback.ts`). After it:",
          "",
          ...feedbackUpgradeNotes(answers).map((note) => `- ${note}`),
          "",
          // Feedback 0.11: additions only, so drizzle-kit's own migration is right.
          "### From create-app 0.26 to 0.27 (the complete feedback board)",
          "",
          "`upgrade` raises feedback to 0.11 and removes `src/components/FeedbackSettings.tsx`: the settings pages now show the package's own screens. After it:",
          "",
          "- Run `pnpm db:generate`, then `pnpm db:migrate`. It only adds: four ticket columns (who it's assigned to, where it came " +
            "from, who on the team filed it, whether the customer is emailed about it), the activity trail's table, and " +
            "a table that remembers each board was set up (so deleted defaults never come back). Without drizzle-kit, the same change is " +
            "node_modules/@adminigloo/feedback/sql/upgrade-0.10-to-0.11.sql.",
          "- Tickets assigned by a typed name before are linked to the person with that name the first time each board opens (when exactly one person has it); any other name stays its own choice in the Assigned-to filter, \"(not linked)\", until you pick a person.",
          "",
          // Feedback 0.12: additions only again.
          "### From create-app 0.27 to 0.28 (epics on the feedback boards)",
          "",
          "`upgrade` raises feedback to 0.12 and adds the epics pages (/app/feedback/epics for each " +
            (companies ? "company" : "business") +
            "'s board where there is one, /admin/feedback/epics for this site's own). After it:",
          "",
          "- Run `pnpm db:generate`, then `pnpm db:migrate`. It only adds: the epics table, a ticket's epic, and a column's " +
            "\"waiting on someone else\" flag (off for every column). Without drizzle-kit, the same change is " +
            "node_modules/@adminigloo/feedback/sql/upgrade-0.11-to-0.12.sql.",
          "- Mark a column like \"Waiting on customer\" as waiting in Feedback settings, and epics count its tickets as waiting.",
          "",
        ]
      : []),
  ].join("\n");
}

/**
 * Feedback's steps from create-app 0.25 to 0.26 (Tenancy 2b-2a, review H1):
 * the old board — every ticket and the site's feedback key — becomes this
 * site's own, through feedback's shipped upgrade SQL, because drizzle-kit's
 * generated migration can't tell which rows are the site's.
 */
export function feedbackUpgradeNotes(answers: Answers): string[] {
  const companies = answers.tenantNoun !== "none";
  const noun = tenantLabel(answers).toLowerCase();
  return [
    "Feedback boards belong to a business now, and your old board becomes this site's own. Run `pnpm db:generate`, " +
      "then open the migration it wrote and replace its feedback_* statements with the contents of " +
      "node_modules/@adminigloo/feedback/sql/upgrade-0.9-to-0.10.sql: that file moves every old ticket and the site's " +
      "feedback key onto this site's own board (/admin/feedback), whatever business the old issue-key command filed " +
      "them under, so the feedback button keeps working and no business sees reports that weren't sent to it. Then " +
      "`pnpm db:migrate`, and `pnpm db:seed` for the new staff.feedback.* keys.",
    ...(companies
      ? [
          `The old \`pnpm feedback:issue-key <slug>\` made a ${noun} for the slug you gave it if none existed. If that ` +
            `${noun} is only there because of the key, delete it from the operator console.`,
        ]
      : []),
  ];
}

/**
 * What switching an answer means for a person (create-app 0.39): the steps no
 * file can take when `upgrade --audience` / `--set` changes what the project
 * is. Empty when nothing switched.
 */
export function switchNotesFor(before: Answers, after: Answers): string[] {
  const notes: string[] = [];
  const toConsumers = !consumerProduct(before) && consumerProduct(after);
  const fromConsumers = consumerProduct(before) && !consumerProduct(after);
  const shopBefore = before.businessModel === "one-time" || before.businessModel === "both";
  const shopAfter = after.businessModel === "one-time" || after.businessModel === "both";
  if (toConsumers) {
    notes.push(
      "This project's customers are now PEOPLE, each signing up as themselves (--audience consumers): every account is one " +
        "person's. The team page, /members, /invite and the invitation email are gone, the seat limit of one refuses any " +
        "invitation, no role — the owner included — holds the invite, remove, change-role or hand-over keys, and each person " +
        "can act only in their own account: the server refuses any other account's id, so a membership left from before can't " +
        "reach somebody else's plan.",
      onePersonPerAccountNote(),
      "Plans are each person's now: `requireEntitlement(feature)` (src/server/access.ts) and `<Entitled feature>` read the " +
        "person's OWN account, and the founder sees who pays for what at /admin/billing/subscribers and on the dashboard " +
        "(subscribers by plan, MRR and ARR, new and canceled, failed payments, free to paid).",
    );
  }
  if (fromConsumers) {
    notes.push(
      "Accounts can have teams again (--audience " + after.audience + "): the owner and admins of each account may invite people " +
        "into it. `pnpm db:seed` gives the shipped roles their invite, remove, change-role and hand-over keys back. Anyone the " +
        "consumer seed suspended from somebody else's account stays suspended: invite them again if they belong there.",
    );
  }
  if (shopBefore && !shopAfter && after.businessModel !== "none") {
    notes.push(
      "No shop any more (--model " + after.businessModel + "): /products, /checkout, /account/orders, the product builder, " +
        "license keys and seed-shop are gone, and so are the catalog and commerce packages — and their tables, listed above.",
    );
  }
  return notes;
}

/**
 * One person per account, in the DATABASE too (create-app 0.39, review): what
 * `pnpm db:seed` does in a consumers project, said the same way by the version
 * note and the switch note (so an upgrade that is both says it once).
 */
export function onePersonPerAccountNote(): string {
  return (
    "Run `pnpm db:seed` (every deploy runs it too). In a consumers project it takes the invite, remove, change-role and " +
    "hand-over keys back from the shipped roles in the database and seals them, so no per-person setting can give them back " +
    "(a role you customized is left as it is, and the seed names it), and it suspends anyone who is a member of somebody " +
    "else's account — an invitation accepted while the project was --audience business — naming each one in its output."
  );
}

/**
 * A switch never rewrites src/plans.ts (review): said when this version's
 * sample differs, so it is beside it as src/plans.ts.new.
 */
export function planRecordSwitchNote(after: Answers): string {
  return (
    "src/plans.ts wasn't rewritten — a switch never does: its tiers are the ones people are subscribed to, and a tier missing " +
    "from it makes that person's next Stripe event fail. This version's sample is beside it as src/plans.ts.new" +
    (personalPlans(after)
      ? ": read it for `free:` (what an account with no plan gets, which the plan check, the pricing page and the plan chooser " +
        "all read) and `onSale: \"coming\"` (shown with its price, never sold), and add them to your own tiers where they fit."
      : ": take what you want from it into your own tiers.") +
    " Then delete the .new."
  );
}
