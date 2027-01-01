import { createHash } from "node:crypto";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import type { AnalyticsDb } from "./context.js";
import { analyticsTables, type AnalyticsTables } from "./schema.js";
import { AD_AUTO_ALLOW_COOKIE, AD_CHOICE_COOKIE, ANALYTICS_PLATFORM_SITE, adEventId, adRuleFor, type AdConversionKind } from "./ad-shared.js";
import { AD_TAG_FIELDS, adTagFieldErrors, NO_AD_TAG_IDS, toAdPrivacySettings, toPublicAdIds, type AdPrivacySettings, type AdTagField, type PublicAdTagIds } from "./ad-tags.js";

/**
 * Server-side ad conversions — the `./server-conversions` entry (0.9, w1).
 * SERVER-ONLY: no React import anywhere in this file or its two dependency-
 * free siblings (`./ad-shared`, `./ad-tags`), so a cron job or a webhook
 * handler that imports it never pulls React into its bundle.
 *
 *   const facts = adRequestFacts(request.headers);                       // read once, on the request the conversion happened on
 *   const { sendHashedEmail, ...ids } = await getAdTagIds(db, tenantId);  // sendHashedEmail: the tenant's own opt-in switch, default false
 *   await sendServerConversion(db, {
 *     tenantId, conversionKey: order.number, kind: "purchase",
 *     eventId: adEventId("purchase", order.number),                      // the SAME id the browser's <AdConversion> tag used
 *     value: order.total, currency: "USD", email: order.email, sendHashedEmail,
 *     ids, facts,
 *   });
 *
 * HASHED EMAIL IS OPT-IN (0.9). `email`/`sendHashedEmail` above decide
 * whether Meta's and TikTok's payloads carry a SHA-256 of the email at all
 * — and, tied to the SAME decision, the visitor's IP address and user
 * agent (this bundle's privacy clause names "hashed email, IP, user agent"
 * as one disclosure). `sendHashedEmail` is `getAdTagIds`' tenant-level
 * setting, OFF until the admin form turns it on; pass `email: false`
 * (never `null` — that just means "no address to hash") on any single call
 * to force matching off for THAT send regardless of the tenant switch — an
 * override that can only narrow consent, never widen it.
 *
 * WHY A SERVER SEND AT ALL, when `./ads`' `<AdConversion>` already reports
 * every sale from the browser: ad blockers and Safari's tracking prevention
 * drop a fair share of that call before it reaches the platform, exactly the
 * gap TrailDek's own Meta Conversions API send closed. Both copies carry the
 * SAME event id (`adEventId`), so Meta, TikTok and GA4 each count the sale
 * once no matter which copy (or both) got through.
 *
 * THREE PLATFORMS, each sent only when its public ID AND its secret are both
 * set (`platformSkipReason`): Meta Conversions API, TikTok Events API, GA4
 * Measurement Protocol. A platform with no secret in the environment never
 * sends — the browser tag still runs for it, server-side matching simply
 * isn't layered on top.
 *
 * NEVER THROWS. `sendServerConversion` always resolves, with one outcome per
 * platform: "sent" (with the platform's receipt), "failed" (with why, and a
 * row that may be retried), or "skipped" (final — a deliberate decision, not
 * a network problem). Skip reasons are generalized from TrailDek's
 * order-specific ones: "no-consent" (the visitor hasn't allowed ad tags),
 * "no-public-id" (no pixel/tag ID configured for this platform),
 * "no-secret" (the platform's access token or API secret isn't set — most
 * often because it's only in the hosting provider's env, correctly never on
 * this machine), "internal-or-test" (the caller marked this conversion as
 * staff, a sample or a test order), "too-old" (`conversionMaxAgeMs`: 7 days,
 * Meta's own acceptance window, for Meta/TikTok/GA4; 90 days for LinkedIn,
 * 0.10.1), "no-identifier" (0.10.1: LinkedIn only, nothing to match the
 * visitor on — no li_fat_id, and email/IP matching off), "no-source-url" (0.9.3:
 * Meta only, no `sourceUrl` given — Meta requires `event_source_url` for a
 * "website" event and would reject one with none), "ga4-double-count"
 * (0.9.3: GA4 only, a "sign_up"/"lead" with no `webhookOnly` — GA4 dedupes a
 * server copy against the browser's own gtag copy only for a purchase, by
 * `transaction_id`; anything else would be counted twice).
 *
 * IDEMPOTENT, WITH A LEASE. One `analytics_ad_conversions` row per
 * `(tenant_id, conversion_key, platform, event_name)` — the critics' fix on
 * TrailDek's single-tenant `(orderId, platform, eventName)` shape: a bare
 * conversion key is the CALLER's string, and two different tenants on one
 * deployment could otherwise collide on the same one. The row is claimed
 * with `INSERT … ON CONFLICT DO NOTHING` before anything is sent, so a
 * second page load, a retry, or two requests racing each other send at most
 * once; a failed row may be retried by a later call once `SEND_LEASE_MS` has
 * passed, up to `MAX_SEND_ATTEMPTS` in all.
 *
 * CONSENT, READ FROM THE REQUEST (`adRequestFacts`), never from the
 * database: the same first-party cookie the browser's `<AdTags>` writes
 * (`AD_CHOICE_COOKIE`, "kit_ads"), Sec-GPC/DNT, and — only where there is no
 * saved answer — the same US-opt-out/everywhere-else-opt-in default
 * `adRuleFor` gives the browser, by the request's country. A privacy signal
 * or a "denied" cookie means nothing further is even read: no cookie value,
 * no IP, no user agent leaves this function for that request.
 *
 * TEST-EVENT-CODE SAFETY: `META_CAPI_TEST_EVENT_CODE` /
 * `TIKTOK_EVENTS_TEST_EVENT_CODE` are optional passthroughs, never required
 * and never defaulted — but LEAVING ONE SET DIVERTS EVERY REAL SALE TO THAT
 * PLATFORM'S TEST EVENTS TOOL instead of counting it, a mistake with no
 * error to catch it. `getServerConversionStatus`' `testCodeSet` exists so an
 * admin page can show a loud, impossible-to-miss warning the moment one is
 * set while real sales are flowing — decline Meta's own "Conversions API
 * with Meta" quick-connect in Events Manager for the same reason: it would
 * send a second, non-consent-gated copy of every event behind this one.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ServerConversionPlatform = "meta" | "tiktok" | "ga4" | "linkedin";
export const SERVER_CONVERSION_PLATFORMS: readonly ServerConversionPlatform[] = ["meta", "tiktok", "ga4", "linkedin"];

export type SkipReason = "no-consent" | "no-public-id" | "no-secret" | "internal-or-test" | "too-old" | "no-source-url" | "ga4-double-count" | "no-identifier";

export type AdConsent = "allowed" | "refused" | "pending";

/** A header reader, structurally — a `Headers`, or anything shaped like one. */
export interface HeaderSource {
  get(name: string): string | null;
}

/** What the request a conversion happened on says about the visitor — read once by `adRequestFacts`, never from the database. */
export interface AdRequestFacts {
  readonly consent: AdConsent;
  readonly country: string | null;
  /** The GA4 client id from the `_ga` cookie ("1234567890.1700000000"). */
  readonly gaClientId: string | null;
  /** The GA4 session id from the `_ga_<measurement id>` cookie. */
  readonly gaSessionId: string | null;
  /** Meta's browser id cookie. */
  readonly fbp: string | null;
  /** Meta's click id cookie, set when the visitor arrived from a Meta ad. */
  readonly fbc: string | null;
  /** TikTok's browser id cookie (`_ttp`). */
  readonly ttp: string | null;
  /** TikTok's click id, from a `ttclid` cookie when the app's own tag parked one there (TikTok's pixel does not set this cookie itself). */
  readonly ttclid: string | null;
  /**
   * LinkedIn's first-party ad-click id, from the `li_fat_id` cookie — UNLIKE
   * `ttclid` above, LinkedIn's own Insight Tag writes this cookie itself once
   * loaded (when "Enhanced conversion tracking" is on, the default for new
   * Insight Tags), reading the `li_fat_id` LinkedIn appended to the landing
   * page URL on an ad click: https://learn.microsoft.com/en-us/linkedin/marketing/conversions/enabling-first-party-cookies
   * Sent as the `LINKEDIN_FIRST_PARTY_ADS_TRACKING_UUID` user identifier.
   */
  readonly liFatId: string | null;
  readonly userAgent: string | null;
  readonly ip: string | null;
}

export interface ServerConversionItem {
  readonly id: string;
  readonly quantity: number;
  readonly price: number;
}

export interface ServerConversionIds {
  readonly meta?: string | null;
  readonly tiktok?: string | null;
  readonly ga4?: string | null;
  /**
   * One conversion rule id per `AdConversionKind` (from `./ad-tags`'
   * `toLinkedInCapiConversions` — NOT `toLinkedInConversions`, which is the
   * Insight Tag's own, different set of rule ids) — LinkedIn needs a
   * SEPARATE conversion rule per event type, unlike Meta/TikTok/GA4's one
   * pixel/property id for every kind, so there's no single `linkedin:
   * string` the way the other three platforms take one. A kind missing
   * from this object (or `undefined`/`null` altogether) skips with
   * "no-public-id", same as the others.
   *
   * 0.10: this is now a DIFFERENT rule id than
   * the one `<AdTags linkedinConversions>` fires from the browser for the
   * same kind — sharing one id between the two was wrong (LinkedIn's own
   * deduplication doc requires a separate conversion rule per data source,
   * paired only by `eventId`, never by the rule id itself):
   * https://learn.microsoft.com/en-us/linkedin/marketing/conversions/deduplication
   */
  readonly linkedin?: Partial<Record<AdConversionKind, string>> | null;
}

export interface ServerConversionInput {
  readonly tenantId: string;
  /** The caller's own id for the conversion — an order number, a sign-up id. Never assumed unique on its own; scoped by `tenantId` in the row's key. */
  readonly conversionKey: string;
  readonly kind: AdConversionKind;
  /** The SAME id the browser tag used for this conversion — `adEventId(kind, conversionKey)` unless the caller has its own convention already shipping. */
  readonly eventId: string;
  readonly value?: number | null;
  /** ISO 4217; default "USD" when there is a value. */
  readonly currency?: string | null;
  readonly items?: readonly ServerConversionItem[];
  /**
   * The customer's email, when there is one — hashed and sent only when
   * BOTH this is a usable address AND `sendHashedEmail` is true. Pass
   * `false` (not `null`) to force this call's hashed-email matching off
   * regardless of `sendHashedEmail`: an override that can only narrow
   * consent, never widen it past what the tenant setting allows.
   */
  readonly email?: string | null | false;
  /**
   * The tenant's own "send hashed email for matching" switch
   * (`getAdTagIds`' `sendHashedEmail`, `analytics_ad_tags.send_hashed_email`
   * — OFF unless the admin form turned it on). Tied to the SAME switch: the
   * visitor's IP address and user agent, which otherwise never leave this
   * function either — see `buildMetaPayload`/`buildTikTokPayload`'s own
   * doc comment for why IP/UA follow email rather than sending
   * unconditionally. Default false (the conservative reading), so an old
   * caller that never passes this sends no email, IP or user agent at all,
   * exactly like the opt-in default.
   */
  readonly sendHashedEmail?: boolean;
  readonly facts: AdRequestFacts;
  /** The public tag ID for each platform (from `getAdTagIds`), null/absent: that platform is skipped with "no-public-id". */
  readonly ids: ServerConversionIds;
  /** When the conversion happened; default now. Older than `CONVERSION_MAX_AGE_MS` is skipped for every platform ("too-old"). */
  readonly occurredAt?: Date;
  /** Staff, a sample or a test order: skipped for every platform ("internal-or-test"), never sent. */
  readonly internalOrTest?: boolean;
  /** A GA4 client id to use ONLY when the request had no `_ga` cookie (a webhook with no browser context) — e.g. a hash of the account id. Never used when the visitor's own cookie is present. */
  readonly ga4ClientIdFallback?: string | null;
  /**
   * The confirmation/landing page's address, without its query (it may carry
   * a payment id) — Meta's `event_source_url`, REQUIRED for a "website"
   * event (0.9.3). With none given, Meta is skipped ("no-source-url")
   * rather than sent an event Meta itself would call invalid; TikTok and
   * GA4 don't need it and are unaffected. Derive it from the request this
   * conversion happened on (its own page, never a referer header someone
   * else controls) — e.g. `new URL(request.url).origin + request.nextUrl.pathname`.
   */
  readonly sourceUrl?: string | null;
  /**
   * This event has NO browser-side copy at all — a webhook, a cron job, an
   * admin action, anything `trackAdConversion`/`<AdConversion>` never ran
   * for (0.9.3). Only `kind: "purchase"` dedupes against a browser copy in
   * GA4 on its own (by `transaction_id`); a "sign_up"/"lead" GA4 send with a
   * real browser copy would be counted TWICE in GA4's reports, so the
   * default (false) skips GA4 for those ("ga4-double-count") — pass `true`
   * only when you are certain no browser ever fires this same event.
   */
  readonly webhookOnly?: boolean;
}

export type SendResult = { readonly ok: true; readonly receipt: Readonly<Record<string, unknown>> } | { readonly ok: false; readonly error: string; readonly receipt: Readonly<Record<string, unknown>> | null };

export type ServerConversionOutcome =
  | { readonly platform: ServerConversionPlatform; readonly status: "sent" }
  | { readonly platform: ServerConversionPlatform; readonly status: "failed"; readonly error: string }
  | { readonly platform: ServerConversionPlatform; readonly status: "skipped"; readonly skipReason: SkipReason | null };

export interface ServerConversionConfig {
  readonly metaAccessToken: string | null;
  readonly metaTestEventCode: string | null;
  readonly tiktokAccessToken: string | null;
  readonly tiktokTestEventCode: string | null;
  readonly ga4ApiSecret: string | null;
  readonly linkedinAccessToken: string | null;
}

/** For a test's or a send's `fetch` and clock. */
export interface ServerConversionDeps {
  readonly tables?: Pick<AnalyticsTables, "adConversions">;
  readonly fetchFn?: typeof fetch;
  readonly now?: Date;
  readonly config?: ServerConversionConfig;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const MAX_SEND_ATTEMPTS = 3;
export const SEND_LEASE_MS = 30 * 1000;
export const FETCH_TIMEOUT_MS = 5 * 1000;
/**
 * Meta accepts `event_time` up to 7 days old; past that it is rejected, so
 * it is never even attempted. The window for Meta, TikTok and GA4.
 */
export const CONVERSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * LinkedIn's own window (0.10.1): `conversionHappenedAt` must be within the
 * past 90 days (its Conversions API error table), so a late LinkedIn send
 * between day 8 and day 90 still goes out instead of being skipped as
 * "too-old" under Meta's 7.
 */
export const LINKEDIN_CONVERSION_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

/** How old a conversion each platform still accepts. */
export function conversionMaxAgeMs(platform: ServerConversionPlatform): number {
  return platform === "linkedin" ? LINKEDIN_CONVERSION_MAX_AGE_MS : CONVERSION_MAX_AGE_MS;
}
/** The error a row holds while its send is under way, same trick as TrailDek's SENDING_NOTE. */
export const SENDING_NOTE = "Sending (not finished yet)";

export const META_API_VERSION = "v25.0";
export const TIKTOK_EVENTS_URL = "https://business-api.tiktok.com/open_api/v1.3/event/track/";
export const GA4_COLLECT_URL = "https://www.google-analytics.com/mp/collect";
/**
 * LinkedIn-Version header (YYYYMM, required on every call): LinkedIn
 * publishes a new one each month and supports each for at least a year —
 * https://learn.microsoft.com/en-us/linkedin/marketing/versioning — bump this
 * periodically, same as META_API_VERSION above. 202610 was the latest
 * confirmed-documented version as of this writing (December 2026).
 */
export const LINKEDIN_API_VERSION = "202610";
export const LINKEDIN_CONVERSION_EVENTS_URL = "https://api.linkedin.com/rest/conversionEvents";

export function metaEventsUrl(pixelId: string): string {
  return `https://graph.facebook.com/${META_API_VERSION}/${encodeURIComponent(pixelId)}/events`;
}

/** The URN `buildLinkedInPayload`'s `conversion` field takes, built from a conversion rule id (digits only — see `AD_TAG_FIELD_RULES.linkedinPurchaseConversionId`). */
export function linkedinConversionUrn(conversionId: string): string {
  return `urn:lla:llaPartnerConversion:${conversionId}`;
}

/** Each platform's standard event name, by conversion kind — mirrors `./ads`' own (unexported) maps and TikTok/GA4's documented names. */
const META_EVENT_NAMES: Readonly<Record<AdConversionKind, string>> = { purchase: "Purchase", sign_up: "CompleteRegistration", lead: "Lead" };
const TIKTOK_EVENT_NAMES: Readonly<Record<AdConversionKind, string>> = { purchase: "CompletePayment", sign_up: "CompleteRegistration", lead: "SubmitForm" };
const GA4_EVENT_NAMES: Readonly<Record<AdConversionKind, string>> = { purchase: "purchase", sign_up: "sign_up", lead: "generate_lead" };
/**
 * LinkedIn's own conversion-rule `type` enum names (confirmed:
 * https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads-reporting/conversions-api-schema)
 * — used here only as this module's own row/idempotency-key label; LinkedIn's
 * wire payload never carries an event name, since each kind already has its
 * own conversion rule (and therefore its own URN) end to end.
 */
const LINKEDIN_EVENT_NAMES: Readonly<Record<AdConversionKind, string>> = { purchase: "PURCHASE", sign_up: "SIGN_UP", lead: "LEAD" };

const EVENT_NAMES: Readonly<Record<ServerConversionPlatform, Readonly<Record<AdConversionKind, string>>>> = {
  meta: META_EVENT_NAMES,
  tiktok: TIKTOK_EVENT_NAMES,
  ga4: GA4_EVENT_NAMES,
  linkedin: LINKEDIN_EVENT_NAMES,
};

// Re-exported so a caller never needs to reach into two subpaths for one id.
export { AD_AUTO_ALLOW_COOKIE, AD_CHOICE_COOKIE, adEventId, adRuleFor, ANALYTICS_PLATFORM_SITE };
export type { AdConversionKind };
// The pure ad-tag helpers for server code (an admin page's read, a server
// action, a layout turning saved IDs into public ones). `./ads` re-exports
// them too, but `./ads` is a "use client" entry: in the app router a server
// module that imports a VALUE from it gets a client reference, not the value,
// and `AD_TAG_FIELDS.map` or `toPublicAdIds(...)` throws at request time.
export {
  AD_TAG_FIELD_RULES,
  AD_TAG_FIELDS,
  adTagFieldErrors,
  GOOGLE_ADS_LABEL_FIELD_FOR_KIND,
  LABEL_NEEDS_ADS_ID_MESSAGE,
  LINKEDIN_CAPI_CONVERSION_ID_FIELD_FOR_KIND,
  LINKEDIN_CONVERSION_ID_FIELD_FOR_KIND,
  LINKEDIN_CONVERSION_NEEDS_PARTNER_ID_MESSAGE,
  NO_AD_PRIVACY_SETTINGS,
  NO_AD_TAG_IDS,
  toAdPrivacySettings,
  toGoogleAdsConversions,
  toLinkedInCapiConversions,
  toLinkedInConversions,
  toPublicAdIds,
} from "./ad-tags.js";
export type { AdPrivacySettings, AdTagField, PublicAdTagIds } from "./ad-tags.js";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

/** Read from `process.env` each time (or a given source, for a test); empty means unset. Never logs or returns the values anywhere else — `getServerConversionStatus` reports only whether each is set. */
export function serverConversionConfig(source: Record<string, string | undefined> = process.env): ServerConversionConfig {
  const read = (name: string) => source[name]?.trim() || null;
  return {
    metaAccessToken: read("META_CAPI_ACCESS_TOKEN"),
    metaTestEventCode: read("META_CAPI_TEST_EVENT_CODE"),
    tiktokAccessToken: read("TIKTOK_EVENTS_ACCESS_TOKEN"),
    tiktokTestEventCode: read("TIKTOK_EVENTS_TEST_EVENT_CODE"),
    ga4ApiSecret: read("GA4_API_SECRET"),
    linkedinAccessToken: read("LINKEDIN_CAPI_ACCESS_TOKEN"),
  };
}

function secretFor(platform: ServerConversionPlatform, config: ServerConversionConfig): string | null {
  if (platform === "meta") return config.metaAccessToken;
  if (platform === "tiktok") return config.tiktokAccessToken;
  if (platform === "linkedin") return config.linkedinAccessToken;
  return config.ga4ApiSecret;
}

function testEventCodeFor(platform: ServerConversionPlatform, config: ServerConversionConfig): string | null {
  if (platform === "meta") return config.metaTestEventCode;
  if (platform === "tiktok") return config.tiktokTestEventCode;
  // GA4's Measurement Protocol has no test-event-code concept (it has a separate debug endpoint, never used here).
  // LinkedIn's Conversions API has no test-mode/sandbox concept either — confirmed: every event it
  // accepts is live, with no dry-run or validation-only endpoint documented — so this never applies
  // to it and `getServerConversionStatus`'s loud test-event-code warning never fires for "linkedin".
  return null;
}

// ---------------------------------------------------------------------------
// Reading the request (adRequestFacts)
// ---------------------------------------------------------------------------

/** Cookie name → raw value from a `Cookie` header (first one wins). Nothing is decoded: every id read here is plain text. */
export function parseCookieHeader(header: string | null | undefined): ReadonlyMap<string, string> {
  const cookies = new Map<string, string>();
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at <= 0) continue;
    const name = part.slice(0, at).trim();
    if (name && !cookies.has(name)) cookies.set(name, part.slice(at + 1).trim());
  }
  return cookies;
}

/** An ad cookie's value, or null when missing or not shaped like one (URL-safe id characters, at most 500 long, an optional required prefix) — a tampered cookie never reaches a platform. */
export function adCookieValue(value: string | undefined, options: { prefix?: string } = {}): string | null {
  if (!value) return null;
  const v = value.trim();
  if (!v || v.length > 500 || !/^[A-Za-z0-9._-]+$/.test(v)) return null;
  if (options.prefix && !v.startsWith(options.prefix)) return null;
  return v;
}

export const cleanFbp = (value: string | undefined): string | null => adCookieValue(value, { prefix: "fb." });
export const cleanFbc = (value: string | undefined): string | null => adCookieValue(value, { prefix: "fb." });
export const cleanTtp = (value: string | undefined): string | null => adCookieValue(value);
export const cleanTtclid = (value: string | undefined): string | null => adCookieValue(value);
export const cleanLiFatId = (value: string | undefined): string | null => adCookieValue(value);

/** The visitor's IP: the first `x-forwarded-for` entry (Vercel puts the client there), else `x-real-ip`. Null unless it looks like an IPv4 or IPv6 address. */
export function clientIp(headers: HeaderSource): string | null {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || headers.get("x-real-ip")?.trim();
  if (!ip || ip.length > 45 || !/^[0-9A-Fa-f:.]+$/.test(ip)) return null;
  return ip;
}

/** The GA4 measurement id ("G-…") among the ./ads `google` prop's ids (a GA4 id and/or a Google Ads "AW-…", comma-separated). */
export function ga4MeasurementIdFromTag(googleTagId: string | null | undefined): string | null {
  for (const id of (googleTagId ?? "").split(",")) {
    const candidate = id.trim().toUpperCase();
    if (/^G-[A-Z0-9]{4,20}$/.test(candidate)) return candidate;
  }
  return null;
}

const GA_CLIENT_ID = /^\d{1,20}\.\d{1,20}$/;

/** `_ga`: "GA1.1.<random>.<first visit>" (GA1.2 on a deeper host) — the client id is the last two parts. */
export function gaClientIdOf(value: string | null | undefined): string | null {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length < 4) return null;
  const id = parts.slice(-2).join(".");
  return GA_CLIENT_ID.test(id) ? id : null;
}

/** `_ga_<measurement id without "G-">`: "GS1.1.<session id>.…" or "GS2.1.s<session id>$o…" — the session id is the third part. */
export function gaSessionIdOf(value: string | null | undefined): string | null {
  if (!value) return null;
  const third = value.split(".")[2];
  const match = third === undefined ? null : /^s?(\d{6,20})(?:$|\$)/.exec(third);
  return match?.[1] ?? null;
}

/** A deterministic GA4 client id for a send with no `_ga` cookie (a webhook with no browser context) — the same for the same `seed` every time, in the cookie's own shape, naming nothing about the seed. */
export function gaClientIdFor(seed: string): string {
  const hex = sha256Hex(`ga-client:${seed}`);
  return `${parseInt(hex.slice(0, 8), 16)}.${parseInt(hex.slice(8, 16), 16)}`;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Trimmed, lower-cased, and shape-checked, as both platforms require before hashing. Null for anything that isn't an address. */
export function normalizeEmailForAds(email: string | null | undefined): string | null {
  const value = email?.trim().toLowerCase();
  return value && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : null;
}

/** SHA-256 of the normalized email, or null when there's no usable email. */
export function hashEmail(email: string | null | undefined): string | null {
  const normalized = normalizeEmailForAds(email);
  return normalized ? sha256Hex(normalized) : null;
}

const NOTHING_READ: Omit<AdRequestFacts, "consent" | "country"> = { gaClientId: null, gaSessionId: null, fbp: null, fbc: null, ttp: null, ttclid: null, liFatId: null, userAgent: null, ip: null };

export interface AdRequestFactsOptions {
  /** The GA4/Google tag id (the same string `<AdTags google={…}>` took), to find the `_ga_<id>` session cookie's name. */
  readonly googleTagId?: string | null;
  /** Override the visitor's country instead of reading `x-vercel-ip-country` — a non-Vercel host reads its own header first. */
  readonly country?: string | null;
}

/**
 * Where the visitor stands, and their ids, read from the request's headers
 * the way `./ads` decides it in the browser: a saved choice (the
 * `AD_CHOICE_COOKIE`) wins; otherwise a privacy signal (Sec-GPC, DNT) refuses
 * outright; otherwise, with NO explicit choice yet, allowed only when the
 * SAME BROWSER already recorded its own automatic allow (`AD_AUTO_ALLOW_COOKIE`
 * — `<AdTags>` writes it the moment it actually loads the tags under the
 * opt-out default), else PENDING (not refused — a visitor who simply hasn't
 * been asked yet, where the rule is opt-in, might still say yes, so a caller
 * may choose to try again later rather than treat "pending" exactly like
 * "refused"). No id is read at all unless the visitor is "allowed":
 * `platformSkipReason` reads a non-"allowed" consent before a single
 * cookie's value is ever touched.
 *
 * BEFORE 0.9.3, the "no explicit choice" case asked `adRuleFor` for the
 * SERVER's own guess instead — the request's `country` header (Vercel's
 * `x-vercel-ip-country`), the one signal a server has that a browser making
 * the SAME decision from its own TIME ZONE does not. The two can disagree
 * (a traveler, a VPN), and when they did, this function could say "allowed"
 * for a visitor whose own browser decided "opt-in, not yet asked" and never
 * loaded a single tag — a server-side send with no browser pixel behind it
 * at all. Reading the browser's own recorded decision instead of guessing
 * again removes that gap; an explicit "granted"/"denied" still wins over
 * either, exactly as before.
 */
export function adRequestFacts(headers: HeaderSource, options: AdRequestFactsOptions = {}): AdRequestFacts {
  const cookies = parseCookieHeader(headers.get("cookie"));
  const saved = cookies.get(AD_CHOICE_COOKIE);
  const choice = saved === "granted" || saved === "denied" ? saved : null;
  const autoAllowed = choice === null && adCookieValue(cookies.get(AD_AUTO_ALLOW_COOKIE)) !== null;
  const privacySignal = headers.get("sec-gpc") === "1" || headers.get("dnt") === "1";
  const country = options.country?.trim().toUpperCase() || headers.get("x-vercel-ip-country")?.trim().toUpperCase() || null;
  const consent: AdConsent = privacySignal || choice === "denied" ? "refused" : choice === "granted" || autoAllowed ? "allowed" : "pending";
  if (consent !== "allowed") return { consent, country, ...NOTHING_READ };
  const measurementId = ga4MeasurementIdFromTag(options.googleTagId);
  const userAgent = headers.get("user-agent");
  return {
    consent,
    country,
    gaClientId: gaClientIdOf(cookies.get("_ga")),
    gaSessionId: measurementId === null ? null : gaSessionIdOf(cookies.get(`_ga_${measurementId.slice(2)}`)),
    fbp: cleanFbp(cookies.get("_fbp")),
    fbc: cleanFbc(cookies.get("_fbc")),
    ttp: cleanTtp(cookies.get("_ttp")),
    ttclid: cleanTtclid(cookies.get("ttclid")),
    liFatId: cleanLiFatId(cookies.get("li_fat_id")),
    userAgent: userAgent && userAgent.length <= 512 ? userAgent : null,
    ip: clientIp(headers),
  };
}

// ---------------------------------------------------------------------------
// Decisions (pure)
// ---------------------------------------------------------------------------

/** Why this platform must not send, or null when it may — never the network, never a row, just the inputs. */
export function platformSkipReason(input: { consentAllowed: boolean; publicId: string | null; secret: string | null }): SkipReason | null {
  if (!input.consentAllowed) return "no-consent";
  if (!input.publicId) return "no-public-id";
  if (!input.secret) return "no-secret";
  return null;
}

/**
 * The two skip reasons that are specific to ONE platform rather than shared
 * by all three (0.9.3) — checked only once consent is already allowed, so
 * "no-consent" still wins when it applies:
 *
 *   - Meta REQUIRES `event_source_url` for a "website" event; with none
 *     given, Meta would reject it outright, so it is never even attempted
 *     ("no-source-url").
 *   - GA4 dedupes a Measurement Protocol copy against the browser's own gtag
 *     copy ONLY for a purchase (by `transaction_id`) — a "sign_up"/"lead"
 *     copy with no dedupe key would be counted TWICE in GA4's reports
 *     whenever the browser also ran, so GA4 is skipped unless this is a
 *     purchase OR the caller marked it `webhookOnly` (no browser copy exists
 *     to double with) ("ga4-double-count").
 */
function extraSkipReason(platform: ServerConversionPlatform, input: Pick<ServerConversionInput, "kind" | "sourceUrl" | "webhookOnly">): SkipReason | null {
  if (platform === "meta" && !input.sourceUrl) return "no-source-url";
  if (platform === "ga4" && input.kind !== "purchase" && !input.webhookOnly) return "ga4-double-count";
  return null;
}

/** The gate that applies before a platform's own checks. `maxAgeMs` defaults to `CONVERSION_MAX_AGE_MS`; `sendServerConversion` passes each platform's own (`conversionMaxAgeMs`). */
export function conversionGateReason(input: { internalOrTest?: boolean; occurredAt?: Date; now: Date; maxAgeMs?: number }): SkipReason | null {
  if (input.internalOrTest) return "internal-or-test";
  const occurredAt = input.occurredAt ?? input.now;
  if (input.now.getTime() - occurredAt.getTime() > (input.maxAgeMs ?? CONVERSION_MAX_AGE_MS)) return "too-old";
  return null;
}

// ---------------------------------------------------------------------------
// Payload builders (pure)
// ---------------------------------------------------------------------------

/** Unix seconds, never in the future (every platform rejects those). */
export function eventTimeSeconds(occurredAt: Date, now: Date): number {
  return Math.floor(Math.min(occurredAt.getTime(), now.getTime()) / 1000);
}

function present<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [key, value] of Object.entries(obj)) if (value !== null && value !== undefined && value !== "") (out as Record<string, unknown>)[key] = value;
  return out;
}

function moneyOf(value: number | null | undefined, currency: string | null | undefined): { value: number; currency: string } | null {
  return typeof value === "number" && Number.isFinite(value) ? { value, currency: currency?.trim().toUpperCase() || "USD" } : null;
}

/**
 * Whether THIS call may include hashed-email matching data at all: the
 * tenant's own switch is on, AND the caller hasn't forced it off for this
 * one send with `email: false`. `email` being `null`/absent isn't a
 * refusal, just nothing to hash — matching is still "allowed", it just has
 * nothing to send.
 */
function emailMatchAllowed(input: Pick<ServerConversionInput, "email" | "sendHashedEmail">): boolean {
  return input.sendHashedEmail === true && input.email !== false;
}

export interface BuildPayloadOptions {
  readonly now: Date;
  /** The confirmation/landing page's address, without its query (it may carry payment ids). */
  readonly sourceUrl?: string | null;
  readonly testEventCode?: string | null;
}

/**
 * Meta Conversions API body. `event_id` is exactly `input.eventId`, so Meta
 * pairs it with the pixel's `eventID` and counts the sale once.
 * `event_source_url` is REQUIRED by Meta for a "website" `action_source`
 * (0.9.3) — `sendServerConversion` never calls this at all without one; see
 * `ServerConversionInput.sourceUrl`'s own doc comment.
 *
 * `em`/`client_ip_address` are OPT-IN, tied to ONE switch
 * (`emailMatchAllowed`): this bundle's privacy clause names "hashed email,
 * IP, user agent" as a single disclosure, not three separate ones — but
 * `client_user_agent` is ALWAYS sent regardless (0.9.3), because Meta
 * requires it for a "website" event (an event with none of it is accepted
 * but scored for much weaker match quality, and Meta's own docs call it
 * out as expected on every web event) — a user agent string identifies a
 * BROWSER, not a person, the same reasoning that already left `fbp`/`fbc`
 * (Meta's own first-party browser/click-id cookies) ungated below. The IP
 * address is the one field that stays privacy-gated: unlike a user agent
 * string, an IP address routinely identifies a specific HOUSEHOLD, which is
 * why this bundle's privacy clause calls it out by name and ties it to the
 * same opt-in switch as the hashed email.
 */
export function buildMetaPayload(input: ServerConversionInput, options: BuildPayloadOptions): Record<string, unknown> {
  const money = moneyOf(input.value, input.currency);
  const matching = emailMatchAllowed(input);
  const emailHash = matching ? hashEmail(typeof input.email === "string" ? input.email : null) : null;
  const event = {
    event_name: EVENT_NAMES.meta[input.kind],
    event_time: eventTimeSeconds(input.occurredAt ?? options.now, options.now),
    event_id: input.eventId,
    action_source: "website",
    event_source_url: options.sourceUrl ?? undefined,
    user_data: present({
      em: emailHash ? [emailHash] : null,
      client_ip_address: matching ? input.facts.ip : null,
      client_user_agent: input.facts.userAgent,
      fbp: input.facts.fbp,
      fbc: input.facts.fbc,
    }),
    ...(money || input.items
      ? {
          custom_data: {
            ...(money ? { value: money.value, currency: money.currency } : {}),
            ...(input.items ? { content_ids: [...new Set(input.items.map((i) => i.id))], contents: input.items.map((i) => ({ id: i.id, quantity: i.quantity, item_price: i.price })), content_type: "product", num_items: input.items.reduce((n, i) => n + i.quantity, 0) } : {}),
            order_id: input.conversionKey,
          },
        }
      : {}),
  };
  return { data: [event], ...(options.testEventCode ? { test_event_code: options.testEventCode } : {}) };
}

/**
 * TikTok Events API body. `event_id` matches the pixel's own `event_id` for
 * the same sale. `email`/`ip`/`user_agent` follow the SAME opt-in switch as
 * Meta's payload above, for the same reason (one privacy disclosure, not
 * three); `ttp`/`ttclid` (TikTok's own first-party ids) are not gated.
 */
export function buildTikTokPayload(input: ServerConversionInput, pixelId: string, options: BuildPayloadOptions): Record<string, unknown> {
  const money = moneyOf(input.value, input.currency);
  const matching = emailMatchAllowed(input);
  const emailHash = matching ? hashEmail(typeof input.email === "string" ? input.email : null) : null;
  return {
    event_source: "web",
    event_source_id: pixelId,
    ...(options.testEventCode ? { test_event_code: options.testEventCode } : {}),
    data: [
      {
        event: EVENT_NAMES.tiktok[input.kind],
        event_time: eventTimeSeconds(input.occurredAt ?? options.now, options.now),
        event_id: input.eventId,
        user: present({ email: emailHash, ip: matching ? input.facts.ip : null, user_agent: matching ? input.facts.userAgent : null, ttp: input.facts.ttp, ttclid: input.facts.ttclid }),
        ...(money || input.items
          ? {
              properties: {
                ...(money ? { value: money.value, currency: money.currency } : {}),
                ...(input.items ? { content_type: "product", content_ids: [...new Set(input.items.map((i) => i.id))], contents: input.items.map((i) => ({ content_id: i.id, quantity: i.quantity, price: i.price })) } : {}),
                order_id: input.conversionKey,
              },
            }
          : {}),
        ...(options.sourceUrl ? { page: { url: options.sourceUrl } } : {}),
      },
    ],
  };
}

/** GA4 Measurement Protocol body, or null when there is no client id to send it under (no `_ga` cookie and no `ga4ClientIdFallback`) — that platform is then recorded "failed", not sent blindly under a made-up visitor. `transaction_id` is `input.eventId`, exactly as the browser tag sends it, so a purchase reported by both is one purchase in GA4's reports. */
export function buildGa4Payload(input: ServerConversionInput, options: BuildPayloadOptions): Record<string, unknown> | null {
  const clientId = input.facts.gaClientId ?? input.ga4ClientIdFallback ?? null;
  if (clientId === null) return null;
  const money = moneyOf(input.value, input.currency);
  const params: Record<string, unknown> = {
    transaction_id: input.eventId,
    ...(money ? { value: money.value, currency: money.currency } : {}),
    ...(input.facts.gaSessionId ? { session_id: input.facts.gaSessionId } : {}),
    engagement_time_msec: 1,
  };
  return { client_id: clientId, events: [{ name: EVENT_NAMES.ga4[input.kind], params }] };
}

/**
 * LinkedIn Conversions API body, or null when there is no user identifier at
 * all to send — LinkedIn rejects an event with none (`userIds` must contain
 * at least one of SHA256_EMAIL, LINKEDIN_FIRST_PARTY_ADS_TRACKING_UUID,
 * PLAINTEXT_IP_ADDRESS, GOOGLE_AID, a name pair, externalIds or a lead urn —
 * https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads-reporting/conversions-api-schema),
 * so a call with nothing to identify the visitor is recorded "failed" here
 * rather than sent to fail the same way at LinkedIn, mirroring
 * `buildGa4Payload`'s own null-for-nothing-to-send pattern.
 *
 * `conversionId` is the per-kind id from `ServerConversionIds.linkedin`
 * (`toLinkedInCapiConversions`'s result — the Conversions API's own
 * conversion rule, a separate rule from the Insight Tag's), wrapped into
 * the `urn:lla:llaPartnerConversion:…` URN `linkedinConversionUrn`
 * builds. `conversionHappenedAt` is MILLISECONDS (Meta/TikTok above take
 * seconds). `conversionValue.amount` is a STRING per LinkedIn's own sample
 * payloads ("50.0"), not a number.
 *
 * `em` (SHA256_EMAIL) and the plaintext IP follow the SAME opt-in switch as
 * Meta's/TikTok's payloads above, for the same reason (this bundle's privacy
 * clause names hashed email, IP and user agent as one disclosure) — LinkedIn
 * itself doesn't require that pairing, but this module's own privacy stance
 * does. `li_fat_id` (LINKEDIN_FIRST_PARTY_ADS_TRACKING_UUID) is NOT gated:
 * like `fbp`/`fbc`/`ttp`/`ttclid` above, it identifies a visit the Insight
 * Tag itself already disclosed by setting that cookie, not a new piece of
 * contact information. LinkedIn has no user-agent field in this schema, so
 * (unlike Meta/TikTok) there's nothing to send even when matching is allowed.
 */
export function buildLinkedInPayload(input: ServerConversionInput, conversionId: string, options: BuildPayloadOptions): Record<string, unknown> | null {
  const money = moneyOf(input.value, input.currency);
  const matching = emailMatchAllowed(input);
  const emailHash = matching ? hashEmail(typeof input.email === "string" ? input.email : null) : null;
  const userIds: Array<Record<string, string>> = [];
  if (emailHash) userIds.push({ idType: "SHA256_EMAIL", idValue: emailHash });
  if (input.facts.liFatId) userIds.push({ idType: "LINKEDIN_FIRST_PARTY_ADS_TRACKING_UUID", idValue: input.facts.liFatId });
  if (matching && input.facts.ip) userIds.push({ idType: "PLAINTEXT_IP_ADDRESS", idValue: input.facts.ip });
  if (userIds.length === 0) return null;
  return {
    conversion: linkedinConversionUrn(conversionId),
    conversionHappenedAt: eventTimeSeconds(input.occurredAt ?? options.now, options.now) * 1000,
    ...(money ? { conversionValue: { currencyCode: money.currency, amount: money.value.toFixed(2) } } : {}),
    user: { userIds },
    eventId: input.eventId,
  };
}

// ---------------------------------------------------------------------------
// Reading the platforms' answers (pure)
// ---------------------------------------------------------------------------

const ERROR_MAX = 300;
const clip = (message: string): string => (message.length > ERROR_MAX ? `${message.slice(0, ERROR_MAX - 1)}…` : message);
const asRecord = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

/** Meta answers `{ events_received, fbtrace_id }`, or `{ error: { … } }`. */
export function readMetaResponse(status: number, body: unknown): SendResult {
  const json = asRecord(body);
  const error = asRecord(json?.error);
  if (status >= 200 && status < 300 && !error && typeof json?.events_received === "number") {
    return { ok: true, receipt: present({ events_received: json.events_received, fbtrace_id: typeof json.fbtrace_id === "string" ? json.fbtrace_id : null }) };
  }
  const message = typeof error?.message === "string" ? error.message : null;
  const traceId = typeof error?.fbtrace_id === "string" ? error.fbtrace_id : typeof json?.fbtrace_id === "string" ? json.fbtrace_id : null;
  const receipt = present({ code: typeof error?.code === "number" ? error.code : null, fbtrace_id: traceId });
  return { ok: false, error: clip(message ? `Meta said: ${message}` : `Meta answered HTTP ${status}`), receipt: Object.keys(receipt).length > 0 ? receipt : null };
}

/** TikTok answers `{ code, message, request_id }`; code 0 means accepted. */
export function readTikTokResponse(status: number, body: unknown): SendResult {
  const json = asRecord(body);
  const code = typeof json?.code === "number" ? json.code : null;
  const receipt = present({ code, request_id: typeof json?.request_id === "string" ? json.request_id : null });
  if (status >= 200 && status < 300 && code === 0) return { ok: true, receipt };
  const message = typeof json?.message === "string" ? json.message : null;
  return { ok: false, error: clip(message ? `TikTok said: ${message}${code !== null ? ` (code ${code})` : ""}` : `TikTok answered HTTP ${status}`), receipt: Object.keys(receipt).length > 0 ? receipt : null };
}

/** GA4's Measurement Protocol answers 204/200 with no useful body on success; anything else is the error, verbatim (it is never JSON). */
export function readGa4Response(status: number, bodyText: string): SendResult {
  if (status >= 200 && status < 300) return { ok: true, receipt: {} };
  return { ok: false, error: clip(bodyText ? `GA4 said: ${bodyText}` : `GA4 answered HTTP ${status}`), receipt: null };
}

/** LinkedIn answers `201 Created` with no documented success body; a failure is a REST.li error object, `{ status, message, serviceErrorCode }` (per its own error-table samples), or (for a batch, not used here) a `batchIndex`-scoped message. */
export function readLinkedInResponse(status: number, body: unknown): SendResult {
  if (status >= 200 && status < 300) return { ok: true, receipt: {} };
  const json = asRecord(body);
  const message = typeof json?.message === "string" ? json.message : null;
  const serviceErrorCode = typeof json?.serviceErrorCode === "number" ? json.serviceErrorCode : null;
  const receipt = present({ serviceErrorCode });
  return {
    ok: false,
    error: clip(message ? `LinkedIn said: ${message}${serviceErrorCode !== null ? ` (code ${serviceErrorCode})` : ""}` : `LinkedIn answered HTTP ${status}`),
    receipt: Object.keys(receipt).length > 0 ? receipt : null,
  };
}

// ---------------------------------------------------------------------------
// Rows (claim-before-send)
// ---------------------------------------------------------------------------

type RowTables = Pick<AnalyticsTables, "adConversions">;

function rowKeyColumns(tables: RowTables) {
  return [tables.adConversions.tenantId, tables.adConversions.conversionKey, tables.adConversions.platform, tables.adConversions.eventName];
}

function rowWhere(tables: RowTables, tenantId: string, conversionKey: string, platform: ServerConversionPlatform, eventName: string) {
  const t = tables.adConversions;
  return and(eq(t.tenantId, tenantId), eq(t.conversionKey, conversionKey), eq(t.platform, platform), eq(t.eventName, eventName));
}

async function recordSkip(db: AnalyticsDb, tables: RowTables, row: { tenantId: string; conversionKey: string; platform: ServerConversionPlatform; eventName: string; eventId: string; kind: AdConversionKind; reason: SkipReason }): Promise<void> {
  await db
    .insert(tables.adConversions)
    .values({ tenantId: row.tenantId, conversionKey: row.conversionKey, platform: row.platform, eventName: row.eventName, eventId: row.eventId, kind: row.kind, status: "skipped", skipReason: row.reason, attempts: 0 })
    .onConflictDoNothing({ target: rowKeyColumns(tables) });
}

/** Claim the send: a new row, or a failed one past its lease that may be tried again. Returns the row's id when THIS call should send, else null. */
async function claimSend(
  db: AnalyticsDb,
  tables: RowTables,
  row: { tenantId: string; conversionKey: string; platform: ServerConversionPlatform; eventName: string; eventId: string; kind: AdConversionKind },
  now: Date,
): Promise<{ id: string } | null> {
  const inserted = await db
    .insert(tables.adConversions)
    .values({ tenantId: row.tenantId, conversionKey: row.conversionKey, platform: row.platform, eventName: row.eventName, eventId: row.eventId, kind: row.kind, status: "failed", error: SENDING_NOTE, attempts: 1 })
    .onConflictDoNothing({ target: rowKeyColumns(tables) })
    .returning({ id: tables.adConversions.id });
  if (inserted[0]) return inserted[0];

  const retried = await db
    .update(tables.adConversions)
    .set({ attempts: sql`${tables.adConversions.attempts} + 1`, error: SENDING_NOTE, updatedAt: now })
    .where(and(rowWhere(tables, row.tenantId, row.conversionKey, row.platform, row.eventName), eq(tables.adConversions.status, "failed"), lt(tables.adConversions.attempts, MAX_SEND_ATTEMPTS), lt(tables.adConversions.updatedAt, new Date(now.getTime() - SEND_LEASE_MS))))
    .returning({ id: tables.adConversions.id });
  return retried[0] ?? null;
}

async function recordResult(db: AnalyticsDb, tables: RowTables, id: string, result: SendResult, now: Date): Promise<void> {
  await db
    .update(tables.adConversions)
    .set(
      result.ok
        ? { status: "sent", error: null, response: JSON.stringify(result.receipt), sentAt: now, updatedAt: now }
        : { status: "failed", error: result.error, response: result.receipt ? JSON.stringify(result.receipt) : null, updatedAt: now },
    )
    .where(eq(tables.adConversions.id, id));
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

async function postJson(fetchFn: typeof fetch, url: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: unknown }> {
  const res = await fetchFn(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    /* not JSON — the status alone says what happened */
  }
  return { status: res.status, body: json };
}

function describeFetchError(platformName: string, err: unknown, secret: string): string {
  const fields = (typeof err === "object" && err !== null ? err : {}) as { name?: unknown; message?: unknown };
  const message =
    fields.name === "TimeoutError" || fields.name === "AbortError"
      ? `${platformName} didn't answer within ${FETCH_TIMEOUT_MS / 1000} seconds`
      : `Couldn't reach ${platformName}: ${typeof fields.message === "string" ? fields.message : String(err)}`.slice(0, 300);
  return redactSecret(message, secret);
}

/**
 * Strips a platform's own access token/secret — raw or URL-encoded — from a
 * message before it is ever stored or shown (0.9.3). Meta's and TikTok's no
 * longer travel in a URL at all (the access token moves to the POST body
 * below, same reasoning as `./ad-spend`'s `redactToken` for Meta's Marketing
 * API); GA4's Measurement Protocol gives `api_secret` no home but the query
 * string, so its URL still carries it. Applied to every platform's error
 * message regardless, so a future network layer that happens to echo a
 * request URL back can never leak one through this file.
 */
function redactSecret(text: string, secret: string): string {
  if (!secret) return text;
  return text.split(secret).join("[redacted]").split(encodeURIComponent(secret)).join("[redacted]");
}

/** The platform name as it reads in a describeFetchError/error message. */
const PLATFORM_DISPLAY_NAME: Readonly<Record<ServerConversionPlatform, string>> = { meta: "Meta", tiktok: "TikTok", ga4: "GA4", linkedin: "LinkedIn" };

async function sendToPlatform(platform: ServerConversionPlatform, input: ServerConversionInput, publicId: string, secret: string, config: ServerConversionConfig, now: Date, fetchFn: typeof fetch): Promise<SendResult> {
  const options: BuildPayloadOptions = { now, testEventCode: testEventCodeFor(platform, config), sourceUrl: input.sourceUrl ?? null };
  try {
    if (platform === "meta") {
      // The access token in the POST BODY (0.9.3), never the URL query
      // string: a URL is far more likely to end up in a log line, a proxy's
      // access log or (before this fix) an error message than a JSON body
      // ever is. `access_token` sits beside `data`/`test_event_code`, which
      // is exactly how Meta's own server SDKs send it.
      const body = { ...buildMetaPayload(input, options), access_token: secret };
      const res = await postJson(fetchFn, metaEventsUrl(publicId), body);
      return readMetaResponse(res.status, res.body);
    }
    if (platform === "tiktok") {
      const body = buildTikTokPayload(input, publicId, options);
      const res = await postJson(fetchFn, TIKTOK_EVENTS_URL, body, { "Access-Token": secret });
      return readTikTokResponse(res.status, res.body);
    }
    if (platform === "linkedin") {
      const body = buildLinkedInPayload(input, publicId, options);
      if (body === null) return { ok: false, error: "LinkedIn: no user identifier to send (no hashed email allowed, no li_fat_id click-id cookie, and no IP allowed)", receipt: null };
      const res = await postJson(fetchFn, LINKEDIN_CONVERSION_EVENTS_URL, body, { Authorization: `Bearer ${secret}`, "Linkedin-Version": LINKEDIN_API_VERSION, "X-Restli-Protocol-Version": "2.0.0" });
      return readLinkedInResponse(res.status, res.body);
    }
    const body = buildGa4Payload(input, options);
    if (body === null) return { ok: false, error: "GA4: no client id (no _ga cookie, and no ga4ClientIdFallback given)", receipt: null };
    const url = new URL(GA4_COLLECT_URL);
    url.searchParams.set("measurement_id", publicId);
    url.searchParams.set("api_secret", secret);
    const res = await fetchFn(url.toString(), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    return readGa4Response(res.status, await res.text().catch(() => ""));
  } catch (err) {
    return { ok: false, error: describeFetchError(PLATFORM_DISPLAY_NAME[platform], err, secret), receipt: null };
  }
}

/**
 * Record (and where allowed and configured, send) this conversion to every
 * platform. Never throws — a platform's own failure, or an unexpected error
 * anywhere in here, becomes a "failed" outcome for that platform (or, if it
 * happened before any platform could be reached, for all three) rather than
 * an exception reaching the caller.
 */
export async function sendServerConversion(db: AnalyticsDb, input: ServerConversionInput, deps: ServerConversionDeps = {}): Promise<ServerConversionOutcome[]> {
  const tables = deps.tables ?? analyticsTables;
  const now = deps.now ?? new Date();
  const config = deps.config ?? serverConversionConfig();
  const fetchFn = deps.fetchFn ?? fetch;
  try {
    const consentAllowed = input.facts.consent === "allowed";
    return await Promise.all(
      SERVER_CONVERSION_PLATFORMS.map(async (platform): Promise<ServerConversionOutcome> => {
        try {
          const eventName = EVENT_NAMES[platform][input.kind];
          // LinkedIn's "public id" is per-kind (a separate conversion rule per
          // event type — see ServerConversionIds.linkedin's own doc comment);
          // every other platform has one id for every kind.
          const publicId = platform === "linkedin" ? (input.ids.linkedin?.[input.kind] ?? null) : (input.ids[platform] ?? null);
          const secret = secretFor(platform, config);
          const gateReason = conversionGateReason({ internalOrTest: input.internalOrTest, occurredAt: input.occurredAt, now, maxAgeMs: conversionMaxAgeMs(platform) });
          const reason =
            gateReason ??
            (consentAllowed ? extraSkipReason(platform, input) : null) ??
            platformSkipReason({ consentAllowed, publicId, secret }) ??
            // LinkedIn rejects a conversion with no user identifier at all (0.10.1):
            // that's a final skip with its own reason, never a failed send to retry.
            (platform === "linkedin" && buildLinkedInPayload(input, publicId as string, { now }) === null ? "no-identifier" : null);
          if (reason) {
            // A platform this app doesn't use at all (no public id AND no secret)
            // leaves no row (0.10.1): one conversion shouldn't log a "skipped"
            // line for every platform the kit knows about. The outcome still says why.
            if (reason === "no-public-id" && !secret) return { platform, status: "skipped", skipReason: reason };
            await recordSkip(db, tables, { tenantId: input.tenantId, conversionKey: input.conversionKey, platform, eventName, eventId: input.eventId, kind: input.kind, reason });
            return { platform, status: "skipped", skipReason: reason };
          }
          const claim = await claimSend(db, tables, { tenantId: input.tenantId, conversionKey: input.conversionKey, platform, eventName, eventId: input.eventId, kind: input.kind }, now);
          if (!claim) return { platform, status: "skipped", skipReason: null }; // already sent, or leased by another request right now
          const result = await sendToPlatform(platform, input, publicId as string, secret as string, config, now, fetchFn);
          await recordResult(db, tables, claim.id, result, now);
          return result.ok ? { platform, status: "sent" } : { platform, status: "failed", error: result.error };
        } catch (err) {
          return { platform, status: "failed", error: err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300) };
        }
      }),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300);
    return SERVER_CONVERSION_PLATFORMS.map((platform) => ({ platform, status: "failed", error: message }));
  }
}

// ---------------------------------------------------------------------------
// Admin: status (never leaks a secret's value)
// ---------------------------------------------------------------------------

export interface ServerConversionStatusRow {
  readonly conversionKey: string;
  readonly platform: ServerConversionPlatform;
  readonly eventName: string;
  readonly kind: string;
  readonly status: string;
  readonly skipReason: string | null;
  readonly error: string | null;
  readonly attempts: number;
  readonly sentAt: Date | null;
  readonly createdAt: Date;
}

export interface ServerConversionPlatformStatus {
  readonly platform: ServerConversionPlatform;
  readonly tokenEnvVar: string;
  readonly tokenSet: boolean;
  readonly publicIdSet: boolean;
  /** True when a test-event code is set — show a loud warning: every real sale is going to this platform's Test Events tool, not counting. */
  readonly testCodeSet: boolean;
}

export interface ServerConversionStatusReport {
  readonly platforms: readonly ServerConversionPlatformStatus[];
  readonly recent: readonly ServerConversionStatusRow[];
}

const TOKEN_ENV_VAR: Readonly<Record<ServerConversionPlatform, string>> = { meta: "META_CAPI_ACCESS_TOKEN", tiktok: "TIKTOK_EVENTS_ACCESS_TOKEN", ga4: "GA4_API_SECRET", linkedin: "LINKEDIN_CAPI_ACCESS_TOKEN" };

const RECENT_LIMIT = 20;

/** For an admin "Server conversions" page: per platform, whether its token/secret env var is set (yes/no only, NEVER the value), its public ID, and whether a test-event code is set; plus the newest rows for this tenant. */
export async function getServerConversionStatus(
  db: AnalyticsDb,
  tenantId: string,
  options: { tables?: RowTables; config?: ServerConversionConfig; ids?: ServerConversionIds; limit?: number } = {},
): Promise<ServerConversionStatusReport> {
  const tables = options.tables ?? analyticsTables;
  const config = options.config ?? serverConversionConfig();
  const ids = options.ids ?? {};
  const t = tables.adConversions;
  const recent = await db
    .select({ conversionKey: t.conversionKey, platform: t.platform, eventName: t.eventName, kind: t.kind, status: t.status, skipReason: t.skipReason, error: t.error, attempts: t.attempts, sentAt: t.sentAt, createdAt: t.createdAt })
    .from(t)
    .where(eq(t.tenantId, tenantId))
    .orderBy(desc(t.createdAt))
    .limit(options.limit ?? RECENT_LIMIT);
  return {
    platforms: SERVER_CONVERSION_PLATFORMS.map((platform) => ({
      platform,
      tokenEnvVar: TOKEN_ENV_VAR[platform],
      tokenSet: secretFor(platform, config) !== null,
      // LinkedIn: "an id is set" means at least one of its three per-kind
      // conversion rule ids is — there's no single id the way the other
      // three platforms each have one.
      publicIdSet: platform === "linkedin" ? Object.values(ids.linkedin ?? {}).some(Boolean) : Boolean(ids[platform]),
      testCodeSet: testEventCodeFor(platform, config) !== null,
    })),
    recent: recent as ServerConversionStatusRow[],
  };
}

// ---------------------------------------------------------------------------
// Admin-editable ad tag IDs (w5) — env fallback, re-validated, never trusted blind
// ---------------------------------------------------------------------------

type AdTagTables = Pick<AnalyticsTables, "adTags">;

/**
 * The env vars `getAdTagIds` falls back to when a field has no row, or the
 * row's value for it is null — the same `NEXT_PUBLIC_*` names `./ads`'
 * `AdTagProps` takes, so an app that never writes a row behaves exactly as
 * it did on env alone.
 *
 * The three `*CapiConversionId` fields (0.10) are
 * deliberately NOT `NEXT_PUBLIC_*` — unlike the Insight Tag's ids three
 * lines above (which the browser must read), these are read only by this
 * server module, same visibility as `LINKEDIN_CAPI_ACCESS_TOKEN` beside them.
 */
export function envAdTagIds(env: Record<string, string | undefined> = process.env): Record<AdTagField, string | null> {
  const googleTag = env.NEXT_PUBLIC_GOOGLE_TAG_ID;
  const googleAdsId = (googleTag ?? "").split(",").map((id) => id.trim().toUpperCase()).find((id) => /^AW-\d{6,15}$/.test(id)) ?? null;
  return {
    metaPixelId: env.NEXT_PUBLIC_META_PIXEL_ID?.trim() || null,
    ga4MeasurementId: ga4MeasurementIdFromTag(googleTag ?? null),
    googleAdsId,
    googleAdsPurchaseLabel: env.NEXT_PUBLIC_GOOGLE_ADS_PURCHASE_LABEL?.trim() || null,
    googleAdsSignUpLabel: env.NEXT_PUBLIC_GOOGLE_ADS_SIGN_UP_LABEL?.trim() || null,
    googleAdsLeadLabel: env.NEXT_PUBLIC_GOOGLE_ADS_LEAD_LABEL?.trim() || null,
    tiktokPixelId: env.NEXT_PUBLIC_TIKTOK_PIXEL_ID?.trim() || null,
    pinterestTagId: env.NEXT_PUBLIC_PINTEREST_TAG_ID?.trim() || null,
    linkedinPartnerId: env.NEXT_PUBLIC_LINKEDIN_PARTNER_ID?.trim() || null,
    linkedinPurchaseConversionId: env.NEXT_PUBLIC_LINKEDIN_PURCHASE_CONVERSION_ID?.trim() || null,
    linkedinSignUpConversionId: env.NEXT_PUBLIC_LINKEDIN_SIGN_UP_CONVERSION_ID?.trim() || null,
    linkedinLeadConversionId: env.NEXT_PUBLIC_LINKEDIN_LEAD_CONVERSION_ID?.trim() || null,
    linkedinPurchaseCapiConversionId: env.LINKEDIN_PURCHASE_CAPI_CONVERSION_ID?.trim() || null,
    linkedinSignUpCapiConversionId: env.LINKEDIN_SIGN_UP_CAPI_CONVERSION_ID?.trim() || null,
    linkedinLeadCapiConversionId: env.LINKEDIN_LEAD_CAPI_CONVERSION_ID?.trim() || null,
  };
}

export interface GetAdTagIdsOptions {
  readonly tables?: AdTagTables;
  readonly env?: Record<string, string | undefined>;
  /** Local dev and previews must never send test traffic to the ad accounts: true forces every ID to null (and `sendHashedEmail` to false), exactly like `./ad-tags`' `toPublicAdIds`/`toAdPrivacySettings`. Pass `isLocalRun()` from `@adminigloo/env`, or your own check. Default false. */
  readonly nonProduction?: boolean;
  /**
   * Opt-in (0.9.3). Default: `tenantId === ANALYTICS_PLATFORM_SITE`, i.e.
   * automatic for the ONE tenant that is this deployment's own site — never
   * a customer company — and off for every other tenant id. Pass `true`
   * explicitly only for a caller that is certain this IS that same site (a
   * customer tenant must never get env fallback; see this option's own two
   * effects below).
   *
   * TWO EFFECTS, not one, because env is also what `./ads`' `<AdTags>` (the
   * browser pixels) and a `/privacy-choices`-style page read for THIS site:
   *
   *   1. A blank DB field falls back to env, field by field — the ORIGINAL
   *      behaviour, so a single-tenant app that never writes a row keeps
   *      working on env alone.
   *   2. For the five platform ID fields (not the three Google Ads
   *      conversion LABELS, which have no browser tag of their own to
   *      diverge from), a SAVED id is only used when that SAME platform's
   *      env var is also set; for LinkedIn's seven fields (0.10), when
   *      `NEXT_PUBLIC_LINKEDIN_PARTNER_ID` is set. Without this, an admin typing a Meta Pixel ID
   *      into the form with no `NEXT_PUBLIC_META_PIXEL_ID` set would turn on
   *      a real server-side send to Meta for a platform the browser pixel
   *      never loaded and a privacy page that reads only env never named —
   *      exactly the mismatch this guards against.
   *
   * Off (the default for any other tenant id), NEITHER effect applies: a
   * customer tenant's saved row is trusted (and re-validated) entirely on
   * its own, with no env involved at all — env is this deployment's, never a
   * customer's.
   */
  readonly envFallback?: boolean;
}

/** `getAdTagIds`' result: the public ID set, plus the one tenant-level privacy setting that lives on the same row — whether `sendServerConversion` may send a hashed email (and, tied to the same switch, IP/user agent) for match quality. OFF unless the tenant's own admin form turned it on. */
export type AdTagIdsAndSettings = PublicAdTagIds & AdPrivacySettings;

/**
 * Each field whose platform has a BROWSER pixel/tag env var (`envAdTagIds`),
 * mapped to the env-backed field that switches that platform's tag (and the
 * privacy page's row for it) on. Never the three Google Ads conversion LABEL
 * fields, which have no env var and no browser tag of their own.
 *
 * LinkedIn (0.10) has seven fields but one switch: the Insight Tag and the
 * privacy row both key off `NEXT_PUBLIC_LINKEDIN_PARTNER_ID`, so every
 * LinkedIn id (the Conversions API's server-only ones included) counts only
 * once the Partner ID's env var is set. Without that, a saved Conversions API
 * id alone would turn on a server send to LinkedIn that the privacy page
 * never names.
 */
const BROWSER_GATE_FOR_FIELD: Readonly<Partial<Record<AdTagField, AdTagField>>> = {
  metaPixelId: "metaPixelId",
  ga4MeasurementId: "ga4MeasurementId",
  googleAdsId: "googleAdsId",
  tiktokPixelId: "tiktokPixelId",
  pinterestTagId: "pinterestTagId",
  linkedinPartnerId: "linkedinPartnerId",
  linkedinPurchaseConversionId: "linkedinPartnerId",
  linkedinSignUpConversionId: "linkedinPartnerId",
  linkedinLeadConversionId: "linkedinPartnerId",
  linkedinPurchaseCapiConversionId: "linkedinPartnerId",
  linkedinSignUpCapiConversionId: "linkedinPartnerId",
  linkedinLeadCapiConversionId: "linkedinPartnerId",
};

/**
 * The ad tag IDs for a tenant: the admin-saved row first, re-validated
 * against `AD_TAG_FIELD_RULES` regardless of where each came from, and all
 * nulled out under `nonProduction`. A row is never trusted just because it
 * is in the database. `sendHashedEmail` has NO env fallback ever (it's a
 * privacy-policy decision, never a deployment default): with no saved row
 * it is false.
 *
 * ENV FALLBACK (`envFallback`, see its own doc comment) applies ONLY to the
 * platform's own site tenant, by default, or when a caller explicitly opts
 * in — never to an arbitrary tenant id (0.9.3; before this, ANY tenant with
 * no row at all inherited the SITE's env-configured pixel IDs, which for a
 * `businessModel: "companies"` app meant a customer company with nothing
 * saved yet silently ran this deployment's own ad pixels).
 */
export async function getAdTagIds(db: AnalyticsDb, tenantId: string, options: GetAdTagIdsOptions = {}): Promise<AdTagIdsAndSettings> {
  const tables = options.tables ?? analyticsTables;
  const envFallback = options.envFallback ?? tenantId === ANALYTICS_PLATFORM_SITE;
  const envIds = envFallback ? envAdTagIds(options.env) : NO_AD_TAG_IDS;
  const nonProduction = options.nonProduction ?? false;
  const [row] = await db.select().from(tables.adTags).where(eq(tables.adTags.tenantId, tenantId)).limit(1);
  const merged = Object.fromEntries(
    AD_TAG_FIELDS.map((field) => {
      const dbValue = (row?.[field as keyof typeof row] as string | null | undefined) ?? "";
      if (!envFallback) return [field, dbValue];
      const envValue = envIds[field] ?? "";
      // A saved value for a browser-gated field only counts once env also
      // names that platform — see GetAdTagIdsOptions.envFallback.
      // The same goes for an env-only value: a LinkedIn Conversions API id
      // set in env without the Partner ID's env var stays off too.
      const gate = BROWSER_GATE_FOR_FIELD[field];
      const value = dbValue || envValue;
      return [field, gate && !envIds[gate] ? "" : value];
    }),
  ) as Record<AdTagField, string>;
  const ids = toPublicAdIds({ enabled: true, ...merged }, { nonProduction });
  const privacy = toAdPrivacySettings({ enabled: true, sendHashedEmail: row?.sendHashedEmail }, { nonProduction });
  return { ...ids, ...privacy };
}

export interface SaveAdTagIdsResult {
  readonly ok: boolean;
  readonly errors: Partial<Record<AdTagField, string>>;
}

/**
 * Validates every ID field (the admin form's own errors, checked again here
 * — the one check that counts) and upserts the tenant's row, including the
 * `sendHashedEmail` switch (default false — a save that omits it turns it
 * off, matching the form's own checkbox rather than silently keeping
 * whatever the row already had). Writes nothing when any ID field fails.
 */
export async function saveAdTagIds(
  db: AnalyticsDb,
  tenantId: string,
  values: Readonly<Record<AdTagField, string>>,
  options: { tables?: AdTagTables; updatedBy?: string | null; now?: Date; sendHashedEmail?: boolean } = {},
): Promise<SaveAdTagIdsResult> {
  const errors = adTagFieldErrors(values);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const tables = options.tables ?? analyticsTables;
  const now = options.now ?? new Date();
  const blank = (value: string) => value.trim() || null;
  const row = {
    tenantId,
    metaPixelId: blank(values.metaPixelId),
    ga4MeasurementId: blank(values.ga4MeasurementId),
    googleAdsId: blank(values.googleAdsId),
    googleAdsPurchaseLabel: blank(values.googleAdsPurchaseLabel),
    googleAdsSignUpLabel: blank(values.googleAdsSignUpLabel),
    googleAdsLeadLabel: blank(values.googleAdsLeadLabel),
    tiktokPixelId: blank(values.tiktokPixelId),
    pinterestTagId: blank(values.pinterestTagId),
    linkedinPartnerId: blank(values.linkedinPartnerId),
    linkedinPurchaseConversionId: blank(values.linkedinPurchaseConversionId),
    linkedinSignUpConversionId: blank(values.linkedinSignUpConversionId),
    linkedinLeadConversionId: blank(values.linkedinLeadConversionId),
    linkedinPurchaseCapiConversionId: blank(values.linkedinPurchaseCapiConversionId),
    linkedinSignUpCapiConversionId: blank(values.linkedinSignUpCapiConversionId),
    linkedinLeadCapiConversionId: blank(values.linkedinLeadCapiConversionId),
    sendHashedEmail: options.sendHashedEmail === true,
    updatedAt: now,
    updatedBy: options.updatedBy ?? null,
  };
  await db
    .insert(tables.adTags)
    .values(row)
    .onConflictDoUpdate({ target: tables.adTags.tenantId, set: row });
  return { ok: true, errors: {} };
}
