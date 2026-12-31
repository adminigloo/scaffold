import { createHash } from "node:crypto";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import type { AnalyticsDb } from "./context.js";
import { analyticsTables, type AnalyticsTables } from "./schema.js";
import { AD_CHOICE_COOKIE, adEventId, adRuleFor, type AdConversionKind } from "./ad-shared.js";
import { AD_TAG_FIELDS, adTagFieldErrors, toAdPrivacySettings, toPublicAdIds, type AdPrivacySettings, type AdTagField, type PublicAdTagIds } from "./ad-tags.js";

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
 * staff, a sample or a test order), "too-old" (`CONVERSION_MAX_AGE_MS`,
 * matching Meta's own 7-day acceptance window).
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

export type ServerConversionPlatform = "meta" | "tiktok" | "ga4";
export const SERVER_CONVERSION_PLATFORMS: readonly ServerConversionPlatform[] = ["meta", "tiktok", "ga4"];

export type SkipReason = "no-consent" | "no-public-id" | "no-secret" | "internal-or-test" | "too-old";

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
/** Meta accepts `event_time` up to 7 days old; past that it is rejected, so it is never even attempted. */
export const CONVERSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** The error a row holds while its send is under way, same trick as TrailDek's SENDING_NOTE. */
export const SENDING_NOTE = "Sending (not finished yet)";

export const META_API_VERSION = "v21.0";
export const TIKTOK_EVENTS_URL = "https://business-api.tiktok.com/open_api/v1.3/event/track/";
export const GA4_COLLECT_URL = "https://www.google-analytics.com/mp/collect";

export function metaEventsUrl(pixelId: string): string {
  return `https://graph.facebook.com/${META_API_VERSION}/${encodeURIComponent(pixelId)}/events`;
}

/** Each platform's standard event name, by conversion kind — mirrors `./ads`' own (unexported) maps and TikTok/GA4's documented names. */
const META_EVENT_NAMES: Readonly<Record<AdConversionKind, string>> = { purchase: "Purchase", sign_up: "CompleteRegistration", lead: "Lead" };
const TIKTOK_EVENT_NAMES: Readonly<Record<AdConversionKind, string>> = { purchase: "CompletePayment", sign_up: "CompleteRegistration", lead: "SubmitForm" };
const GA4_EVENT_NAMES: Readonly<Record<AdConversionKind, string>> = { purchase: "purchase", sign_up: "sign_up", lead: "generate_lead" };

const EVENT_NAMES: Readonly<Record<ServerConversionPlatform, Readonly<Record<AdConversionKind, string>>>> = {
  meta: META_EVENT_NAMES,
  tiktok: TIKTOK_EVENT_NAMES,
  ga4: GA4_EVENT_NAMES,
};

// Re-exported so a caller never needs to reach into two subpaths for one id.
export { AD_CHOICE_COOKIE, adEventId, adRuleFor };
export type { AdConversionKind };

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
  };
}

function secretFor(platform: ServerConversionPlatform, config: ServerConversionConfig): string | null {
  if (platform === "meta") return config.metaAccessToken;
  if (platform === "tiktok") return config.tiktokAccessToken;
  return config.ga4ApiSecret;
}

function testEventCodeFor(platform: ServerConversionPlatform, config: ServerConversionConfig): string | null {
  if (platform === "meta") return config.metaTestEventCode;
  if (platform === "tiktok") return config.tiktokTestEventCode;
  return null; // GA4's Measurement Protocol has no test-event-code concept (it has a separate debug endpoint, never used here).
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

const NOTHING_READ: Omit<AdRequestFacts, "consent" | "country"> = { gaClientId: null, gaSessionId: null, fbp: null, fbc: null, ttp: null, ttclid: null, userAgent: null, ip: null };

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
 * outright; otherwise `adRuleFor`'s country-based default decides allowed vs.
 * PENDING (not refused — a visitor who simply hasn't been asked yet, where
 * the rule is opt-in, might still say yes, so a caller may choose to try
 * again later rather than treat "pending" exactly like "refused"). No id is
 * read at all unless the visitor is "allowed": `platformSkipReason` reads a
 * non-"allowed" consent before a single cookie's value is ever touched.
 */
export function adRequestFacts(headers: HeaderSource, options: AdRequestFactsOptions = {}): AdRequestFacts {
  const cookies = parseCookieHeader(headers.get("cookie"));
  const saved = cookies.get(AD_CHOICE_COOKIE);
  const choice = saved === "granted" || saved === "denied" ? saved : null;
  const privacySignal = headers.get("sec-gpc") === "1" || headers.get("dnt") === "1";
  const country = options.country?.trim().toUpperCase() || headers.get("x-vercel-ip-country")?.trim().toUpperCase() || null;
  const consent: AdConsent = privacySignal || choice === "denied" ? "refused" : choice === "granted" ? "allowed" : adRuleFor({ country, timeZone: null }) === "opt-out" ? "allowed" : "pending";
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

/** The gate that applies before any platform is even considered. */
export function conversionGateReason(input: { internalOrTest?: boolean; occurredAt?: Date; now: Date }): SkipReason | null {
  if (input.internalOrTest) return "internal-or-test";
  const occurredAt = input.occurredAt ?? input.now;
  if (input.now.getTime() - occurredAt.getTime() > CONVERSION_MAX_AGE_MS) return "too-old";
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
 *
 * `em`/`client_ip_address`/`client_user_agent` are OPT-IN, all three tied to
 * ONE switch (`emailMatchAllowed`): this bundle's privacy clause names
 * "hashed email, IP, user agent" as a single disclosure, not three separate
 * ones, so IP/UA follow the email switch rather than sending
 * unconditionally — the conservative reading when the policy text doesn't
 * spell out each one on its own. `fbp`/`fbc` (Meta's own first-party
 * browser/click-id cookies) are NOT gated here: they identify a visit the
 * pixel itself already disclosed, not a new piece of contact information.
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
      client_user_agent: matching ? input.facts.userAgent : null,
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

function describeFetchError(platformName: string, err: unknown): string {
  const fields = (typeof err === "object" && err !== null ? err : {}) as { name?: unknown; message?: unknown };
  if (fields.name === "TimeoutError" || fields.name === "AbortError") return `${platformName} didn't answer within ${FETCH_TIMEOUT_MS / 1000} seconds`;
  return `Couldn't reach ${platformName}: ${typeof fields.message === "string" ? fields.message : String(err)}`.slice(0, 300);
}

async function sendToPlatform(platform: ServerConversionPlatform, input: ServerConversionInput, publicId: string, secret: string, config: ServerConversionConfig, now: Date, fetchFn: typeof fetch): Promise<SendResult> {
  const options: BuildPayloadOptions = { now, testEventCode: testEventCodeFor(platform, config) };
  try {
    if (platform === "meta") {
      const body = buildMetaPayload(input, options);
      const res = await postJson(fetchFn, `${metaEventsUrl(publicId)}?access_token=${encodeURIComponent(secret)}`, body);
      return readMetaResponse(res.status, res.body);
    }
    if (platform === "tiktok") {
      const body = buildTikTokPayload(input, publicId, options);
      const res = await postJson(fetchFn, TIKTOK_EVENTS_URL, body, { "Access-Token": secret });
      return readTikTokResponse(res.status, res.body);
    }
    const body = buildGa4Payload(input, options);
    if (body === null) return { ok: false, error: "GA4: no client id (no _ga cookie, and no ga4ClientIdFallback given)", receipt: null };
    const url = new URL(GA4_COLLECT_URL);
    url.searchParams.set("measurement_id", publicId);
    url.searchParams.set("api_secret", secret);
    const res = await fetchFn(url.toString(), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    return readGa4Response(res.status, await res.text().catch(() => ""));
  } catch (err) {
    return { ok: false, error: describeFetchError(platform === "meta" ? "Meta" : platform === "tiktok" ? "TikTok" : "GA4", err), receipt: null };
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
    const gateReason = conversionGateReason({ internalOrTest: input.internalOrTest, occurredAt: input.occurredAt, now });
    const consentAllowed = input.facts.consent === "allowed";
    return await Promise.all(
      SERVER_CONVERSION_PLATFORMS.map(async (platform): Promise<ServerConversionOutcome> => {
        try {
          const eventName = EVENT_NAMES[platform][input.kind];
          const publicId = input.ids[platform] ?? null;
          const secret = secretFor(platform, config);
          const reason = gateReason ?? platformSkipReason({ consentAllowed, publicId, secret });
          if (reason) {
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

const TOKEN_ENV_VAR: Readonly<Record<ServerConversionPlatform, string>> = { meta: "META_CAPI_ACCESS_TOKEN", tiktok: "TIKTOK_EVENTS_ACCESS_TOKEN", ga4: "GA4_API_SECRET" };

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
      publicIdSet: Boolean(ids[platform]),
      testCodeSet: testEventCodeFor(platform, config) !== null,
    })),
    recent: recent as ServerConversionStatusRow[],
  };
}

// ---------------------------------------------------------------------------
// Admin-editable ad tag IDs (w5) — env fallback, re-validated, never trusted blind
// ---------------------------------------------------------------------------

type AdTagTables = Pick<AnalyticsTables, "adTags">;

/** The env vars `getAdTagIds` falls back to when a field has no row, or the row's value for it is null — the same `NEXT_PUBLIC_*` names `./ads`' `AdTagProps` takes, so an app that never writes a row behaves exactly as it did on env alone. */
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
  };
}

export interface GetAdTagIdsOptions {
  readonly tables?: AdTagTables;
  readonly env?: Record<string, string | undefined>;
  /** Local dev and previews must never send test traffic to the ad accounts: true forces every ID to null (and `sendHashedEmail` to false), exactly like `./ad-tags`' `toPublicAdIds`/`toAdPrivacySettings`. Pass `isLocalRun()` from `@adminigloo/env`, or your own check. Default false. */
  readonly nonProduction?: boolean;
}

/** `getAdTagIds`' result: the public ID set, plus the one tenant-level privacy setting that lives on the same row — whether `sendServerConversion` may send a hashed email (and, tied to the same switch, IP/user agent) for match quality. OFF unless the tenant's own admin form turned it on. */
export type AdTagIdsAndSettings = PublicAdTagIds & AdPrivacySettings;

/**
 * The ad tag IDs for a tenant: the admin-saved row first, falling back to the
 * environment field by field (so a `businessModel: "companies"` app can set
 * IDs per company while a single-tenant app that never writes a row keeps
 * working on env alone) — then RE-VALIDATED against `AD_TAG_FIELD_RULES`
 * regardless of where each came from, and all nulled out under
 * `nonProduction`. A row is never trusted just because it is in the
 * database. `sendHashedEmail` has NO env fallback (it's a privacy-policy
 * decision, never a deployment default): with no saved row it is false.
 */
export async function getAdTagIds(db: AnalyticsDb, tenantId: string, options: GetAdTagIdsOptions = {}): Promise<AdTagIdsAndSettings> {
  const tables = options.tables ?? analyticsTables;
  const envIds = envAdTagIds(options.env);
  const nonProduction = options.nonProduction ?? false;
  const [row] = await db.select().from(tables.adTags).where(eq(tables.adTags.tenantId, tenantId)).limit(1);
  const merged = Object.fromEntries(AD_TAG_FIELDS.map((field) => [field, (row?.[field as keyof typeof row] as string | null | undefined) ?? envIds[field] ?? ""])) as Record<AdTagField, string>;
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
