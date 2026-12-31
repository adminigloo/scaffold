/**
 * Every question the generator asks, and the shape the emitter consumes.
 *
 * Answers resolve at GENERATION time into a different set of files and
 * dependencies. Nothing here becomes a conditional in the emitted app — a
 * generated project that carries `if (features.stripe)` is a template with
 * extra steps, and the branches rot the moment one client edits them.
 */

/**
 * EVERY VALUE EACH ANSWER CAN TAKE, as data rather than as a union spelled out
 * in three places.
 *
 * The types below are derived from these tuples, so a sixth tenant noun is one
 * edit here and not four — and, more to the point, anything that iterates the
 * answer space picks it up automatically. That is load-bearing: the guarantee
 * "the generator can produce every configuration" is only worth having if
 * "every" is computed from the option sets rather than restated by hand beside
 * them, where the restatement is one value short the day after somebody adds
 * one and nothing says so.
 *
 * `cli.ts` validates flags against exactly these arrays, so a value the CLI
 * accepts is a value the sweep generates, and there is no third list.
 */
export const TENANT_NOUNS = [
  "Organization",
  "Company",
  "Workspace",
  "Team",
  "none",
] as const;
export const BUSINESS_MODELS = ["none", "one-time", "subscription", "both"] as const;
export const ADMIN_SHELLS = ["none", "minimal", "full"] as const;
/**
 * WHO SIGNS UP to a project with no companies (`--tenant-noun none`), billing
 * 0.5. "business": the people are one business's staff, working at /admin
 * (every project made before 0.5 is this). "consumers": the people are the
 * customers — each signs up as themselves, their own invisible workspace is
 * what pays, plans are enforced per person, and nobody shares an account.
 */
export const AUDIENCES = ["business", "consumers"] as const;

export type BusinessModel = (typeof BUSINESS_MODELS)[number];
export type Audience = (typeof AUDIENCES)[number];
export type AdminShell = (typeof ADMIN_SHELLS)[number];
export type TenantNoun = (typeof TENANT_NOUNS)[number];

/**
 * WHERE THE SERVER FUNCTIONS RUN, from where the database is (igloo upstream
 * #10). Vercel runs a project's functions in iad1 (Washington, D.C.) unless
 * `vercel.json` says otherwise; a Neon project made in aws-us-west-2 (Oregon)
 * then pays a cross-country round trip on every query. One back office measured
 * about 1.6 s per imported row, twenty queries each, before it pinned pdx1.
 *
 * Neon's region id → the Vercel function region next to it. Only Neon's AWS
 * regions: for any other, set `regions` in vercel.json by hand (DEPLOYMENT.md).
 */
export const VERCEL_REGION_FOR_NEON = {
  "aws-us-east-1": "iad1",
  "aws-us-east-2": "cle1",
  "aws-us-west-2": "pdx1",
  "aws-eu-central-1": "fra1",
  "aws-eu-west-2": "lhr1",
  "aws-ap-southeast-1": "sin1",
  "aws-ap-southeast-2": "syd1",
  "aws-sa-east-1": "gru1",
} as const;

export type NeonRegion = keyof typeof VERCEL_REGION_FOR_NEON;

export const NEON_REGIONS = Object.keys(VERCEL_REGION_FOR_NEON) as readonly NeonRegion[];

/** The Vercel function region for a Neon region, or null when none was given (Vercel's own default, iad1). */
export function vercelRegionFor(neonRegion: string | undefined): string | null {
  if (neonRegion === undefined) return null;
  return Object.prototype.hasOwnProperty.call(VERCEL_REGION_FOR_NEON, neonRegion) ? VERCEL_REGION_FOR_NEON[neonRegion as NeonRegion] : null;
}

export interface Answers {
  /** Directory and package name. Lowercase, url-safe. */
  readonly projectName: string;
  /** What a customer organisation is called throughout the UI. */
  readonly tenantNoun: TenantNoun;
  /**
   * Who signs up, in a project with no companies (`--tenant-noun none`):
   * "business" (one business's staff, the default, and every project made
   * before billing 0.5) or "consumers" (people who are the customers: each
   * person's own workspace pays for plans, per person; there is no team page
   * and nobody can invite anyone in; the founder sees them at
   * /admin/billing/subscribers). Always "business" with companies.
   */
  readonly audience: Audience;
  readonly businessModel: BusinessModel;
  readonly adminShell: AdminShell;
  readonly includeAi: boolean;
  readonly includeEmail: boolean;
  /**
   * In-app feedback: the end-user widget, the key-authenticated intake API,
   * and — when there is an admin shell to put them in — the staff queue and
   * Kanban board that triage what arrives.
   *
   * A boolean like `includeAi` rather than a shape of its own, because the
   * only structural fork inside it (does the triage UI exist?) is already
   * answered by `adminShell`, exactly the way `catalog-admin` reads two
   * answers rather than inventing a third.
   *
   * DEFAULTS TO FALSE. The widget does not mount until a client key is issued
   * and pasted into ADMINIGLOO_FEEDBACK_KEY, so a default-on feedback feature
   * would put an intake API and an empty queue in every internal tool that
   * never asked for one — surface with nothing behind it.
   */
  readonly includeFeedback: boolean;
  /**
   * SEO & AEO self-audits: the site crawling its own sitemap and scoring how
   * search engines and answer engines will read it, receipts in the app's own
   * database. The staff report page rides `adminShell`, the same fork
   * feedback's triage UI takes.
   *
   * DEFAULTS TO FALSE, but for a different reason than the others: the audit
   * has no credential to wait for — it would work on first boot. It is off by
   * default because it is a SELLABLE feature, and the generator's rule is
   * that what is for sale arrives by being asked for.
   */
  readonly includeSeoReports: boolean;
  /**
   * ALERTS (Tenancy 2b-1): a bell in the header with each person's own
   * alerts in the company they're working in — a new lead, a quote answered,
   * a visit request, a customer moving a visit, an invoice opened, paid or
   * overdue, an email that didn't go, a teammate who joined or left — each
   * person's choice of "In the app" or "In the app and by email", and one
   * place where the owner picks who hears about new work.
   *
   * THE PRODUCERS ARE WIRED, not left for the project: every installed
   * feature's events reach the alerts (src/server/alerts.ts), the office
   * emails go to the people Alert settings name, and the alerts cron sends
   * what a request couldn't and produces the time-based ones (a request
   * about to lapse, an invoice gone overdue). In both modes: a single
   * business's staff get the same bell.
   *
   * DEFAULTS TO FALSE: a business that installs no feature has nothing to be
   * alerted about, and the bell is a promise.
   */
  readonly includeNotifications: boolean;
  /**
   * PHOTOS AND FILES (Tenancy 2b-1): each company's files, PRIVATE by
   * default — served only through its signed-in screens or a short-lived
   * signed link — on its visits, estimates and invoices (a crew member adds
   * them from their phone at the job), the customer's estimate photo kept
   * privately with the estimate, the logo uploaded in company settings (the
   * one public file, under an unguessable address), and a Files screen that
   * says "Using X of Y" against a per-company allowance.
   *
   * Two Vercel Blob stores (a private one and the public one); with neither
   * token, and outside production, files are kept on this computer's disk so
   * a laptop works with nothing set.
   *
   * DEFAULTS TO FALSE: a business with no visits, estimates or invoices has
   * little to keep, and every stored byte costs somebody.
   */
  readonly includeStorage: boolean;
  /**
   * The AI assistant for the team, behind sign-in: a personality stored as
   * versioned, revertible database rows an admin edits without a deploy,
   * house rules, a glossary and a change log — and the routes that serve it
   * (Tenancy 2b-3): each company's own at /api/app/{id}/assistant with its
   * settings at /app/assistant, and this site's own for its staff at
   * /api/admin/assistant, both on @adminigloo/assistant's handlers
   * (src/server/assistant.ts). The staff editor rides `adminShell`.
   *
   * DEFAULTS TO FALSE, and independent of `includeAi`: the settings, the
   * editor and both routes are generated either way. With --ai the chat
   * answers with a model; without it the chat says it isn't switched on.
   */
  readonly includeAssistant: boolean;
  /**
   * THE PUBLIC SITE ASSISTANT (create-app 0.50, @adminigloo/site-assistant): an
   * anonymous visitor's chat on the public pages, answering from the site's
   * own pages and checked against them before anyone reads it. One JSON route
   * (/api/assistant), the four config files of a made-up demo business in
   * src/assistant/, the corner launcher from @adminigloo/assistant-widget/site,
   * its tests on the fake provider and docs/assistant-testing.md.
   *
   * PART OF THE --ai CONFIGURATION: it needs the model, the rate table and the
   * ledger --ai brings, and is refused without it. OFF BY DEFAULT, and dark
   * when on: SITE_ASSISTANT_PUBLIC ships unset, so the route answers 503 and
   * the launcher is hidden until the owner sets it to "on".
   */
  readonly includeSiteAssistant: boolean;
  /**
   * Does this project have a PUBLIC FACE — a landing page, a pricing page, a
   * privacy policy — or is it only the application behind the sign-in?
   *
   * ITS OWN QUESTION, because nothing else already asked answers it. A project
   * that sells is not necessarily one anybody markets: a B2B tool sold on a call
   * still charges a card and still needs terms. A project that sells nothing
   * still has a landing page, because "landing page" and "shop" are different
   * things. And an internal admin tool has neither, so `/` is better spent on
   * the orientation page than on a hero somebody has to delete.
   *
   * IT SELECTS COPIED SOURCE AND NOTHING ELSE — no package, no table, no
   * environment variable — which is exactly what `adminShell` does, and the
   * precedent that makes this a legitimate answer rather than a flag bolted on
   * to dodge a decision.
   *
   * DEFAULTS TO FALSE. Marketing copy is the one thing in a generated project
   * that is certainly wrong on arrival: every string is a claim about a product
   * only the client can make. Turning it on by default would put placeholder
   * claims at `/` of every internal tool this firm generates. The SEO half is
   * deliberately NOT behind this answer — see `renderSeoModule` — because a
   * staging deployment that gets indexed is a harm, and a harm must not be
   * opt-in.
   */
  readonly includeMarketing: boolean;
  /**
   * FIELD-SERVICE FEATURES — the quote → book → bill spine plus the two around
   * it, each a standalone, composable overlay. They are the testbed's
   * @__SCOPE_NAME__/{estimator,scheduling,invoicing,comms,aeo} packages, wired
   * the same way the other suite features are: a server half (router + any
   * app-owned glue) on the answer alone, an admin page half gated on the shell.
   *
   * Each stands alone. Where two are selected together the generator writes
   * the glue between them into GENERATED modules — a booking request
   * acknowledged through comms (src/server/scheduling-notify.ts); an estimate
   * emailed through comms, its photo kept through storage, read through the
   * --ai model, an accepted quote booking the visit and becoming an invoice
   * (src/server/estimator-notify.ts, src/server/estimator-services.ts) —
   * because a static overlay cannot conditionally depend on a sibling overlay.
   * Glue nothing generates yet (a citation check asking the app's model) is a
   * degrading stub the project wires, the rule notifications follows.
   */
  readonly includeEstimator: boolean;
  readonly includeScheduling: boolean;
  readonly includeInvoicing: boolean;
  readonly includeComms: boolean;
  readonly includeAeo: boolean;
  /**
   * WEBSITE VISITS (Tenancy 2b-4a): first-party, cookieless visit counts —
   * where visitors came from (search, AI assistants by name, other sites),
   * which pages they read, which AI crawlers read them — with the business's
   * own people left out (@adminigloo/audience comes with it).
   *
   * In a companies project EACH COMPANY has its own: its pages here
   * (/t/{web address}) are counted for it, it registers its own website and
   * pastes one line to count that too, and it reads its numbers at
   * /app/website. This site's own numbers are at /admin/analytics. A single
   * business counts its one site, as the reference site does.
   *
   * DEFAULTS TO FALSE: it is a sellable feature, and what is for sale arrives
   * by being asked for (the SEO reports' rule).
   */
  readonly includeAnalytics: boolean;
  /**
   * SEARCH AND AI-ANSWER BASICS (Tenancy 2b-4a), through @adminigloo/seo:
   * page titles with the brand once, canonical addresses, robots.txt that
   * names the AI crawlers, a sitemap. In a companies project each company's
   * public pages (/t/{web address}) get their own title, description,
   * canonical address and LocalBusiness details from its company profile, and
   * are listed in the sitemap — token pages stay out of search.
   *
   * Without it the project keeps its own, thinner SEO (src/seo.ts), and a
   * company's pages stay out of search (Tenancy 2a, D17).
   */
  readonly includeSeo: boolean;
  /**
   * BOOK A CALL (Tenancy 2b-4c): a booking page where customers pick a time
   * for a call with the business — its people, their weekly hours, time off,
   * holidays and call types — with a private link to move or cancel, calendar
   * files, and reminders. With companies, each company's own: its calls at
   * /app/calls and its booking page at /t/{web address}/book. One business:
   * /admin/calls and /book.
   */
  readonly includeBooking: boolean;
  /**
   * A STORE OF ITS OWN (getting paid, part 2): the business sells its own
   * products online — name, price, photo, stock — with a cart, Stripe's
   * checkout and an orders list. With companies, each company's own: its
   * products and orders at /app/store, its store at /t/{web address}/store,
   * paid into its own connected Stripe account (as invoices' Pay now is).
   * One business: /admin/store and /store, on its own Stripe keys.
   *
   * Not the same as --model one-time, which is THIS SITE selling its own
   * catalog. DEFAULTS TO FALSE: it is a sellable feature.
   */
  readonly includeStore: boolean;
  /**
   * ONE CUSTOMER LIST (create-app 0.35, @adminigloo/customers): each
   * customer once — their emails, phones, addresses and notes — with every
   * quote, visit, invoice, call, order and message that is theirs on one
   * timeline. With companies, each company's own at /app/customers; one
   * business at /admin/customers. The features' glue finds or creates the
   * customer inside the company and links the record (src/server/customers.ts).
   *
   * ON BY DEFAULT WHENEVER A FIELD FEATURE IS (`customersByDefault`):
   * estimator, scheduling, invoicing, booking, the store or comms. --no-customers
   * turns it off.
   */
  readonly includeCustomers: boolean;
  /**
   * SOCIAL POSTS (create-app 0.41, @adminigloo/social): the app writes each
   * post — one draft per platform, in that platform's own format, with its
   * card images — into a queue; a person edits and approves; a person posts
   * them BY HAND and marks each posted with its link. Nothing posts by
   * itself, and no platform's API is called. Code writes every fact (the
   * person's own words); with --ai the model writes only the line on the
   * images and a short sign-off, metered against the month.
   *
   * With companies, each company's own at /app/posts (and this site's own at
   * /admin/posts, with an admin panel); one business at /admin/posts.
   * DEFAULTS TO FALSE: it is a sellable feature.
   */
  readonly includeSocial: boolean;
  /**
   * AD TAGS AND THE PRIVACY CHOICE (create-app 0.49, @adminigloo/analytics/ads):
   * the Meta, Google, TikTok and Pinterest tags on the public site's pages
   * (never on the sign-in, account, checkout or private-link pages), "Your
   * privacy choices" in the footer, a /privacy-choices page that names only
   * the platforms whose ID is set, and the ad conversion beside the email
   * sign-up. NOTHING LOADS until an ID is set in the environment
   * (NEXT_PUBLIC_META_PIXEL_ID and friends), so it is ON BY DEFAULT and inert
   * until the owner opens an ad account. Only where there is a public site
   * with a privacy page to point at (`adsOn`): --marketing, or a project that
   * takes money. --no-ads leaves every trace of it out.
   */
  readonly includeAds: boolean;
  /**
   * VISITOR EMAIL SIGN-UPS (create-app 0.49, @adminigloo/signups): the
   * "join the list" form on the landing page, the one-click unsubscribe
   * (RFC 8058) and its confirm page, the list's count and CSV export at
   * /admin/email-list, and a suppression list every bulk email consults. ON
   * BY DEFAULT WITH A MARKETING SITE AND AN ADMIN PANEL (`signupsByDefault`);
   * needs both (the form is on the landing page, the list is read under
   * /admin). Needs SIGNUPS_UNSUBSCRIBE_SECRET on a deployment.
   */
  readonly includeSignups: boolean;
  /**
   * CUSTOMER REVIEWS (create-app 0.49, @adminigloo/reviews): THIS SITE's own —
   * a /reviews page with the review form, every review landing "pending" for
   * staff to approve at /admin/reviews, the approved ones quoted on the
   * landing page and beside the pricing page's buttons (nothing below two
   * real reviews, never a made-up one), and the pricing page's Product
   * JSON-LD rated only from real approved reviews. Needs an admin panel. ON
   * BY DEFAULT FOR A SHOP (`reviewsByDefault`): --model one-time or both, or
   * a single business's --store.
   */
  readonly includeReviews: boolean;
  /**
   * PRINTED QR CODES (create-app 0.49, @adminigloo/analytics/qr): /q/<slug>,
   * a short link for a code printed on a flyer, sign or package, that always
   * lands on this site tagged utm_source=qr&utm_medium=physical (so a scan
   * counts as "offline", not "direct"), from the codes listed in src/qr.ts.
   * /q/ stays out of search. OFF BY DEFAULT: not every project prints codes.
   */
  readonly includeQr: boolean;
  /**
   * MARKETING PRO (create-app 0.5x, @adminigloo/analytics's `./server-conversions`
   * and `./ad-spend`, @adminigloo/seo's `./catalog-feed`): the bundle, as one
   * flip. Sends every browser ad conversion a second time from the server
   * (Meta CAPI, TikTok Events, GA4 Measurement Protocol) with the same event
   * id, at app/api/tracking/conversion; imports Meta ad spend on a daily cron
   * and reports Paid Campaigns/ROAS against it; adds Meta's and Pinterest's
   * domain-verification tags beside Google's and Bing's; and, with a catalog,
   * serves it as a product feed for Meta/Instagram Shop and Google Merchant
   * Center at /feeds/catalog.csv. Four admin panels under the ads admin
   * overlay: ad tag IDs, server-event status, ad spend + Paid Campaigns, and
   * the Market Readiness checklist.
   *
   * IMPLIES ADS (`adsOn`, below): there is nothing to send a server copy of
   * without the browser pixels this bundle extends, so turning this on turns
   * ads on too, the same one-flip-derives-another-flag shape `adsOn` already
   * uses for `hasPublicSite`. `--no-ads --marketing-pro` is not a contradiction
   * to refuse — ads simply wins. OFF BY DEFAULT: real secrets (an ad account,
   * a Conversions API token) are needed before it does anything live, and
   * every one of them is optional — unset, each platform's send is skipped,
   * named, and never thrown.
   */
  readonly includeMarketingPro: boolean;
  /**
   * The Neon project's region (`--neon-region aws-us-west-2`): vercel.json
   * then pins the server functions next to it (`"regions": ["pdx1"]`, see
   * VERCEL_REGION_FOR_NEON). Unset (the default, and every project made before
   * create-app 0.47): no `regions`, Vercel's own default (iad1).
   */
  readonly neonRegion?: NeonRegion;
  /** Scope the packages are published under. */
  readonly scope: string;
}

export const DEFAULT_ANSWERS: Answers = {
  projectName: "my-app",
  tenantNoun: "Organization",
  audience: "business",
  businessModel: "none",
  adminShell: "minimal",
  includeAi: false,
  includeEmail: false,
  includeFeedback: false,
  includeSeoReports: false,
  includeNotifications: false,
  includeStorage: false,
  includeAssistant: false,
  includeSiteAssistant: false,
  includeMarketing: false,
  includeEstimator: false,
  includeScheduling: false,
  includeInvoicing: false,
  includeComms: false,
  includeAeo: false,
  includeAnalytics: false,
  includeSeo: false,
  includeBooking: false,
  includeStore: false,
  includeCustomers: false,
  includeSocial: false,
  includeAds: true,
  includeSignups: false,
  includeReviews: false,
  includeQr: false,
  includeMarketingPro: false,
  scope: "@adminigloo",
};

/**
 * A combination of answers that generates a project which can't do what it
 * promises — refused, in plain words, before anything is written.
 */
/**
 * The customer list's default (create-app 0.35): on whenever a field feature
 * is — something that has customers — and there is somewhere to work it (a
 * company's /app, or one business's admin panel).
 */
export function customersByDefault(answers: Pick<Answers, "tenantNoun" | "adminShell" | "includeEstimator" | "includeScheduling" | "includeInvoicing" | "includeBooking" | "includeStore" | "includeComms">): boolean {
  const field =
    answers.includeEstimator || answers.includeScheduling || answers.includeInvoicing || answers.includeBooking || answers.includeStore || answers.includeComms;
  return field && (answers.tenantNoun !== "none" || answers.adminShell !== "none");
}

/**
 * Does this project have a PUBLIC SITE with a privacy page to point at — a
 * marketing site, or the legal pages a project that takes money always has?
 * The `legal` overlay's condition, and where ad tags can go.
 */
export function hasPublicSite(answers: Pick<Answers, "includeMarketing" | "businessModel">): boolean {
  return answers.includeMarketing || answers.businessModel !== "none";
}

/**
 * Ad tags and the privacy choice (create-app 0.49): asked for (the default,
 * or `--marketing-pro`, create-app 0.5x — see `includeMarketingPro`'s own
 * doc) and a public site to put them on.
 */
export function adsOn(answers: Pick<Answers, "includeAds" | "includeMarketing" | "businessModel" | "includeMarketingPro">): boolean {
  return (answers.includeAds || answers.includeMarketingPro) && hasPublicSite(answers);
}

/**
 * Does this project have a catalog to list — this site's own store, or a
 * business model that sells products of its own (one-time or both)? Plans
 * alone (`subscription`) have nothing a product feed can describe. The gate
 * `catalog-feed`'s route overlay and its package pull both read.
 */
export function hasCatalog(answers: Pick<Answers, "includeStore" | "businessModel">): boolean {
  return answers.includeStore || answers.businessModel === "one-time" || answers.businessModel === "both";
}

/** Email sign-ups' default (create-app 0.49): a landing page to put the form on, and an admin panel to read the list in. */
export function signupsByDefault(answers: Pick<Answers, "includeMarketing" | "adminShell">): boolean {
  return answers.includeMarketing && answers.adminShell !== "none";
}

/**
 * Reviews' default (create-app 0.49): on for a shop — this site's own
 * (--model one-time or both) or a single business's store — with an admin
 * panel to moderate them in. A companies project's stores are each
 * company's, and this release collects this site's own reviews only.
 */
export function reviewsByDefault(answers: Pick<Answers, "businessModel" | "includeStore" | "tenantNoun" | "adminShell">): boolean {
  const shop = answers.businessModel === "one-time" || answers.businessModel === "both" || (answers.includeStore && answers.tenantNoun === "none");
  return shop && answers.adminShell !== "none";
}

export class IncompatibleAnswersError extends Error {
  readonly name = "IncompatibleAnswersError";
}

/**
 * Refuse the answer sets that would ship a broken business.
 *
 * SCHEDULING NEEDS AN ADMIN PANEL. Online requests are accepted or declined
 * on the staff calendar, and crews open today's route there. A project
 * generated with `--scheduling --admin none` took bookings nobody could
 * answer — every one sat until it expired, after the customer had been told
 * "we'll confirm it soon" — and its next steps still pointed at three admin
 * pages that 404.
 */
export function assertAnswersCompatible(answers: Answers): void {
  // A region the table doesn't know would write no `regions` at all, quietly
  // leaving the functions a country away from the database. Refused instead.
  if (answers.neonRegion !== undefined && vercelRegionFor(answers.neonRegion) === null) {
    throw new IncompatibleAnswersError(
      `--neon-region ${String(answers.neonRegion)} isn't a Neon region create-app knows (${NEON_REGIONS.join(", ")}). ` +
        "Leave it out and set `regions` in vercel.json by hand (DEPLOYMENT.md, \"vercel.json regions\").",
    );
  }
  // THE PUBLIC SITE ASSISTANT (create-app 0.50) answers with a model: the key,
  // the rate table and the ledger it books each answer in all come with --ai.
  if (answers.includeSiteAssistant && !answers.includeAi) {
    throw new IncompatibleAnswersError(
      "The public site assistant needs --ai: it answers with a model, priced from src/server/ai.ts's MODEL_RATES and booked in ai_usage before the model is asked. " +
        "Use --ai with --site-assistant, or leave it off with --no-site-assistant.",
    );
  }
  // CONSUMERS SIGN UP AS THEMSELVES (billing 0.5): a project whose customers
  // are companies has no "consumers" — its people sign up into a company they
  // name. Refused rather than ignored, so the flag never silently does nothing.
  if (answers.audience === "consumers" && answers.tenantNoun !== "none") {
    throw new IncompatibleAnswersError(
      "--audience consumers is for a project whose customers sign up as themselves, with no companies: use it with --tenant-noun none. " +
        `With --tenant-noun ${answers.tenantNoun} each customer is a ${answers.tenantNoun.toLowerCase()} that pays its own plan; leave --audience out (it is "business").`,
    );
  }
  // BOOK A CALL, ONE BUSINESS, NEEDS AN ADMIN PANEL: its calls, hours and call
  // types are worked at /admin/calls. (A company's are at /app/calls, which
  // needs no shell.)
  if (answers.includeBooking && answers.tenantNoun === "none" && answers.adminShell === "none") {
    throw new IncompatibleAnswersError(
      "Booking calls needs an admin panel in a single-business project: the calls, the hours and the call types are worked at /admin/calls. " +
        "With --admin none nobody could see a booked call or set when people can book. Use --admin minimal (or full) with --booking.",
    );
  }
  // A STORE, ONE BUSINESS, NEEDS AN ADMIN PANEL: its products and orders are
  // worked at /admin/store. (A company's are at /app/store, which needs none.)
  if (answers.includeStore && answers.tenantNoun === "none" && answers.adminShell === "none") {
    throw new IncompatibleAnswersError(
      "A store needs an admin panel in a single-business project: the products, prices and orders are worked at /admin/store. " +
        "With --admin none nobody could add a product or see an order. Use --admin minimal (or full) with --store.",
    );
  }
  // THE CUSTOMER LIST, ONE BUSINESS, NEEDS AN ADMIN PANEL: it is worked at
  // /admin/customers. (A company's is at /app/customers, which needs none.)
  if (answers.includeCustomers && answers.tenantNoun === "none" && answers.adminShell === "none") {
    throw new IncompatibleAnswersError(
      "The customer list needs an admin panel in a single-business project: customers are looked up, edited, merged and imported at /admin/customers. " +
        "Use --admin minimal (or full) with --customers, or leave it off with --no-customers.",
    );
  }
  // SOCIAL POSTS, ONE BUSINESS, NEED AN ADMIN PANEL: they are written and
  // approved at /admin/posts. (A company's are at /app/posts, which needs none.)
  if (answers.includeSocial && answers.tenantNoun === "none" && answers.adminShell === "none") {
    throw new IncompatibleAnswersError(
      "Social posts need an admin panel in a single-business project: posts are written, approved and marked posted at /admin/posts. " +
        "With --admin none nobody could see a draft. Use --admin minimal (or full) with --social.",
    );
  }
  // EMAIL SIGN-UPS (create-app 0.49) need the landing page their form is on,
  // and an admin panel to read and export the list in.
  if (answers.includeSignups && !answers.includeMarketing) {
    throw new IncompatibleAnswersError(
      "Email sign-ups need the marketing site: the \"join the list\" form is on its landing page. " +
        "Use --marketing with --signups, or leave it off with --no-signups.",
    );
  }
  if (answers.includeSignups && answers.adminShell === "none") {
    throw new IncompatibleAnswersError(
      "Email sign-ups need an admin panel: the list's count and its CSV export are at /admin/email-list. " +
        "With --admin none nobody could read who signed up. Use --admin minimal (or full) with --signups, or --no-signups.",
    );
  }
  // REVIEWS (create-app 0.49) need an admin panel: every review lands
  // pending, and is approved (or not) at /admin/reviews.
  if (answers.includeReviews && answers.adminShell === "none") {
    throw new IncompatibleAnswersError(
      "Reviews need an admin panel: every review waits for a person to approve it at /admin/reviews before anyone sees it. " +
        "With --admin none no review would ever show. Use --admin minimal (or full) with --reviews.",
    );
  }
  if (answers.includeScheduling && answers.adminShell === "none") {
    throw new IncompatibleAnswersError(
      "Scheduling needs an admin panel: staff accept or decline online booking requests on its calendar, and crews open today's route there. " +
        "With --admin none every request would wait unanswered until it expired. Use --admin minimal (or full) with --scheduling.",
    );
  }
  // THE ESTIMATOR NEEDS ONE TOO, for the same reason: leads nobody can answer.
  // The price book is built, the lead is read and the quote is sent from the
  // staff screens. With --admin none the public page would price from an
  // empty catalog for ever, and a lead a customer saved would sit in a table
  // no page reads.
  if (answers.includeEstimator && answers.adminShell === "none") {
    throw new IncompatibleAnswersError(
      "The estimator needs an admin panel: the owner builds the price book there, and staff read each lead, edit it and send the quote from it. " +
        "With --admin none nothing could be priced and every saved estimate would go unanswered. Use --admin minimal (or full) with --estimator.",
    );
  }
}

export class InvalidProjectNameError extends Error {
  readonly name = "InvalidProjectNameError";
  constructor(value: string, reason: string) {
    super(`"${value}" is not a usable project name: ${reason}`);
  }
}

/**
 * npm's own rules, plus the ones that only bite later.
 *
 * The directory name, the package name and the Vercel project name are all
 * this string. A capital letter is legal in a folder and illegal in a package
 * name; a leading dot produces a hidden directory that the shell then hides
 * from the person wondering where their project went.
 */
export function validateProjectName(value: string): string {
  const name = value.trim();
  if (name.length === 0) throw new InvalidProjectNameError(value, "it is empty");
  if (name.length > 214) {
    throw new InvalidProjectNameError(value, "npm caps package names at 214 characters");
  }
  if (name !== name.toLowerCase()) {
    throw new InvalidProjectNameError(value, "npm package names must be lowercase");
  }
  if (name.startsWith(".") || name.startsWith("_")) {
    throw new InvalidProjectNameError(value, "it cannot start with '.' or '_'");
  }
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(name)) {
    throw new InvalidProjectNameError(
      value,
      "use lowercase letters, digits, dot, dash or underscore",
    );
  }
  return name;
}

/**
 * Which packages this project installs.
 *
 * The only structural branch in the system, and it branches by choosing
 * dependencies rather than by templating conditionals.
 */
export function packagesFor(answers: Answers): readonly string[] {
  // Only packages that are actually published. A dependency on something that
  // does not exist yet makes `pnpm install` fail on the first command the
  // person runs, which is the worst possible first impression of a generator.
  const base = [
    "env",
    "db",
    "auth",
    "tenancy",
    "permissions",
    "trpc",
    "observability",
    // THE COMPANY SCREENS, in every project (Tenancy 1). The team page is in
    // both modes — a single-business project still invites its staff — and the
    // operator console lists every company or workspace. They ship as package
    // components so a fix to who may remove whom reaches a project by
    // `npm update` instead of being frozen into a copied page.
    "tenancy-widget",
  ];
  const optional: string[] = [];

  // Taking money at all needs these four together, and splitting them by
  // business model was a bug: `fulfilPurchase` writes an order (commerce),
  // grants an entitlement (billing), reads its price from a variant (catalog)
  // and charges through stripe — on BOTH the one-time and subscription paths.
  // Installing commerce without billing generated a project that could not
  // resolve its own imports.
  //
  // An "order" is the record of any purchase, recurring or not; entitlements
  // are how either kind grants something. The one-time/subscription answer
  // shapes the UI and the plan handling, not the package set.
  if (answers.businessModel !== "none") {
    // PLANS ALONE ARE NOT A SHOP (create-app 0.39). `--model subscription`
    // sells plans and nothing else: Stripe and billing (plans, subscriptions,
    // entitlements) and no catalog or commerce — no products, orders,
    // discounts or shipments. One-time and both keep the shop.
    if (answers.businessModel === "one-time" || answers.businessModel === "both") {
      // `wallet` (create-app 0.43): what a `credits` grant fills. With the
      // catalog, always, because every catalog can sell credits.
      optional.push("stripe", "catalog", "commerce", "billing", "wallet");
    } else {
      optional.push("stripe", "billing");
    }
  }

  if (answers.includeAi) optional.push("ai");
  if (answers.includeEmail) optional.push("email");
  // Each person's email choices and the daily digest (create-app 0.40), in
  // a project whose customers are people and that sends email.
  if (personEmails(answers)) optional.push("digest");

  // Two packages for one answer, deliberately. `feedback` is the platform
  // half — schema, key issuance, the HTTP handlers — and `feedback-widget` is
  // the client SDK the layout mounts. They version independently (a widget
  // capture fix is not a schema change), and a client buying only the widget
  // against a hosted platform installs exactly one of them, so folding them
  // into one package here would misstate what is actually for sale.
  if (answers.includeFeedback) optional.push("feedback", "feedback-widget");
  if (answers.includeSeoReports) optional.push("seo-reports");
  // Two packages each since Tenancy 2b-1, the scheduling split: the server
  // half (`notifications`: alerts, choices, who hears, the email copies and
  // the handlers; `storage`: the files, the stores, the allowance, signed
  // links and the handlers) and the screens (`notifications-widget`: the
  // bell, the alerts page, Alert settings; `storage-widget`: a record's
  // photos and files, the Files screen, the usage meter). A fix to the bell
  // reaches every project by `npm update`.
  if (answers.includeNotifications) optional.push("notifications", "notifications-widget");
  if (answers.includeStorage) optional.push("storage", "storage-widget");
  // Two packages since Tenancy 2b-3, the feedback split: `assistant` is the
  // server half (the brain, the tool loop, the company handlers, the Anthropic
  // adapter) and `assistant-widget` the screens (the launcher and chat, and
  // the owner's settings under ./admin). The chat's model and its usage
  // ledger come with --ai.
  if (answers.includeAssistant) optional.push("assistant", "assistant-widget");
  // THE PUBLIC SITE ASSISTANT (create-app 0.50): the route and its check
  // (`site-assistant`), the model seam the route calls through and its fake
  // for the project's tests (`provider`, a direct dependency so an ejected
  // copy still finds it), and the public panel (`assistant-widget`'s ./site,
  // which needs no `assistant`).
  if (answers.includeSiteAssistant) {
    for (const pkg of ["site-assistant", "provider", "assistant-widget"]) if (!optional.includes(pkg)) optional.push(pkg);
  }

  // Field service. Each installs only its own package; the cross-feature glue
  // (booking acknowledgements and confirmations through comms, a citation
  // check through a model) is shipped as a wired-yourself stub, so none of
  // these pulls in another.
  // Two packages for one answer, the scheduling split: `estimator` is the
  // server half (schema, the public and staff HTTP handlers, the comms
  // listener, the photo reading on Claude) and `estimator-widget` is the
  // screens — the estimate page, the quote page a customer accepts on and,
  // under /admin, the leads queue, the estimate editor, the price book and
  // the settings. They version independently, and a business's other website
  // that only embeds the estimate installs the widget alone.
  if (answers.includeEstimator) optional.push("estimator", "estimator-widget");
  // Two packages for one answer, the feedback split: `scheduling` is the
  // server half (schema, the two HTTP handlers, the comms listener) and
  // `scheduling-widget` is the screens — the booking and manage-your-visit
  // pages and, under /admin, the calendar, today's route and settings. They
  // version independently, and a marketing site that only embeds the picker
  // against a hosted API installs the widget alone.
  if (answers.includeScheduling) optional.push("scheduling", "scheduling-widget");
  // Two packages each since Tenancy 2a (D3), the scheduling split: the server
  // half (`invoicing`: the ledger's rules, its HTTP handlers, the invoice email;
  // `comms`: the queue, the log, the Messages console's handlers) and the
  // screens (`invoicing-widget`: the ledger, one invoice's editor, the
  // customer's invoice page; `comms-widget`: the Messages console). The
  // screens used to be pages copied into the project over a tRPC router, so a
  // fix to the ledger had to be hand-applied to every project; now it reaches
  // them by `npm update`, in both modes.
  if (answers.includeInvoicing) optional.push("invoicing", "invoicing-widget");
  // Getting paid, part 1: "Pay now" on an invoice runs on @adminigloo/stripe
  // (Connect in a companies project, the business's own keys for one), so a
  // project that sells nothing itself still installs it with invoicing.
  if (answers.includeInvoicing && answers.businessModel === "none") optional.push("stripe");
  // Getting paid, part 2: a store of its own — its products are catalog rows
  // under the business's id, its orders are commerce's, paid through stripe.
  if (answers.includeStore) {
    for (const pkg of ["stripe", "catalog", "commerce"]) if (!optional.includes(pkg)) optional.push(pkg);
  }
  if (answers.includeComms) optional.push("comms", "comms-widget");
  // The customer list (create-app 0.35): one package, its screens under ./admin.
  if (answers.includeCustomers) optional.push("customers");
  if (answers.includeAeo) optional.push("aeo");
  // Two packages for one answer (Tenancy 2b-4c), the feedback split: `booking`
  // is the server half (the slot engine, the company handlers and route
  // tables, the calendar reader, the emails as data) and `booking-widget` the
  // screens (the booking page, the manage page, and the calls admin under
  // ./admin).
  if (answers.includeBooking) optional.push("booking", "booking-widget");
  // Two packages for one answer (Tenancy 2b-4a): `analytics` counts the
  // visits and draws the screens; `audience` decides whose visits don't count
  // (the business's own people). Analytics leaves people out only through an
  // audience, so selling one without the other would sell numbers with the
  // owner's own browsing in them.
  if (answers.includeAnalytics) optional.push("analytics", "audience");
  // Ad tags and printed QR codes (create-app 0.49) need only analytics'
  // `./ads` and `./qr` entries, which keep no tables and count nothing: the
  // package alone, without the audience, where visits aren't counted.
  else if (adsOn(answers) || answers.includeQr) optional.push("analytics");
  // Marketing pro's catalog feed (create-app 0.5x) needs only @adminigloo/seo's
  // `./catalog-feed` entry, which keeps no table of its own either: the
  // package alone, with or without the full search-basics feature.
  if (answers.includeSeo || (answers.includeMarketingPro && hasCatalog(answers))) optional.push("seo");
  // Email sign-ups and reviews (create-app 0.49): one package each.
  if (answers.includeSignups) optional.push("signups");
  if (answers.includeReviews) optional.push("reviews");
  // Social posts (create-app 0.41): one package — the queue, the handler, the
  // screens (./ui), the cards (./cards, ./fonts) and the metered call (./anthropic).
  if (answers.includeSocial) optional.push("social");

  return [...base, ...optional].map((p) => `${answers.scope}/${p}`);
}

/**
 * Environment variables this project must have, given what it installed.
 *
 * Drives `.env.example` and the "what you still need to paste in" summary the
 * CLI prints at the end. Keyed to packages so a project without Stripe is
 * never told to go and find a Stripe key.
 */
export function requiredEnvFor(answers: Answers): readonly string[] {
  const vars = [
    "NEXT_PUBLIC_APP_URL",
    "DATABASE_URL",
    "DATABASE_URL_UNPOOLED",
    "CLERK_SECRET_KEY",
    "CLERK_WEBHOOK_SIGNING_SECRET",
    "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
  ];
  if (answers.businessModel !== "none") {
    vars.push(
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
      "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
    );
  }
  // Names must match what @adminigloo/email actually declares. This listed
  // RESEND_FROM_EMAIL, which nothing reads — so .env.example told you to set a
  // variable that does nothing, while EMAIL_FROM, which the schema REQUIRES,
  // went unmentioned and the app refused to boot.
  if (answers.includeEmail) vars.push("RESEND_API_KEY", "EMAIL_FROM");
  if (answers.includeAi) vars.push("ANTHROPIC_API_KEY");
  // create-app 0.49: what every email-list unsubscribe link is signed with.
  if (answers.includeSignups) vars.push("SIGNUPS_UNSUBSCRIBE_SECRET");
  return vars;
}

/**
 * Variables the project can read but runs perfectly well without.
 *
 * SEPARATE FROM `requiredEnvFor` because the CLI's closing summary introduces
 * that list with "the app will not boot until these are set", and mixing in
 * three optional keys makes the sentence false — after which people skim the
 * whole block, including the two lines that were load-bearing.
 *
 * They still belong in `.env.example`, and leaving them out was a real defect
 * rather than tidiness: `SENTRY_DSN`, `UPSTASH_REDIS_REST_URL` and
 * `UPSTASH_REDIS_REST_TOKEN` are declared by `@adminigloo/observability`, which
 * every project installs, and a variable absent from the example file is one
 * nobody discovers exists. The rate limiter in particular reads the Upstash
 * pair to decide whether it counts in shared storage or in one process's
 * memory, and there was no way to tell it.
 *
 * `LOG_LEVEL` is deliberately not here. It has a schema default, so it is not
 * something to go and find — listing it would put a line in the example file
 * that changes nothing when filled in.
 */
/**
 * The variables a DEPLOYMENT refuses to start without, and a laptop doesn't
 * need yet — the env module's `optionalUntilDeployed` list, by name.
 *
 * ONE LIST, read by both: renderEnvModule writes it into src/env.ts, and the
 * CLI's next steps print it as "a deployment refuses to start without". They
 * used to be two hand-written lists, and the printed one said "the app will
 * not boot until these are set" about keys that never stopped a laptop
 * (TB-DEPLOY-14).
 */
export function deferredUntilDeployedFor(answers: Answers): readonly string[] {
  const vars = [
    // DB_OPTIONAL_UNTIL_DEPLOYED, from __SCOPE__/db (the env module spreads
    // the package's constant; a generator test holds the two together).
    "DATABASE_URL",
    "DATABASE_URL_UNPOOLED",
    "CLERK_SECRET_KEY",
    "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
  ];
  if (answers.includeEmail) vars.push("EMAIL_FROM");
  // create-app 0.49: a deployment can't sign an unsubscribe link without it
  // (a laptop runs the form with nothing set; the links answer 503).
  if (answers.includeSignups) vars.push("SIGNUPS_UNSUBSCRIBE_SECRET");
  return vars;
}

export function optionalEnvFor(answers: Answers): readonly string[] {
  const vars = [
    // Which environment this is, on a host that is not Vercel.
    //
    // Optional because a laptop needs no answer — the toolchain's own NODE_ENV
    // already says "development" there — and because on Vercel the platform
    // answers first and this is ignored. It is listed because on Docker, Fly,
    // Railway, Render, ECS or a VPS it is the ONLY thing that names the
    // environment, and a deployment nobody named is treated as an unlabelled
    // one: deferred credentials stay deferred, the automatic first-admin grant
    // stays off, and live Stripe keys are refused. It is also not read through
    // `src/env.ts`, so /setup cannot list it from the schema — which makes this
    // file the only place a reader would ever meet it.
    "APP_ENV",
    // Who becomes the first administrator on a DEPLOYED environment. Optional,
    // and unset means a deployment grants nobody automatically.
    "BOOTSTRAP_ADMIN_EMAIL",
    // Where a suspended company is told to write (Tenancy 1). Optional: without
    // it — and without BOOTSTRAP_ADMIN_EMAIL, which the suspended screen falls
    // back to — the screen says "contact support" with no address to write to.
    "SUPPORT_EMAIL",
    // Observability is in the base package set, so these are in every project.
    "SENTRY_DSN",
    "UPSTASH_REDIS_REST_URL",
    "UPSTASH_REDIS_REST_TOKEN",
  ];
  if (answers.businessModel !== "none") {
    // Authorises booking paid orders with no payment. Off unless it is exactly
    // "true", never available on production, and needed nowhere locally.
    vars.push("ALLOW_SIMULATED_CHECKOUT");
  }
  if (answers.includeAi) {
    vars.push("OPENAI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY");
  }
  if (answers.includeSeo) {
    // Search basics, part 2 (create-app 0.43): the engines' ownership tokens
    // and the IndexNow key. Optional, and none of them secret.
    vars.push("GOOGLE_SITE_VERIFICATION", "BING_SITE_VERIFICATION", "INDEXNOW_KEY");
  }
  if (adsOn(answers)) {
    // Ad tags (create-app 0.49; LinkedIn's Partner ID added 0.54, analytics
    // 0.10): each platform's ID. Nothing loads until one is set; public by
    // design (every visitor's browser reads them).
    vars.push("NEXT_PUBLIC_META_PIXEL_ID", "NEXT_PUBLIC_GOOGLE_TAG_ID", "NEXT_PUBLIC_TIKTOK_PIXEL_ID", "NEXT_PUBLIC_PINTEREST_TAG_ID", "NEXT_PUBLIC_LINKEDIN_PARTNER_ID");
  }
  if (answers.includeMarketingPro) {
    // Marketing pro (create-app 0.5x; LinkedIn added 0.54): every secret is
    // optional, and each platform's send or import is skipped, named, and
    // never thrown until its own secret is set — never on this machine, the
    // hosting provider only (see the user's own API-key rule). LinkedIn has
    // no test-event-code equivalent (confirmed against its own docs), so
    // there is deliberately no LINKEDIN_CAPI_TEST_EVENT_CODE here.
    vars.push(
      "META_CAPI_ACCESS_TOKEN",
      "META_CAPI_TEST_EVENT_CODE",
      "TIKTOK_EVENTS_ACCESS_TOKEN",
      "TIKTOK_EVENTS_TEST_EVENT_CODE",
      "GA4_API_SECRET",
      "LINKEDIN_CAPI_ACCESS_TOKEN",
      "NEXT_PUBLIC_LINKEDIN_PURCHASE_CONVERSION_ID",
      "NEXT_PUBLIC_LINKEDIN_SIGN_UP_CONVERSION_ID",
      "NEXT_PUBLIC_LINKEDIN_LEAD_CONVERSION_ID",
      // The Conversions API's own, SEPARATE conversion rule ids (never the
      // same id as the three NEXT_PUBLIC_ ones above — see
      // toLinkedInCapiConversions's doc comment in @adminigloo/analytics).
      // Not NEXT_PUBLIC_: read only server-side, same as the access token.
      "LINKEDIN_PURCHASE_CAPI_CONVERSION_ID",
      "LINKEDIN_SIGN_UP_CAPI_CONVERSION_ID",
      "LINKEDIN_LEAD_CAPI_CONVERSION_ID",
      "META_AD_ACCOUNT_ID",
      "META_MARKETING_ACCESS_TOKEN",
      "LINKEDIN_AD_ACCOUNT_ID",
      "LINKEDIN_MARKETING_ACCESS_TOKEN",
    );
    // Meta's and Pinterest's domain-verification tags, beside Google's and
    // Bing's — only meaningful with --seo, which writes them into src/seo.ts.
    // LinkedIn has no domain-verification step in this bundle (confirmed).
    if (answers.includeSeo) vars.push("NEXT_PUBLIC_FACEBOOK_DOMAIN_VERIFICATION", "NEXT_PUBLIC_PINTEREST_DOMAIN_VERIFICATION");
  }
  if (answers.includeEmail) {
    vars.push("EMAIL_REPLY_TO", "RESEND_WEBHOOK_SECRET");
  }
  if (answers.includeFeedback) {
    // Both optional because both degrade rather than disable the app. Without
    // the key the widget is simply not mounted — the intake API still answers,
    // so another app holding a key can still submit. Without the blob token,
    // uploads answer 503 {skipped} and reports arrive without screenshots.
    vars.push("ADMINIGLOO_FEEDBACK_KEY", "BLOB_READ_WRITE_TOKEN");
  }
  if (answers.includeStorage) {
    // TWO STORES (Tenancy 2b-1, D10): the private one for photos and files,
    // and the public one (the variable feedback's screenshots already use)
    // for company logos. A Vercel Blob store is private or public as a
    // whole, so they are two stores with two tokens — the env check refuses
    // the same token in both. Without either, and outside production, files
    // are kept on this computer's disk.
    vars.push("BLOB_PRIVATE_READ_WRITE_TOKEN", "BLOB_READ_WRITE_TOKEN");
    // How much each company may store (default 5 GB until the billing chunk
    // sets it per plan), and the key for "Copy link" (else one is made from
    // CLERK_SECRET_KEY).
    vars.push("FILES_ALLOWANCE_MB", "FILES_LINK_SECRET");
  }
  if (
    answers.includeComms ||
    answers.includeScheduling ||
    answers.includeEstimator ||
    // The alerts cron (email retries, the time-based alerts, clean-up) and
    // the files cron (the purge, the move to private) check it too.
    answers.includeNotifications ||
    answers.includeStorage ||
    // Tenancy 2b-4a: the website numbers' daily tidy-up checks it too.
    answers.includeAnalytics ||
    // Tenancy 2b-4b: and the weekly search check and AI mentions.
    answers.includeSeoReports ||
    answers.includeAeo ||
    // Tenancy 2b-4c: and the calls' reminders and hold clean-up.
    answers.includeBooking ||
    // create-app 0.40: and each person's digests.
    personEmails(answers) ||
    // create-app 0.5x: and the daily ad-spend re-import.
    answers.includeMarketingPro
  ) {
    // What the /api/cron/* routes check. Optional because a laptop drains
    // nothing on a schedule; on a deployment, unset means every cron call is
    // refused — reminders and quote follow-ups wait, and expired requests and
    // quotes go untold — which is why it is listed here, where somebody will
    // see it, rather than only in src/env.ts.
    vars.push("CRON_SECRET");
  }
  if (answers.includeScheduling) {
    // Both degrade rather than disable. Without the key drive times are
    // straight-line estimates and addresses are stored as typed; without the
    // zone the business starts in Mountain Time and the owner changes it in
    // Schedule settings.
    vars.push("GOOGLE_MAPS_API_KEY", "SCHEDULING_TIME_ZONE");
  }
  if (answers.includeEstimator) {
    // The zone the dates on quotes start in (the owner changes it in Estimate
    // settings) and, with --ai, which model reads a customer's photo: Claude
    // Haiku 4.5 unless this names another — the founder's choice of the
    // cheapest capable model. The photos themselves are kept privately with
    // the estimate, in the private store (BLOB_PRIVATE_READ_WRITE_TOKEN,
    // listed above with storage).
    vars.push("ESTIMATOR_TIME_ZONE");
    if (answers.includeAi) vars.push("ESTIMATOR_TAKEOFF_MODEL");
  }
  // Tenancy 2b-3: which model the assistant answers with — Claude Haiku 4.5
  // unless this names another, the founder's cheapest-capable rule.
  if (answers.includeAssistant && answers.includeAi) vars.push("ASSISTANT_MODEL");
  // create-app 0.50: the public site assistant's switch (exactly "on", unset
  // as generated), the key its visitor cookie and replies are signed with
  // (no fallback: unset, the route answers 503 on every host; .env.local
  // gets a random one for this laptop) and the model it answers with.
  if (answers.includeSiteAssistant) vars.push("SITE_ASSISTANT_PUBLIC", "SITE_ASSISTANT_SECRET", "SITE_ASSISTANT_MODEL");
  // Tenancy 2b-4a: the key whose visitor links and "leave this person out"
  // marks are made with. Optional: without it one is made from
  // CLERK_SECRET_KEY, which a deployment already requires.
  if (answers.includeAnalytics) vars.push("AUDIENCE_SECRET");
  // create-app 0.40: what every email's unsubscribe link is signed with.
  // Optional: without it one is made from CLERK_SECRET_KEY.
  if (personEmails(answers)) vars.push("EMAIL_LINK_SECRET");
  // create-app 0.41: what every social card's address is signed with.
  // Optional: without it one is made from CLERK_SECRET_KEY.
  if (answers.includeSocial) vars.push("SOCIAL_CARD_SECRET");
  // Getting paid, part 1: "Pay now" on invoices. Optional — without them the
  // invoice page shows "How to pay" only. A companies project uses Connect
  // (each company's own Stripe account) and may take a fee; one business uses
  // its own Stripe keys and an endpoint of its own.
  // Getting paid, part 2: a store of its own takes the same card payments, on the same variables.
  if (answers.includeInvoicing || answers.includeStore) {
    if (answers.businessModel === "none") vars.push("STRIPE_SECRET_KEY");
    if (answers.tenantNoun !== "none") vars.push("STRIPE_CONNECT_WEBHOOK_SECRET", "PLATFORM_FEE_BPS");
    else vars.push("STRIPE_INVOICE_WEBHOOK_SECRET");
  }
  // PLANS (billing 0.3), in a companies project that sells subscriptions (the
  // same test as plans-emit.ts's `plansEnforced`, inlined to keep this module
  // free of the emitters): the free trial's length, and the day plans were
  // first enforced on a project that ran before.
  if (answers.tenantNoun !== "none" && (answers.businessModel === "subscription" || answers.businessModel === "both")) {
    vars.push("BILLING_TRIAL_DAYS", "PLANS_ENFORCED_FROM");
  }
  // PERSONAL PLANS (billing 0.5), a consumers project that sells
  // subscriptions: the optional free trial at Stripe (off unless set).
  if (consumerProduct(answers) && (answers.businessModel === "subscription" || answers.businessModel === "both")) {
    vars.push("BILLING_TRIAL_DAYS");
  }
  // Deduped, not sorted: two features naming one variable (the blob token)
  // must not print it twice, and order is the order the reader meets them.
  return [...new Set(vars)];
}

/**
 * A project whose customers are PEOPLE (billing 0.5): no companies
 * (`--tenant-noun none`) and `--audience consumers`. Each person's own
 * workspace pays; plans are enforced per person; nobody shares an account.
 */
export function consumerProduct(answers: Pick<Answers, "tenantNoun" | "audience">): boolean {
  return answers.tenantNoun === "none" && answers.audience === "consumers";
}

/**
 * EACH PERSON'S OWN EMAILS (create-app 0.40, @adminigloo/digest): a project
 * whose customers are people, and that sends email, gets each person's email
 * preferences (/account/email: which digests and alert kinds, at what local
 * hour, in what zone — every one OFF until they say yes), a daily digest built
 * from the sections the project registers (src/digests.ts), one-click
 * unsubscribe on every email, and the staff preview. A companies project's
 * people get their alerts by email through Alert settings instead.
 */
export function personEmails(answers: Pick<Answers, "tenantNoun" | "audience" | "includeEmail">): boolean {
  return consumerProduct(answers) && answers.includeEmail;
}

/**
 * Singular noun used in generated UI copy. `none` is a project with no
 * companies — one business's staff, or (with `--audience consumers`) people
 * signing up as themselves; either way each person's invisible workspace.
 */
export function tenantLabel(answers: Answers): string {
  return answers.tenantNoun === "none" ? "Workspace" : answers.tenantNoun;
}

/**
 * The plural of each noun the CLI offers, written down rather than derived.
 *
 * `${tenantLabel(answers)}s` produced "Companys" — in the admin sidebar, in the
 * heading of /admin/tenants, in its empty state and in two permission
 * categories, which is to say on the first screen a client is shown. English
 * pluralisation is not a suffix, and the alternative to this table is an
 * inflection engine that would be wrong in a different, less predictable place.
 *
 * A LOOKUP OVER A CLOSED SET IS THE WHOLE POINT. `TenantNoun` is a union of
 * five values the CLI validates against, so `Record<TenantNoun, string>` makes
 * a sixth noun a type error at the moment it is added — which is the only
 * moment anybody is thinking about its plural. A general pluraliser would
 * silently guess instead.
 *
 * `none` is a B2C project, whose singular is already "Workspace"; both forms
 * have to agree or the same screen says Workspace and Workspacs.
 */
const TENANT_PLURALS: Record<TenantNoun, string> = {
  Organization: "Organizations",
  Company: "Companies",
  Workspace: "Workspaces",
  Team: "Teams",
  none: "Workspaces",
};

/** Plural noun used in generated UI copy — headings, nav entries, categories. */
export function tenantLabelPlural(answers: Answers): string {
  return TENANT_PLURALS[answers.tenantNoun];
}

/** A B2C project mints a personal workspace and never renders a switcher. */
export function isPersonalWorkspaceOnly(answers: Answers): boolean {
  return answers.tenantNoun === "none";
}

/**
 * Which overlay directories these answers select, by name.
 *
 * Separated from the copying so the same list can be recorded in the project
 * manifest. An overlay that was applied is a fact about the project that
 * nothing else records: the admin shell is COPIED SOURCE, so a year later the
 * only way to tell a deliberate edit from a stale default is to know which
 * overlay put the file there and at what generator version.
 *
 * The admin shell is copied because every client restyles it. Copying means it
 * stops receiving upstream fixes, which is why only presentation lives in an
 * overlay: routers, permission checks and audit calls stay in the runtime
 * packages, so a security fix still reaches everyone without a re-copy.
 */
export function overlayNamesFor(answers: Answers): readonly string[] {
  const names: string[] = [];

  if (answers.adminShell === "minimal") names.push("admin-minimal");
  if (answers.adminShell === "full") names.push("admin-minimal", "admin-full");

  // THE COMPANY PAGES (Tenancy 1): onboarding ("What's your company
  // called?"), the company dashboard with its setup checklist, company
  // settings and the reserved public face at /t/[slug]. Only when the
  // customer is a company somebody names; a single-business project
  // (`--tenant-noun none`) has one invisible workspace per person and none of
  // these pages — the overlay is the switch, so no emitted file asks which
  // mode it is in.
  if (answers.tenantNoun !== "none") names.push("companies");

  // The Stripe webhook route and client only exist for projects that take
  // money. Copying them into a project without Stripe would leave a route that
  // imports a package the app never installed.
  if (answers.businessModel !== "none") names.push("stripe");

  // THIS SITE'S OWN SHOP (create-app 0.39): the storefront (/products), its
  // checkout (/checkout), the order books, the catalog and checkout routers and
  // `pnpm db:seed:shop` — only where products are sold (--model one-time or
  // both). `stripe` above is the plans' half every money project has.
  const shop = answers.businessModel === "one-time" || answers.businessModel === "both";
  if (shop) names.push("shop");

  // The billing admin (the plans published to Stripe, the resync) is an ADMIN
  // surface, so it needs both: something to sell AND an admin shell to put it
  // in. The product builder beside it (/admin/products) is the shop's.
  if (answers.businessModel !== "none" && answers.adminShell !== "none") {
    names.push("catalog-admin");
  }
  if (shop && answers.adminShell !== "none") names.push("shop-admin");

  // WHO PAYS FOR WHAT (billing 0.5): the founder's Subscribers page, in a
  // project whose customers are people — on catalog-admin's condition (an
  // admin shell to put it in), and only there: a companies project lists its
  // companies' plans at /admin/billing/companies instead.
  if (answers.businessModel !== "none" && answers.adminShell !== "none" && consumerProduct(answers)) {
    names.push("subscribers-admin");
  }

  // The customer's own side of the line: `/account`, their orders, one order
  // in full, and their billing. Selected on the SAME condition as the stripe
  // overlay — anything that can be bought needs somewhere the buyer can see it
  // afterwards — and never without it, because these pages read
  // `@/server/fulfilment`, `@/server/routers/checkout` and `@/server/stripe`,
  // all of which the stripe overlay owns.
  //
  // Its own directory rather than more files inside `stripe` because the two
  // have different subjects. The stripe overlay is the sale: the shop window,
  // the card form, the webhook, the one function that books an order. This is
  // everything after it, and it is the half that did not exist — every order
  // `fulfilPurchase` wrote, every licence key it minted and every entitlement
  // it granted was readable by exactly one page, keyed on a reference in a URL
  // the buyer was about to leave. Splitting them means a project can restyle
  // the account area without touching the checkout.
  if (answers.businessModel !== "none") names.push("account");
  // What a person BOUGHT (create-app 0.39): their orders, licence keys and
  // deliveries, and the shop's own account overview — only with a shop. A
  // project with plans alone has an overview of what you're on (generated).
  if (shop) names.push("account-shop");

  // The mail templates and the preview that renders them. They import
  // @__SCOPE_NAME__/email, which a project generated without `--email` never
  // installs, so copying them there would emit a page that cannot compile.
  // Absence is a directory that was not copied — not a flag some emitted file
  // then has to branch on.
  if (answers.includeEmail) names.push("email");

  // The streaming assistant, its rate table and the usage row it writes. They
  // import @__SCOPE_NAME__/ai and the Anthropic SDK, neither of which a project
  // generated without `--ai` installs, so copying them anywhere else would emit
  // a route that cannot compile. This overlay is what makes the `ai.streaming`
  // capability in adminigloo.json true rather than a claim: before it existed,
  // `--ai` contributed an env fragment, a permission fragment and a table, and
  // nothing that ever called a model.
  if (answers.includeAi) names.push("ai");

  // THE FEEDBACK FEATURE IS TWO OVERLAYS, split the way catalog-admin is split
  // from stripe and for the same reason: the two halves have two different
  // conditions, and one directory would be wrong in one configuration each way.
  //
  // `feedback` is the intake half — the key-authenticated API route, the staff
  // router, the widget mount and the key-issuing script. It needs only the
  // answer: tickets can arrive and be read over tRPC whether or not there is
  // an admin shell to render them in.
  if (answers.includeFeedback) names.push("feedback");

  // `feedback-admin` is the triage UI — the queue page and the Kanban board,
  // both under /admin. An admin surface needs an admin shell to put it in;
  // copying these pages into a project generated with `--admin none` would
  // emit routes with no shell layout, no sidebar entry, and no way in — the
  // exact leak catalog-admin once had.
  if (answers.includeFeedback && answers.adminShell !== "none") {
    names.push("feedback-admin");
  }

  // `feedback-companies` (Tenancy 2b-2a): each company's own board at
  // /app/feedback with its settings, its routes under /api/app/{id}/feedback,
  // and its customers' feedback page at /t/{web address}/feedback. No shell
  // condition — a company's area is not the platform's /admin — and nothing of
  // it in a single-business project, whose one board is the site's own.
  if (answers.includeFeedback && answers.tenantNoun !== "none") {
    names.push("feedback-companies");
  }

  // THE THREE NEWEST SUITE FEATURES, each split on the feedback shape: the
  // server half (router, helpers, API routes) needs only its answer, because
  // it is reachable over tRPC or HTTP whether or not there is a shell; the
  // `-admin` half is pages, and pages without a shell are the catalog-admin
  // leak all over again.
  // Tenancy 2b-4b: the search check runs on the package's handlers. Its
  // route and screen for this site's own (seo-reports), the page under the
  // shell (seo-admin), and each company's route (seo-reports-companies).
  if (answers.includeSeoReports) names.push("seo-reports");
  if (answers.includeSeoReports && answers.adminShell !== "none") {
    names.push("seo-admin");
  }
  if (answers.includeSeoReports && answers.tenantNoun !== "none") names.push("seo-reports-companies");
  // ALERTS AND FILES (Tenancy 2b-1), cut by mode the way the field-service
  // features are (below), because their files have the same four
  // conditions. The 0.1 `notifications` overlay is gone: its notify helper
  // and tRPC router were replaced by the generated src/server/alerts.ts and
  // the package's own handlers.
  //
  //   notifications-companies  each company's alerts page, Alert settings and
  //                            its alerts route (/api/app/{id}/alerts)
  //   notifications-single     the one business's alerts route
  //                            (/api/admin/alerts)
  //   notifications-admin      its pages under the shell, and /admin/inbox
  //                            as a redirect to /admin/alerts
  //   storage                  both modes: signed links and public files
  //                            (/api/files) and the files cron
  //   storage-companies        each company's Files page and files route
  //   storage-visits-*         a visit's photos-and-files page (a visit has
  //                            no page of its own), with scheduling
  //   storage-single / -admin  the one business's files route and pages
  {
    const companies = answers.tenantNoun !== "none";
    const shell = answers.adminShell !== "none";
    if (answers.includeNotifications) {
      if (companies) names.push("notifications-companies");
      else {
        names.push("notifications-single");
        if (shell) names.push("notifications-admin");
      }
    }
    if (answers.includeStorage) {
      names.push("storage");
      if (companies) {
        names.push("storage-companies");
        if (answers.includeScheduling) names.push("storage-visits-companies");
      } else {
        names.push("storage-single");
        if (shell) names.push("storage-admin");
        if (shell && answers.includeScheduling) names.push("storage-visits-admin");
      }
    }
  }
  // THE ASSISTANT (Tenancy 2b-3), cut by its conditions:
  //   assistant             both modes: the site's own brain router and its
  //                         handler route (/api/admin/assistant)
  //   assistant-admin       the site's own editor under the shell
  //   assistant-chat-admin  the site's own chat under the shell, with --ai
  //                         (the chat needs a model)
  //   assistant-companies   each company's settings (/app/assistant), its
  //                         route (/api/app/{id}/assistant) and the /app
  //                         layout that mounts the chat's button
  if (answers.includeAssistant) names.push("assistant");
  if (answers.includeAssistant && answers.adminShell !== "none") {
    names.push("assistant-admin");
  }
  if (answers.includeAssistant && answers.includeAi && answers.adminShell !== "none") {
    names.push("assistant-chat-admin");
  }
  if (answers.includeAssistant && answers.tenantNoun !== "none") {
    names.push("assistant-companies");
  }
  // THE PUBLIC SITE ASSISTANT (create-app 0.50): its route, its glue, the
  // demo business's config files, the launcher, its tests and its docs. One
  // overlay in every mode: it is this site's own, never a company's, and it
  // needs --ai (refused without), which every file in it imports.
  if (answers.includeSiteAssistant) names.push("site-assistant");

  // FIELD SERVICE (Tenancy 2a): each feature cut into up to four overlays,
  // because its files have four different conditions —
  //
  //   <f>            what BOTH modes share: the pure decisions in
  //                  src/server/<f>-config.ts (first settings, rate limits,
  //                  delivery wording, paths). Pushed only for a feature that
  //                  has such a file (scheduling and the estimator); invoicing
  //                  and comms have none, and an empty overlay is never copied.
  //   <f>-single     one business (--tenant-noun none): the feature runs for
  //                  the fixed business at today's paths (/book-visit,
  //                  /estimate, /api/schedule …) on the staff ladder.
  //   <f>-admin      single only, and only with a shell: today's staff pages
  //                  under /admin.
  //   <f>-companies  companies: each company's own screens under /app, its
  //                  public pages under /t/{web-address}, its routes under
  //                  /api/app/{id} and /api/t/{web-address}. No shell
  //                  condition — a company's area is not the platform's /admin.
  //
  // The two modes share no route file and no page. A single-business project
  // contains nothing of the company area, and a companies project contains no
  // fixed business: a generator test greps one for "primary" and every fixed
  // tenant constant (D12), the cheapest guard against the leak 2a closes.
  const companies = answers.tenantNoun !== "none";
  const shell = answers.adminShell !== "none";
  const fieldService: ReadonlyArray<{ readonly name: string; readonly on: boolean; readonly shared: boolean }> = [
    { name: "estimator", on: answers.includeEstimator, shared: true },
    { name: "scheduling", on: answers.includeScheduling, shared: true },
    { name: "invoicing", on: answers.includeInvoicing, shared: false },
    { name: "comms", on: answers.includeComms, shared: false },
  ];
  for (const feature of fieldService) {
    if (!feature.on) continue;
    if (feature.shared) names.push(feature.name);
    if (companies) {
      names.push(`${feature.name}-companies`);
    } else {
      names.push(`${feature.name}-single`);
      if (shell) names.push(`${feature.name}-admin`);
    }
  }
  // PHOTO ESTIMATES (create-app 0.45, estimator 0.8): what reading customers'
  // photos has cost and who has been sending them, only where a model reads
  // them (--ai). `estimator-photos` is the screen's body, shared; the page is
  // a company's /app/estimates/photos or the business's
  // /admin/estimator/photos, which needs the shell.
  if (answers.includeEstimator && answers.includeAi && (companies || shell)) {
    names.push("estimator-photos", companies ? "estimator-photos-companies" : "estimator-photos-admin");
  }
  // Tenancy 2b-4b: AI mentions, cut the same way as the search check.
  if (answers.includeAeo) names.push("aeo");
  if (answers.includeAeo && answers.adminShell !== "none") {
    names.push("aeo-admin");
  }
  if (answers.includeAeo && answers.tenantNoun !== "none") names.push("aeo-companies");
  // WEBSITE VISITS (Tenancy 2b-4a), cut by its conditions:
  //   analytics             both modes: this site's own beacon endpoint, the
  //                         keyed endpoint every website calls (/api/w), this
  //                         site's own report and audience routes, and the
  //                         screens' client components
  //   analytics-admin       this site's own numbers at /admin/analytics
  //   analytics-companies   each company's /app/website, its routes, and the
  //                         beacon on its pages here (/t/{web address})
  if (answers.includeAnalytics) names.push("analytics");
  if (answers.includeAnalytics && answers.adminShell !== "none") names.push("analytics-admin");
  if (answers.includeAnalytics && answers.tenantNoun !== "none") names.push("analytics-companies");

  // THE PUBLIC FACE, in three overlays rather than one, because the three have
  // three different conditions and folding them together would make one of the
  // three wrong in every configuration.
  //
  // `legal` is the widest. A privacy policy and terms of service are not
  // marketing: Stripe will not activate an account without a public URL for
  // each, so a project that takes money needs both whether or not anybody
  // markets it — and a project with a marketing site needs both because its
  // footer links to them. Hence the disjunction. It also carries the one thing a
  // generic legal template always gets wrong, which is the subprocessor list,
  // and that list is only accurate because `renderLegalRecord` derives it from
  // the packages this project actually installed.
  if (answers.includeMarketing || answers.businessModel !== "none") {
    names.push("legal");
  }

  // `marketing` is the landing page and the sections it is composed of. It owns
  // `app/(site)/page.tsx`, which is why `planEmit` writes the orientation page
  // to /setup/start instead when this is selected — two files cannot both be
  // `/`, and the client-facing one is the one that belongs there.
  if (answers.includeMarketing) names.push("marketing");

  // `marketing-pricing` needs BOTH answers, exactly as `catalog-admin` does. A
  // pricing page reads `src/plans.ts`, which is written only for a project that
  // takes money — so copying it into a `--model none` project would emit a page
  // that cannot resolve its own import, and copying it into a project with no
  // marketing site would put a public pricing page in an app that has no public
  // face to reach it from.
  if (answers.includeMarketing && answers.businessModel !== "none") {
    names.push("marketing-pricing");
  }

  return names;
}

/**
 * What this project can be expected to do, as stable keys.
 *
 * The question "what is enabled here?" is currently answered by reading
 * `package.json` and walking the directory tree, which means every tool that
 * wants to know reimplements the same inference and gets it subtly differently.
 * A capability is the answer written down once, by the only code that actually
 * knows: the generator.
 *
 * Keys are for machines — the matrix CI, a `doctor` command, a component
 * registry deciding whether a component's dependencies are present. They are
 * therefore an API: rename one and every consumer silently stops matching, so
 * add rather than rename, and bump `MANIFEST_VERSION` if the vocabulary ever
 * has to change shape.
 *
 * DERIVED, never asked for. A capability the generator cannot work out from the
 * answers is a capability that would have to be maintained by hand, and a
 * hand-maintained record of what a project has is exactly the thing this
 * replaces.
 */
export function capabilitiesFor(answers: Answers): readonly string[] {
  const takesMoney = answers.businessModel !== "none";
  const keys: string[] = [
    // The base package set, which every project installs. Listed rather than
    // assumed: a consumer that has to know which keys are implicit is a
    // consumer that has hardcoded this function's behaviour at a distance.
    "auth.clerk",
    "permissions.two-layer",
    "trpc.procedure-ladder",
    "observability.audit-log",
    "observability.error-log",
    "observability.rate-limit",
    // In the BASE list, and that placement is the claim. Every project resolves
    // a metadataBase, carries a title template, and refuses indexing anywhere
    // that is not production — because the harm a missing one does is not
    // proportional to how much marketing a project has. A preview deployment
    // that gets crawled outranks the client's real site for their own brand
    // terms, and undoing it is a Search Console removal plus weeks of waiting.
    "seo.metadata",
    // SEO BY DEFAULT (create-app 0.40), in the base list for the same reason:
    // icons and a share card, one page list with a hook for database-backed
    // pages, llms-full.txt and X-Robots-Tag from the proxy.
    "seo.defaults",
  ];

  // Both are tenanted. The difference is whether an organisation is a thing the
  // user can see and switch between, or an invisible personal workspace that
  // makes the B2C query path identical to the B2B one.
  keys.push(
    isPersonalWorkspaceOnly(answers)
      ? "tenancy.personal-workspace"
      : "tenancy.organizations",
  );
  // Invitations, in every project where people are invited into an account —
  // not in a consumers project (create-app 0.39), where each person's account
  // is theirs alone.
  if (!consumerProduct(answers)) keys.push("tenancy.invitations");

  // TENANCY 1, in every project: the permission catalog is seeded on every
  // deploy and the first administrator can always be recovered (first-run),
  // and the generated project proves its own company isolation and procedure
  // scopes in its unit suite (isolation-proof). Base keys because neither is a
  // feature somebody opts into — they are what makes the rest trustworthy.
  keys.push("tenancy.first-run", "tenancy.isolation-proof");

  if (answers.adminShell !== "none") keys.push("admin.shell");
  // The platform owner's view of every company — list, detail, suspend,
  // reassign an owner — and People, where staff roles are given. Both are
  // pages, so they need a shell to live in.
  if (answers.adminShell !== "none") keys.push("admin.operator-console");
  if (answers.adminShell === "full") keys.push("admin.support-tools");
  // THE SHOP (create-app 0.39): products, a storefront, orders — only with
  // --model one-time or both. Plans alone sell no products.
  const shop = answers.businessModel === "one-time" || answers.businessModel === "both";
  if (shop && answers.adminShell !== "none") {
    keys.push("admin.product-builder");
    // create-app 0.44: staff see the shop's orders at /admin/orders.
    keys.push("admin.orders");
  }

  if (takesMoney) {
    // Every project that takes money: Stripe, and entitlements (a plan's, or
    // what a product grants).
    keys.push("payments.stripe", "billing.entitlements");
  }
  if (shop) {
    keys.push(
      "catalog.products",
      "storefront",
      // An order is the record of any purchase from the shop, recurring or not.
      "commerce.orders",
      // The buyer's own side. Distinct from `commerce.orders`, which is the
      // WRITE — `fulfilPurchase` booking a row — and was true for a year while
      // no customer-facing screen could read one back.
      "commerce.customer-account",
      // create-app 0.43: a `credits` grant fills the buyer's wallet.
      "wallet.credits",
      // create-app 0.44: a refund or dispute in Stripe comes back to the order
      // and takes back what it granted.
      "commerce.refunds",
    );
  }
  if (answers.businessModel === "one-time" || answers.businessModel === "both") {
    keys.push("commerce.one-time-checkout");
  }
  if (
    answers.businessModel === "subscription" ||
    answers.businessModel === "both"
  ) {
    keys.push("billing.subscriptions");
  }

  if (answers.includeEmail) keys.push("email.transactional");
  if (answers.includeAi) keys.push("ai.streaming");

  // Two keys for the two halves, because a consumer asking "can this project
  // receive feedback" and one asking "can staff triage it here" are asking
  // different questions with different answers: `--feedback --admin none`
  // takes reports and renders no queue.
  if (answers.includeFeedback) keys.push("feedback.intake");
  if (answers.includeFeedback && answers.adminShell !== "none") {
    keys.push("feedback.triage");
  }

  // Split the way feedback is, for the same reason: "can this project audit
  // itself / fan out notifications / store files" and "is there a staff
  // screen for it here" are different questions with different answers.
  if (answers.includeSeoReports) keys.push("seo.audits");
  if (answers.includeSeoReports && answers.adminShell !== "none") {
    keys.push("seo.reports");
  }
  // Alerts and files (Tenancy 2b-1). The screens are a company's own in a
  // companies project (its area needs no shell) and the shell's for a single
  // business — so "is there an alerts page / a Files screen here" is
  // companies OR a shell, the field-service rule.
  {
    const ownScreens = answers.tenantNoun !== "none" || answers.adminShell !== "none";
    const fieldFeature =
      answers.includeScheduling || answers.includeEstimator || answers.includeInvoicing || answers.includeComms;
    if (answers.includeNotifications) keys.push("notifications.fanout", "notifications.bell");
    if (answers.includeNotifications && ownScreens) keys.push("notifications.inbox");
    // Every installed field-service feature's events reach the alerts (the
    // team's own alerts, in companies mode, ride tenancy's events either way).
    if (answers.includeNotifications && fieldFeature) {
      keys.push("notifications.producers");
    }
    if (answers.includeStorage) keys.push("storage.files");
    if (answers.includeStorage && ownScreens) keys.push("storage.library");
    if (
      answers.includeStorage &&
      (answers.includeScheduling || answers.includeEstimator || answers.includeInvoicing)
    ) {
      keys.push("storage.attachments");
    }
  }
  if (answers.includeAssistant) keys.push("assistant.brain");
  // Tenancy 2b-3: the chat (with a model), and each company's own assistant.
  if (answers.includeAssistant && answers.includeAi) keys.push("assistant.chat");
  if (answers.includeAssistant && answers.tenantNoun !== "none") keys.push("assistant.companies");
  if (answers.includeAssistant && answers.adminShell !== "none") {
    keys.push("assistant.editor");
  }
  // create-app 0.50: the public site assistant, a visitor's chat checked
  // against the site's pages (dark until SITE_ASSISTANT_PUBLIC=on).
  if (answers.includeSiteAssistant) keys.push("site-assistant.public-chat");
  // create-app 0.51: and with --booking, one business, its card books in place
  // (site-assistant-emit.ts, chatBooking: a companies project stays link-only).
  if (answers.includeSiteAssistant && answers.includeBooking && answers.tenantNoun === "none") keys.push("site-assistant.chat-booking");

  // Field service. Split the way the other suite features are: the server half
  // (handlers/schema) on the answer, the staff screen where there is one to
  // hold it — the shell's /admin for a single business, each company's own
  // area (/app) in a companies project (Tenancy 2a), which needs no shell.
  //
  // The estimator: instant prices on the public page and the embed, quotes a
  // customer accepts on their quote page (sent from the staff screens), the
  // staff screens — and then one key per feature it is GLUED to, because "is a
  // customer's photo kept here", "is it read by a model", "does an unanswered
  // quote get a follow-up", "can an accepted quote book the visit" and "can it
  // become an invoice" each have their own answer.
  const companies = answers.tenantNoun !== "none";
  const staffScreens = companies || answers.adminShell !== "none";
  if (answers.includeEstimator) {
    keys.push("estimator.pricing", "estimator.embed", "estimator.quotes");
  }
  if (answers.includeEstimator && staffScreens) {
    keys.push("estimator.builder");
  }
  if (answers.includeEstimator && answers.includeStorage) keys.push("estimator.photos");
  if (answers.includeEstimator && answers.includeAi) keys.push("estimator.photo-reading");
  if (answers.includeEstimator && answers.includeComms) keys.push("estimator.followups");
  if (answers.includeEstimator && answers.includeScheduling) keys.push("estimator.book-visit");
  if (answers.includeEstimator && answers.includeInvoicing) keys.push("estimator.invoicing");
  // Scheduling: the public booking and manage pages on the answer; the
  // calendar and the crew's route where the staff screens are; and the emails
  // — confirmations, reminders, expiry notices — only where comms is there to
  // send them, which is a question a consumer asks separately ("does a
  // customer here get reminded?").
  if (answers.includeScheduling) keys.push("scheduling.booking");
  if (answers.includeScheduling && staffScreens) {
    keys.push("scheduling.calendar", "scheduling.route");
  }
  if (answers.includeScheduling && answers.includeComms) {
    keys.push("scheduling.reminders");
  }
  if (answers.includeInvoicing) keys.push("invoicing.invoices");
  if (answers.includeInvoicing && staffScreens) {
    keys.push("invoicing.ledger");
  }
  if (answers.includeComms) keys.push("comms.messaging");
  if (answers.includeComms && staffScreens) {
    keys.push("comms.console");
  }

  // EACH COMPANY RUNS THE FEATURES ITSELF (Tenancy 2a). Four keys, because a
  // consumer asking "does each company get its own schedule and ledger", "does
  // each company have public pages", "is it proved that one company can't
  // reach another's rows through the feature routes" and "do the crons serve
  // every company" is asking four questions with different answers: invoicing
  // alone has public pages and no cron; comms alone has a cron and no public
  // page.
  const fieldFeature =
    answers.includeScheduling || answers.includeEstimator || answers.includeInvoicing || answers.includeComms;
  if (companies && fieldFeature) {
    keys.push("companies.feature-area", "companies.feature-isolation-proof");
  } else if (companies && (answers.includeFeedback || answers.includeSeoReports || answers.includeAeo || answers.includeBooking)) {
    // Tenancy 2b-2a: each company's feedback board is a feature route the
    // isolation proof drives, so a companies project with feedback alone has
    // the proof too.
    keys.push("companies.feature-isolation-proof");
  }
  if (companies && (answers.includeScheduling || answers.includeEstimator || answers.includeInvoicing)) {
    keys.push("companies.public-pages");
  }
  if (companies && (answers.includeScheduling || answers.includeEstimator || answers.includeComms)) {
    keys.push("companies.crons");
  }
  if (answers.includeAeo) keys.push("aeo.citations");
  if (answers.includeAeo && answers.adminShell !== "none") {
    keys.push("aeo.dashboard");
  }
  // Tenancy 2b-4b: each company's own search check and AI mentions.
  if (answers.includeSeoReports && companies) keys.push("seo.search-check-companies");
  if (answers.includeAeo && companies) keys.push("aeo.companies");
  if (answers.includeAeo && answers.includeAi) keys.push("aeo.metered-checks");
  // Tenancy 2b-4c: book a call — a company's own, or the one business's.
  if (answers.includeBooking) keys.push(companies ? "booking.companies" : "booking.calls");
  // Getting paid, part 2: a store of its own — each company's, or the one business's.
  if (answers.includeStore) keys.push(companies ? "commerce.company-store" : "commerce.store");
  // The customer list (create-app 0.35) — each company's, or the one business's.
  if (answers.includeCustomers) keys.push(companies ? "customers.companies" : "customers.list");
  // Tenancy 2b-4a: counting visits (and leaving the business's own people out
  // of them), this site's own report under the shell, and each company's own.
  if (answers.includeAnalytics) keys.push("analytics.visits", "analytics.audience");
  if (answers.includeAnalytics && answers.adminShell !== "none") keys.push("analytics.dashboard");
  if (answers.includeAnalytics && companies) keys.push("analytics.companies");
  // Search basics through @adminigloo/seo, and each company's public pages in search.
  if (answers.includeSeo) keys.push("seo.package");
  if (answers.includeSeo && companies) keys.push("seo.companies");
  // Social posts (create-app 0.41): this site's own (with an admin panel to
  // hold the page), each company's own, and the words around the facts from a
  // metered model (with --ai) — three questions a consumer asks separately.
  if (answers.includeSocial && answers.adminShell !== "none") keys.push("social.posts");
  if (answers.includeSocial && companies) keys.push("social.companies");
  if (answers.includeSocial && answers.includeAi) keys.push("social.ai-words");
  // create-app 0.49: the marketing defaults — ad tags and the privacy choice,
  // email sign-ups, this site's reviews, printed QR codes' short links, and
  // the IndexNow button under the shell.
  if (adsOn(answers)) keys.push("ads.tags");
  if (answers.includeSignups) keys.push("signups.list");
  if (answers.includeReviews) keys.push("reviews.collect");
  if (answers.includeQr) keys.push("qr.short-links");
  // create-app 0.5x: the marketing-pro bundle. Server-side conversions and
  // the ad-spend cron work off this site's own database alone; the admin
  // panels need somewhere to hang; the catalog feed needs a catalog.
  if (answers.includeMarketingPro) {
    keys.push("marketing-pro.server-conversions", "marketing-pro.ad-spend");
    if (answers.adminShell !== "none") keys.push("marketing-pro.admin");
    if (hasCatalog(answers)) keys.push("marketing-pro.catalog-feed");
  }
  if (answers.includeSeo && answers.adminShell !== "none") keys.push("seo.indexnow-button");

  // The public face. Three keys rather than one, because a consumer asking
  // "does this project have a pricing page" is asking something a single
  // `marketing` key could not answer — `--marketing --model none` has a landing
  // page and no pricing page at all.
  if (answers.includeMarketing) keys.push("marketing.landing");
  if (answers.includeMarketing && takesMoney) keys.push("marketing.pricing");
  // Claimed on the same disjunction that selects the overlay: a project that
  // takes money has these pages whether or not it markets itself, because
  // Stripe requires both before it will activate an account.
  if (answers.includeMarketing || takesMoney) keys.push("legal.policies");

  return [...keys].sort();
}
