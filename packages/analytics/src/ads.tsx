import { useEffect, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { AD_AUTO_ALLOW_COOKIE, AD_CHOICE_COOKIE, adEventId, adRuleFor as adRuleForFacts, US_TIME_ZONES, type AdConversionKind, type AdRule } from "./ad-shared.js";

/**
 * Ad tags — the `./ads` entry (0.7; LinkedIn added 0.10). The Meta, Google,
 * TikTok, Pinterest and LinkedIn tags an app needs before its first ad, so a
 * platform can tell which ads led to a visit or a sale, with the visitor's
 * choice built in.
 *
 *   <AdTags meta={process.env.NEXT_PUBLIC_META_PIXEL_ID} google={process.env.NEXT_PUBLIC_GOOGLE_TAG_ID} linkedin={process.env.NEXT_PUBLIC_LINKEDIN_PARTNER_ID} />  // public layout
 *   <PrivacyChoicesLink countsVisits />                                                                      // footer (countsVisits: only with ./client's visit count)
 *   <AdConversion kind="purchase" value={order.total} currency="USD" eventId={order.number} />              // confirmation page
 *
 * Nothing loads until an ID is set, so the tags can ship long before the
 * owner opens an ad account. Then:
 *
 * - US visitors (by the `country` the server passes, else the browser's time
 *   zone): on unless they click "Turn ad tags off" under "Your privacy
 *   choices", which every page's footer carries.
 * - Everyone else: off until they allow them, from a small bar that only
 *   shows where it applies and only once an ID is set.
 * - Never with Global Privacy Control or Do Not Track, never under automation
 *   (a test run is not a visitor), never when `disabled`.
 *
 * The cookieless visit count (`./client`) is separate and needs no choice:
 * turning ad tags off never stops a visit being counted. The bar and the
 * dialog mention that count only with `countsVisits`, since a site may run
 * the ad tags without it.
 *
 * A conversion goes to each platform once, with its event ID (the order
 * number): the platforms drop a repeat with the same ID, and this browser
 * remembers what it sent, so refreshing a confirmation page sends nothing.
 */

export type AdPlatform = "meta" | "google" | "tiktok" | "pinterest" | "linkedin";
export type AdChoice = "granted" | "denied";
// `AdRule`, `AdConversionKind`, `AD_CHOICE_COOKIE`, `US_TIME_ZONES` and
// `adEventId` (0.9) now live in ./ad-shared.js — the one dependency-free
// module `./server-conversions` also imports from, so the two subpaths agree
// on the cookie name, the opt-in/opt-out rule and the conversion event id
// without either pulling the other's dependencies (React here; node:crypto
// and drizzle-orm there) into its bundle. Re-exported under their original
// names so nothing importing `./ads` sees a difference.
export { AD_AUTO_ALLOW_COOKIE, AD_CHOICE_COOKIE, adEventId, US_TIME_ZONES } from "./ad-shared.js";
export type { AdConversionKind, AdRule } from "./ad-shared.js";

// 0.9 (w5): the ad-tag ID format rules and the admin-DB → public-ID
// resolver, same deal — defined once in ./ad-tags.js (zero dependencies) and
// re-exported here so an app's own settings form imports them from `./ads`,
// exactly as the task names it. `./server-conversions`' `getAdTagIds` imports
// the same module.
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
export type { AdPrivacySettings } from "./ad-tags.js";
export type { AdTagField, PublicAdTagIds } from "./ad-tags.js";

/** The variables an app reads its IDs from, by convention (the SEO doctor looks for them). */
export const AD_TAG_ENV: Readonly<Record<AdPlatform, string>> = {
  meta: "NEXT_PUBLIC_META_PIXEL_ID",
  google: "NEXT_PUBLIC_GOOGLE_TAG_ID",
  tiktok: "NEXT_PUBLIC_TIKTOK_PIXEL_ID",
  pinterest: "NEXT_PUBLIC_PINTEREST_TAG_ID",
  linkedin: "NEXT_PUBLIC_LINKEDIN_PARTNER_ID",
};
export const AD_PLATFORM_LABELS: Readonly<Record<AdPlatform, string>> = {
  meta: "Meta (Facebook and Instagram)",
  google: "Google",
  tiktok: "TikTok",
  pinterest: "Pinterest",
  linkedin: "LinkedIn",
};

const PLATFORMS: readonly AdPlatform[] = ["meta", "google", "tiktok", "pinterest", "linkedin"];
const CONVERSION_KINDS: readonly AdConversionKind[] = ["purchase", "sign_up", "lead"];
/** 400 days: the longest a browser keeps a cookie (Chrome caps every cookie there), so "no thanks" doesn't quietly expire early. */
export const CHOICE_MAX_AGE_S = 400 * 24 * 60 * 60;
const SENT_KEY = "adminigloo:ads-sent";
const MAX_SENT = 200;

/** Each platform's standard event for a conversion. */
const META_EVENTS: Record<AdConversionKind, string> = { purchase: "Purchase", sign_up: "CompleteRegistration", lead: "Lead" };
const GOOGLE_EVENTS: Record<AdConversionKind, string> = { purchase: "purchase", sign_up: "sign_up", lead: "generate_lead" };
const TIKTOK_EVENTS: Record<AdConversionKind, string> = { purchase: "CompletePayment", sign_up: "CompleteRegistration", lead: "SubmitForm" };
const PINTEREST_EVENTS: Record<AdConversionKind, string> = { purchase: "checkout", sign_up: "signup", lead: "lead" };

/** What an ID may look like; anything else is ignored, never put in a script address. */
const ID_SHAPES: Record<AdPlatform, RegExp> = {
  meta: /^\d{6,20}$/,
  google: /^(?:G|AW|GT|DC)-[A-Z0-9]{4,20}$/i,
  tiktok: /^[A-Z0-9]{8,32}$/i,
  pinterest: /^\d{6,20}$/,
  // LinkedIn's Partner ID is plain digits (Campaign Manager shows it under the
  // Insight Tag) — same looseness as meta/pinterest above; length not
  // documented, not verified against a live account.
  linkedin: /^\d{4,15}$/,
};

// ---------------------------------------------------------------------------
// The visitor's answer, and where they are
// ---------------------------------------------------------------------------

function browserTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    return null;
  }
}

/** Global Privacy Control or Do Not Track. */
export function sendsAdPrivacySignal(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  const win = typeof window === "undefined" ? undefined : (window as Window & { doNotTrack?: string });
  return nav.globalPrivacyControl === true || nav.doNotTrack === "1" || win?.doNotTrack === "1";
}

function automated(): boolean {
  return typeof navigator !== "undefined" && navigator.webdriver === true;
}

/**
 * The rule for a visitor: a two-letter `country` when the server knows it
 * (Vercel's `x-vercel-ip-country`), else the time zone (the browser's, unless
 * given). Only the US is opt-out. A thin wrapper over `./ad-shared`'s pure
 * `adRuleFor` that adds the one thing only a browser can read — its own time
 * zone, when the caller passes none at all — so `./server-conversions`'
 * `adRequestFacts` (which has no time zone of its own to fall back to) can
 * call the SAME underlying rule with an explicit `timeZone: null` and never
 * pick up this browser's zone by accident.
 */
export function adRuleFor(where: { country?: string | null; timeZone?: string | null } = {}): AdRule {
  const timeZone = where.timeZone === undefined ? browserTimeZone() : where.timeZone;
  return adRuleForFacts({ country: where.country, timeZone });
}

/** The visitor's saved answer, or null when they haven't given one. */
export function readAdChoice(): AdChoice | null {
  if (typeof document === "undefined") return null;
  const match = /(?:^|;\s*)kit_ads=(granted|denied)(?:;|$)/.exec(document.cookie);
  return match ? (match[1] as AdChoice) : null;
}

/**
 * Whether ad tags may run for this visitor now: never with a privacy signal
 * or under automation; their answer when they gave one; otherwise the rule
 * where they are.
 */
export function adsAllowed(where: { country?: string | null } = {}): boolean {
  if (typeof window === "undefined" || automated() || sendsAdPrivacySignal()) return false;
  const choice = readAdChoice();
  if (choice) return choice === "granted";
  return adRuleFor({ country: where.country ?? config?.country ?? null }) === "opt-out";
}

/**
 * Written ONLY by the effect below, the moment the tags actually load with no
 * EXPLICIT "granted"/"denied" cookie yet (the opt-out default for a US
 * visitor, by THIS BROWSER's own time zone). See `AD_AUTO_ALLOW_COOKIE`'s own
 * doc comment (./ad-shared.js) for why the server's `adRequestFacts` reads it.
 */
function markAutoAllow(): void {
  if (typeof document === "undefined") return;
  const secure = typeof location !== "undefined" && location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${AD_AUTO_ALLOW_COOKIE}=1; Max-Age=${CHOICE_MAX_AGE_S}; Path=/; SameSite=Lax${secure}`;
}

/**
 * Save the visitor's answer. "denied" after tags have loaded tells each
 * platform, clears their first-party cookies and reloads the page, so nothing
 * from them keeps running.
 */
export function setAdChoice(choice: AdChoice): void {
  if (typeof document === "undefined" || (choice !== "granted" && choice !== "denied")) return;
  const secure = typeof location !== "undefined" && location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${AD_CHOICE_COOKIE}=${choice}; Max-Age=${CHOICE_MAX_AGE_S}; Path=/; SameSite=Lax${secure}`;
  if (choice === "denied") {
    const wasRunning = loaded.size > 0;
    pending = [];
    revokePlatforms();
    clearAdCookies();
    // An explicit "No thanks" always wins; drop any earlier automatic allow
    // rather than leave a stale record of it behind.
    document.cookie = `${AD_AUTO_ALLOW_COOKIE}=; Max-Age=0; Path=/`;
    notify();
    if (wasRunning) {
      try {
        window.location.reload();
      } catch {
        /* the platforms were told; the next page load starts clean */
      }
    }
    return;
  }
  notify();
}

// ---------------------------------------------------------------------------
// Module state: one document has one set of tags, whatever remounts
// ---------------------------------------------------------------------------

interface AdConfig {
  ids: Record<AdPlatform, string[]>;
  googleConversions: Partial<Record<AdConversionKind, string>>;
  /** Per-kind LinkedIn conversion rule ids (from `toLinkedInConversions`) — see `send()`'s LinkedIn branch for why this is per-kind rather than one shared id like `googleConversions`' Google Ads half. */
  linkedinConversions: Partial<Record<AdConversionKind, string>>;
  country: string | null;
  disabled: boolean;
}

let config: AdConfig | null = null;
let configKey = "";
const loaded = new Set<AdPlatform>();
let pending: Array<{ kind: AdConversionKind; input: AdConversionInput & { eventId: string } }> = [];
const sentThisPage = new Set<string>();
const warned = new Set<string>();

let version = 0;
const listeners = new Set<() => void>();
function notify(): void {
  version += 1;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function useAdVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
}
function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

function configuredPlatforms(current: AdConfig | null): AdPlatform[] {
  return current ? PLATFORMS.filter((platform) => current.ids[platform].length > 0) : [];
}

function idsOf(value: string | readonly string[] | null | undefined, platform: AdPlatform): string[] {
  const raw: readonly string[] = typeof value === "string" ? value.split(",") : Array.isArray(value) ? value : [];
  const ids = [...new Set(raw.map((id) => String(id).trim()).filter(Boolean))];
  return ids.filter((id) => {
    if (ID_SHAPES[platform].test(id)) return true;
    if (!warned.has(`${platform}:${id}`)) {
      warned.add(`${platform}:${id}`);
      console.warn(`[@adminigloo/analytics/ads] ignored a ${platform} ID that doesn't look like one: ${JSON.stringify(id.slice(0, 40))}`);
    }
    return false;
  });
}

// ---------------------------------------------------------------------------
// The platforms' own loaders, written out (their snippets, unminified)
// ---------------------------------------------------------------------------

type Callable = ((...args: unknown[]) => void) & Record<string, unknown>;
interface AdWindow {
  fbq?: Callable;
  _fbq?: Callable;
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  ttq?: unknown[] & Record<string, unknown>;
  TiktokAnalyticsObject?: string;
  pintrk?: Callable;
  lintrk?: Callable;
  _linkedin_data_partner_ids?: string[];
}

function adWindow(): AdWindow {
  return window as unknown as AdWindow;
}

function inject(src: string): void {
  const script = document.createElement("script");
  script.async = true;
  script.src = src;
  script.setAttribute("data-adminigloo-ads", "");
  document.head.appendChild(script);
}

function loadMeta(ids: readonly string[]): void {
  const win = adWindow();
  if (!win.fbq) {
    const fbq = function (...args: unknown[]) {
      if (typeof fbq.callMethod === "function") (fbq.callMethod as (...a: unknown[]) => void).apply(fbq, args);
      else (fbq.queue as unknown[]).push(args);
    } as Callable;
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = "2.0";
    fbq.queue = [];
    win.fbq = fbq;
    if (!win._fbq) win._fbq = fbq;
    inject("https://connect.facebook.net/en_US/fbevents.js");
  }
  // Meta's documented switch, before init: the pixel stops sending button
  // clicks and page metadata on its own, so it sends only what this app
  // sends. Automatic advanced matching is a separate switch in Events
  // Manager (Settings), which only the ad account's owner can turn off.
  for (const id of ids) {
    win.fbq("set", "autoConfig", false, id);
    win.fbq("init", id);
  }
  win.fbq("track", "PageView");
}

function loadGoogle(ids: readonly string[]): void {
  const win = adWindow();
  win.dataLayer = win.dataLayer ?? [];
  if (!win.gtag) {
    win.gtag = function gtag() {
      // gtag.js reads Arguments objects from the data layer, not arrays: push `arguments` itself.
      // eslint-disable-next-line prefer-rest-params
      (win.dataLayer as unknown[]).push(arguments);
    };
    inject(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ids[0] ?? "")}`);
    win.gtag("js", new Date());
  }
  win.gtag("consent", "default", { ad_storage: "granted", ad_user_data: "granted", ad_personalization: "granted", analytics_storage: "granted" });
  for (const id of ids) win.gtag("config", id);
}

const TIKTOK_METHODS = ["page", "track", "identify", "instances", "debug", "on", "off", "once", "ready", "alias", "group", "enableCookie", "disableCookie", "holdConsent", "revokeConsent", "grantConsent"];

function loadTikTok(ids: readonly string[]): void {
  const win = adWindow();
  if (!win.ttq) {
    win.TiktokAnalyticsObject = "ttq";
    const ttq = [] as unknown as unknown[] & Record<string, unknown>;
    const defer = (target: unknown[] & Record<string, unknown>, method: string) => {
      target[method] = (...args: unknown[]) => {
        target.push([method, ...args]);
      };
    };
    ttq.methods = TIKTOK_METHODS;
    ttq.setAndDefer = defer;
    for (const method of TIKTOK_METHODS) defer(ttq, method);
    ttq.instance = (id: string) => {
      const instances = (ttq._i ?? {}) as Record<string, unknown[] & Record<string, unknown>>;
      const instance = instances[id] ?? ([] as unknown as unknown[] & Record<string, unknown>);
      for (const method of TIKTOK_METHODS) defer(instance, method);
      return instance;
    };
    ttq.load = (id: string, options?: Record<string, unknown>) => {
      const src = "https://analytics.tiktok.com/i18n/pixel/events.js";
      const instances = (ttq._i = (ttq._i ?? {}) as Record<string, unknown>) as Record<string, unknown>;
      const instance = [] as unknown as unknown[] & Record<string, unknown>;
      instance._u = src;
      instances[id] = instance;
      const times = (ttq._t = (ttq._t ?? {}) as Record<string, number>) as Record<string, number>;
      times[id] = Date.now();
      const settings = (ttq._o = (ttq._o ?? {}) as Record<string, unknown>) as Record<string, unknown>;
      settings[id] = options ?? {};
      inject(`${src}?sdkid=${encodeURIComponent(id)}&lib=ttq`);
    };
    win.ttq = ttq;
  }
  const ttq = win.ttq as Record<string, (...args: unknown[]) => void>;
  for (const id of ids) ttq.load!(id);
  ttq.page!();
}

function loadPinterest(ids: readonly string[]): void {
  const win = adWindow();
  if (!win.pintrk) {
    const pintrk = function (...args: unknown[]) {
      (pintrk.queue as unknown[]).push(args);
    } as Callable;
    pintrk.queue = [];
    pintrk.version = "3.0";
    win.pintrk = pintrk;
    inject("https://s.pinimg.com/ct/core.js");
  }
  for (const id of ids) win.pintrk("load", id);
  win.pintrk("page");
}

/**
 * The LinkedIn Insight Tag (0.10, w+linkedin). Base code confirmed verbatim
 * against LinkedIn's own docs (the "Manual Installation Method" sample, which
 * also doubles as its Insight-Tag deduplication guide):
 * https://learn.microsoft.com/en-us/linkedin/marketing/conversions/deduplication
 * `window._linkedin_data_partner_ids` takes every partner id that's been
 * pushed onto it (plural accounts on one page are supported); the `lintrk`
 * stub and the `insight.min.js` load only need to happen once.
 */
function loadLinkedIn(ids: readonly string[]): void {
  const win = adWindow();
  win._linkedin_data_partner_ids = win._linkedin_data_partner_ids ?? [];
  for (const id of ids) if (!win._linkedin_data_partner_ids.includes(id)) win._linkedin_data_partner_ids.push(id);
  if (!win.lintrk) {
    const lintrk = function (...args: unknown[]) {
      (lintrk.q as unknown[]).push(args);
    } as Callable;
    lintrk.q = [];
    win.lintrk = lintrk;
    inject("https://snap.licdn.com/li.lms-analytics/insight.min.js");
  }
}

const LOADERS: Record<AdPlatform, (ids: readonly string[]) => void> = { meta: loadMeta, google: loadGoogle, tiktok: loadTikTok, pinterest: loadPinterest, linkedin: loadLinkedIn };

function revokePlatforms(): void {
  const win = adWindow();
  const quietly = (call: () => void) => {
    try {
      call();
    } catch {
      /* a platform that can't hear it is gone with the reload */
    }
  };
  if (win.fbq) quietly(() => win.fbq!("consent", "revoke"));
  if (win.gtag) quietly(() => win.gtag!("consent", "update", { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", analytics_storage: "denied" }));
  const revoke = win.ttq?.revokeConsent;
  if (typeof revoke === "function") quietly(() => (revoke as () => void)());
  if (win.pintrk) quietly(() => win.pintrk!("setconsent", false));
  // LinkedIn's Insight Tag has no documented revoke/opt-out call (not verified
  // — nothing like fbq's "consent, revoke" or ttq's revokeConsent turned up in
  // its docs): clearAdCookies() below plus the page reload that follows a
  // "denied" choice is what actually stops it, same as every platform here
  // once reloaded with no id configured for it.
}

/** The platforms' first-party cookies, on this host and each parent domain. */
const AD_COOKIES =
  /^(?:_fbp|_fbc|_gcl_[a-z]+|_ga|_ga_[A-Z0-9]+|_gid|_ttp|_tt_enable_cookie|_pin_unauth|_pinterest_ct_ua|_epik|_derived_epik|li_fat_id|li_gc|li_sugr|lidc|bcookie|bscookie|UserMatchHistory|AnalyticsSyncHistory)$/;

function clearAdCookies(): void {
  const names = document.cookie
    .split(";")
    .map((part) => part.split("=")[0]?.trim() ?? "")
    .filter((name) => AD_COOKIES.test(name));
  if (names.length === 0) return;
  const parts = location.hostname.split(".");
  const domains = [""];
  for (let i = 0; i < parts.length - 1; i += 1) domains.push(`; Domain=.${parts.slice(i).join(".")}`);
  for (const name of names) for (const domain of domains) document.cookie = `${name}=; Max-Age=0; Path=/${domain}`;
}

// ---------------------------------------------------------------------------
// Conversions
// ---------------------------------------------------------------------------

export interface AdConversionInput {
  /** The sale's value; leave out for a sign-up or lead with none. */
  value?: number | null;
  /** ISO 4217; default "USD" when there is a value. */
  currency?: string | null;
  /** The order number (or the sign-up's id): each platform counts an event ID once. Required. */
  eventId: string | number;
}

function sentList(): string[] {
  try {
    const raw = window.localStorage.getItem(SENT_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function wasSent(key: string): boolean {
  return sentThisPage.has(key) || sentList().includes(key);
}

function markSent(key: string): void {
  sentThisPage.add(key);
  try {
    const list = sentList().filter((item) => item !== key);
    list.push(key);
    window.localStorage.setItem(SENT_KEY, JSON.stringify(list.slice(-MAX_SENT)));
  } catch {
    /* storage refused: this page still remembers */
  }
}

function send(kind: AdConversionKind, input: AdConversionInput & { eventId: string }): boolean {
  const current = config;
  if (!current || current.disabled || loaded.size === 0 || !adsAllowed({ country: current.country })) return false;
  const key = `${kind}:${input.eventId}`;
  if (wasSent(key)) return false;
  const value = typeof input.value === "number" && Number.isFinite(input.value) ? input.value : undefined;
  const currency = value === undefined ? undefined : (input.currency?.trim().toUpperCase() || "USD");
  const money: Record<string, unknown> = value === undefined ? {} : { value, currency };
  const win = adWindow();
  if (loaded.has("meta") && win.fbq) win.fbq("track", META_EVENTS[kind], money, { eventID: input.eventId });
  if (loaded.has("google") && win.gtag) {
    win.gtag("event", GOOGLE_EVENTS[kind], { ...money, transaction_id: input.eventId });
    const sendTo = current.googleConversions[kind];
    if (sendTo) win.gtag("event", "conversion", { send_to: sendTo, ...money, transaction_id: input.eventId });
  }
  const track = win.ttq?.track;
  if (loaded.has("tiktok") && typeof track === "function") (track as (...args: unknown[]) => void)(TIKTOK_EVENTS[kind], money, { event_id: input.eventId });
  if (loaded.has("pinterest") && win.pintrk) win.pintrk("track", PINTEREST_EVENTS[kind], { ...money, order_id: input.eventId, event_id: input.eventId });
  // LinkedIn: only fires when THIS kind has its own conversion rule id
  // (current.linkedinConversions[kind]) — there's no generic "fire anyway"
  // event the way GA4's standard event fires beside Google Ads' conversion
  // label above. conversion_id/event_id shape confirmed against LinkedIn's
  // own deduplication doc: window.lintrk("track", { conversion_id, event_id }).
  const linkedinConversionId = current.linkedinConversions[kind];
  if (loaded.has("linkedin") && win.lintrk && linkedinConversionId) win.lintrk("track", { conversion_id: Number(linkedinConversionId), event_id: input.eventId });
  markSent(key);
  return true;
}

/**
 * Tell the ad platforms about a sale, sign-up or lead, once per event ID.
 * Call it where the confirmation shows, never for free, sample or test
 * orders. Before the tags start (a page's effect runs before its layout's,
 * and the tags wait for the page to load) it waits for them. False when it
 * sent nothing: no event ID, already sent, or the visitor's choice.
 */
export function trackAdConversion(kind: AdConversionKind, input: AdConversionInput): boolean {
  if (typeof window === "undefined" || !CONVERSION_KINDS.includes(kind)) return false;
  const eventId = String(input?.eventId ?? "").trim().slice(0, 100);
  if (!eventId) {
    console.warn("[@adminigloo/analytics/ads] trackAdConversion needs an eventId (the order number), so a refresh can't count it twice.");
    return false;
  }
  if (wasSent(`${kind}:${eventId}`)) return false;
  if (!config || startingSoon(config)) {
    if (!pending.some((item) => item.kind === kind && item.input.eventId === eventId)) pending.push({ kind, input: { ...input, eventId } });
    return true;
  }
  return send(kind, { ...input, eventId });
}

/**
 * Run once the page has loaded and gone quiet, so the platforms' scripts never
 * compete with the page's own content for the network or the main thread
 * (playbook 10.1). Returns a cancel.
 */
function afterLoad(run: () => void): () => void {
  const win = window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
  let cancelled = false;
  let idle: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const go = () => {
    if (cancelled) return;
    const once = () => {
      if (!cancelled) run();
    };
    if (typeof win.requestIdleCallback === "function") idle = win.requestIdleCallback(once, { timeout: 2000 });
    else timer = setTimeout(once, 1);
  };
  if (document.readyState === "complete") go();
  else win.addEventListener("load", go, { once: true });
  return () => {
    cancelled = true;
    win.removeEventListener("load", go);
    if (idle !== null && typeof win.cancelIdleCallback === "function") win.cancelIdleCallback(idle);
    if (timer !== null) clearTimeout(timer);
  };
}

/** The tags are allowed and set, but not loaded yet: a conversion now waits for them. */
function startingSoon(current: AdConfig): boolean {
  return !current.disabled && configuredPlatforms(current).some((platform) => !loaded.has(platform)) && adsAllowed({ country: current.country });
}

function flushPending(): void {
  const waiting = pending;
  pending = [];
  for (const item of waiting) send(item.kind, item.input);
}

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

const STYLE_ID = "kads-styles";
const CSS_TEXT = `
.kads-bar { position: fixed; left: 16px; right: 16px; bottom: 16px; z-index: 2147483000; max-width: 640px; margin: 0 auto; display: flex; flex-wrap: wrap;
  align-items: center; gap: 10px 16px; padding: 14px 16px; border-radius: 12px; background: Canvas; color: CanvasText;
  border: 1px solid color-mix(in srgb, CanvasText 18%, transparent); box-shadow: 0 8px 30px rgba(0,0,0,.18);
  font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; box-sizing: border-box; }
.kads-bar p { margin: 0; flex: 1 1 260px; }
.kads-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.kads-btn { font: inherit; font-weight: 600; min-height: 44px; min-width: 44px; padding: 8px 14px; box-sizing: border-box; border-radius: 8px; border: 1px solid currentColor;
  background: transparent; color: inherit; cursor: pointer; }
.kads-actions a { display: inline-flex; align-items: center; min-height: 44px; }
.kads-btn-primary { background: CanvasText; color: Canvas; border-color: CanvasText; }
.kads-link { font: inherit; color: inherit; background: none; border: 0; padding: 0; text-decoration: underline; cursor: pointer; }
.kads-btn:focus-visible, .kads-link:focus-visible, .kads-dialog a:focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
.kads-dialog { max-width: min(30rem, calc(100vw - 32px)); padding: 20px; border-radius: 12px; border: 1px solid color-mix(in srgb, CanvasText 18%, transparent);
  background: Canvas; color: CanvasText; font: 14px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; box-sizing: border-box; }
.kads-dialog::backdrop { background: rgba(0,0,0,.45); }
.kads-dialog h2 { font-size: 17px; line-height: 1.3; margin: 0 0 10px; }
.kads-dialog p { margin: 0 0 10px; }
.kads-dialog a { color: inherit; }
.kads-state { font-weight: 600; }
`;

function useAdStyles(): void {
  useEffect(() => {
    if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS_TEXT;
    document.head.appendChild(style);
  }, []);
}

/** "A, B and C". */
function joined(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export interface AdTagsProps {
  /** Meta pixel ID (digits). */
  meta?: string | null;
  /** Google tag IDs: a GA4 "G-…" and/or a Google Ads "AW-…", one or several (comma-separated or an array). */
  google?: string | readonly string[] | null;
  /** TikTok pixel ID. */
  tiktok?: string | null;
  /** Pinterest tag ID (digits). */
  pinterest?: string | null;
  /** LinkedIn Partner ID (digits), from Campaign Manager's Insight Tag page. */
  linkedin?: string | null;
  /** Google Ads conversion actions by kind, "AW-123456789/AbCdEf". GA4 gets its standard events either way. */
  googleConversions?: Partial<Record<AdConversionKind, string>>;
  /** LinkedIn conversion rule ids by kind (`toLinkedInConversions`'s result — the Insight Tag's own rules, NOT `toLinkedInCapiConversions`'s server-side ones) — a kind with none configured simply never fires on LinkedIn; there's no GA4-style standard event to fall back to. */
  linkedinConversions?: Partial<Record<AdConversionKind, string>>;
  /** The visitor's country (ISO 3166-1 alpha-2) when the server knows it. Otherwise the browser's time zone decides. */
  country?: string | null;
  /** Load nothing: signed-in staff, a preview deployment. */
  disabled?: boolean;
  /** The bar that asks where the rule is opt-in. Default true. */
  banner?: boolean;
  /** The privacy page, linked from the bar. */
  privacyHref?: string;
  /**
   * True only when this site also runs the cookieless visit count (`./client`
   * and its beacon): the bar then adds that visits are counted without cookies
   * either way. Default false, so a site that counts no visits never says it
   * does. Pass the same value to `<PrivacyChoicesLink>`.
   */
  countsVisits?: boolean;
}

/**
 * The ad tags, once per document, in the public layout (never on admin or
 * account pages). They load after the page has loaded and gone quiet, never
 * ahead of its own content. Renders only the opt-in bar, where it applies.
 */
export function AdTags(props: AdTagsProps): ReactElement | null {
  useAdVersion();
  const choice = readAdChoice();
  const next: AdConfig = {
    ids: {
      meta: idsOf(props.meta, "meta"),
      google: idsOf(props.google, "google"),
      tiktok: idsOf(props.tiktok, "tiktok"),
      pinterest: idsOf(props.pinterest, "pinterest"),
      linkedin: idsOf(props.linkedin, "linkedin"),
    },
    googleConversions: { ...(props.googleConversions ?? {}) },
    linkedinConversions: { ...(props.linkedinConversions ?? {}) },
    country: props.country?.trim() || null,
    disabled: props.disabled === true,
  };
  const key = JSON.stringify(next);
  useEffect(() => {
    const current = JSON.parse(key) as AdConfig;
    const changed = key !== configKey;
    config = current;
    configKey = key;
    if (changed) notify();
    if (!startingSoon(current)) {
      flushPending();
      return;
    }
    return afterLoad(() => {
      // adsAllowed() is re-checked HERE, not just above: the visitor may have
      // answered "No thanks", or their browser may have started sending
      // Global Privacy Control, while this was waiting for the page to go
      // quiet — so nothing loads for an opt-out that arrived in between.
      if (config !== current || !adsAllowed({ country: current.country })) return;
      // RECORD AN AUTOMATIC ALLOW (0.9.3): only when the visitor hasn't given
      // an explicit answer — this IS that default running. The server's own
      // "no explicit choice" case then matches what this browser actually
      // decided, rather than the server's own (possibly different)
      // country-based guess. See AD_AUTO_ALLOW_COOKIE's doc comment.
      if (readAdChoice() === null) markAutoAllow();
      for (const platform of PLATFORMS) {
        const ids = current.ids[platform];
        if (ids.length === 0 || loaded.has(platform)) continue;
        LOADERS[platform](ids);
        loaded.add(platform);
      }
      flushPending();
    });
  }, [key, choice]);
  return props.banner === false ? null : <AdChoiceBanner privacyHref={props.privacyHref} countsVisits={props.countsVisits === true} />;
}

/**
 * The bar that asks before any ad tag loads, only where the rule is opt-in,
 * only once an ID is set, and only until the visitor answers. `<AdTags>`
 * renders it unless `banner={false}`. `countsVisits`: see `AdTagsProps`.
 */
export function AdChoiceBanner({
  privacyHref,
  className,
  countsVisits = false,
}: {
  privacyHref?: string;
  className?: string;
  countsVisits?: boolean;
}): ReactElement | null {
  useAdVersion();
  useAdStyles();
  const mounted = useMounted();
  if (!mounted) return null;
  const current = config;
  const platforms = configuredPlatforms(current);
  if (!current || current.disabled || platforms.length === 0) return null;
  if (readAdChoice() !== null || automated() || sendsAdPrivacySignal()) return null;
  if (adRuleFor({ country: current.country }) !== "opt-in") return null;
  return (
    <div className={`kads-bar${className ? ` ${className}` : ""}`} role="region" aria-label="Ad tags">
      <p>
        With your OK, {joined(platforms.map((platform) => AD_PLATFORM_LABELS[platform]))} learn which ads led you here or to a purchase, and may show you ads
        elsewhere.{countsVisits ? " Visits are counted without cookies either way." : null}{" "}
        {privacyHref ? (
          <a href={privacyHref} style={{ color: "inherit" }}>
            Privacy
          </a>
        ) : null}
      </p>
      <div className="kads-actions">
        <button type="button" className="kads-btn" onClick={() => setAdChoice("denied")}>
          No thanks
        </button>
        <button type="button" className="kads-btn kads-btn-primary" onClick={() => setAdChoice("granted")}>
          Allow
        </button>
      </div>
    </div>
  );
}

function AdChoiceDialog({ onClose, privacyHref, countsVisits }: { onClose: () => void; privacyHref?: string; countsVisits: boolean }): ReactElement {
  useAdVersion();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    try {
      dialog.showModal();
    } catch {
      dialog.setAttribute("open", "");
    }
  }, []);
  const signal = sendsAdPrivacySignal();
  const on = adsAllowed();
  const platforms = configuredPlatforms(config);
  const choose = (choice: AdChoice) => {
    setAdChoice(choice);
    onClose();
  };
  return (
    <dialog ref={ref} className="kads-dialog" aria-labelledby="kads-title" onClose={onClose}>
      <h2 id="kads-title">Your privacy choices</h2>
      {countsVisits ? <p>This site counts visits without cookies, and that count never identifies you.</p> : null}
      <p>
        {platforms.length > 0
          ? `${countsVisits ? "Ad tags are different. With them on" : "With ad tags on"}, ${joined(platforms.map((platform) => AD_PLATFORM_LABELS[platform]))} learn which ads led to a visit or a purchase, and may use that to show you ads elsewhere.`
          : "This site has no ad tags right now."}
      </p>
      {/* With no ad tags, "Ad tags are on for you" read as a contradiction of
          the line above (a site owner asked what was on), so the state is
          worded for when the site adds them; the choice is kept either way. */}
      <p className="kads-state" role="status">
        {signal
          ? "Your browser sends Global Privacy Control, so ad tags stay off."
          : platforms.length > 0
            ? on ? "Ad tags are on for you." : "Ad tags are off for you."
            : on ? "If it adds them, they'll be on for you unless you turn them off here." : "If it adds them, they'll stay off for you."}
      </p>
      <div className="kads-actions">
        {signal ? null : on ? (
          <button type="button" className="kads-btn kads-btn-primary" onClick={() => choose("denied")}>
            {platforms.length > 0 ? "Turn ad tags off" : "Keep ad tags off"}
          </button>
        ) : (
          <button type="button" className="kads-btn kads-btn-primary" onClick={() => choose("granted")}>
            Allow ad tags
          </button>
        )}
        <button type="button" className="kads-btn" onClick={onClose}>
          Close
        </button>
        {privacyHref ? <a href={privacyHref}>Privacy policy</a> : null}
      </div>
    </dialog>
  );
}

/**
 * "Your privacy choices", for the footer of every public page: opens a small
 * dialog where the visitor turns ad tags on or off. Plain text styled as a
 * link; `className` adds the footer's own. `countsVisits` (default false):
 * true only when this site runs the cookieless visit count, and the dialog
 * then says so; give it the same value as `<AdTags countsVisits>`.
 */
export function PrivacyChoicesLink({
  className,
  children = "Your privacy choices",
  privacyHref,
  countsVisits = false,
}: {
  className?: string;
  children?: ReactNode;
  privacyHref?: string;
  countsVisits?: boolean;
}): ReactElement {
  useAdStyles();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={`kads-link${className ? ` ${className}` : ""}`} onClick={() => setOpen(true)}>
        {children}
      </button>
      {open ? <AdChoiceDialog privacyHref={privacyHref} countsVisits={countsVisits} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export interface AdConversionProps extends AdConversionInput {
  kind: AdConversionKind;
}

/** `trackAdConversion` as a component, for a confirmation page. Renders nothing. */
export function AdConversion({ kind, value, currency, eventId }: AdConversionProps): null {
  useEffect(() => {
    trackAdConversion(kind, { value, currency, eventId });
  }, [kind, value, currency, eventId]);
  return null;
}
