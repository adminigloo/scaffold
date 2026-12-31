/**
 * Pure, dependency-free pieces shared by `./ads` (a React client module,
 * banner-built with `"use client"`) and `./server-conversions` (0.9, a
 * server module that must never pull React into a cron job's or a webhook
 * handler's bundle): kept in their own file with ZERO imports, so neither
 * side drags the other's dependencies in. This file is the one source of
 * truth for the three things both sides must agree on byte-for-byte —
 * `AD_CHOICE_COOKIE` (so a server reading the request's cookie header finds
 * the exact name the browser wrote), `adRuleFor` (so the server's consent
 * gate makes the SAME opt-in/opt-out call the browser's banner would have),
 * and `adEventId` (so a conversion sent from the browser tag and the same
 * conversion sent from the server carry the identical event id, which is
 * what lets every platform count it once).
 *
 * `./ads` and `./server-conversions` each re-export these under the same
 * names; a test in each subpath's suite asserts the re-export is the exact
 * same reference, so the two can never quietly drift apart.
 */

export type AdConversionKind = "purchase" | "sign_up" | "lead";

/** Where the visitor is decides the default: on unless refused ("opt-out"), or off until allowed ("opt-in"). */
export type AdRule = "opt-out" | "opt-in";

/** The first-party cookie that holds the visitor's answer, for 400 days (Chrome's cap on any cookie). */
export const AD_CHOICE_COOKIE = "kit_ads";

/**
 * A companion cookie (0.9.3), written ONLY by `./ads`' `<AdTags>`, and ONLY
 * the moment it loads the tags with no EXPLICIT "granted"/"denied" answer
 * yet — the opt-out default for a visitor this browser's own time zone says
 * is in the US. `./server-conversions`' `adRequestFacts` reads it for its
 * own "no explicit choice" case: a server send is allowed there, with no
 * saved cookie, ONLY when this companion cookie says the browser already
 * ran the tags. Before 0.9.3 that case fell back to the SERVER's own
 * country-based guess (`x-vercel-ip-country`) — which can disagree with the
 * time zone for a traveler or a VPN — and could send a conversion for a
 * visitor whose own browser never loaded a single tag. An explicit
 * "granted"/"denied" always wins over this one, on both sides, exactly as
 * before.
 */
export const AD_AUTO_ALLOW_COOKIE = `${AD_CHOICE_COOKIE}_auto`;

/**
 * This site's OWN numbers, in a deployment that also serves companies' (0.3):
 * the tenant the platform's beacon, reports and audience use. "*" can never be
 * a company id (ids are UUIDs), and it is the same word @adminigloo/feedback
 * uses for the site's own board.
 *
 * Defined HERE, not in `./index` (0.9.3), so `./server-conversions` can read
 * it too without pulling `./index`'s whole surface (admin handlers, reports,
 * …) into a cron job's or a webhook handler's bundle — see this file's own
 * doc comment. `./index` re-exports the same constant under the same name.
 */
export const ANALYTICS_PLATFORM_SITE = "*";

/**
 * The IANA time zones of the 50 states, canonical names and their old
 * aliases. A visitor whose browser reports one of these gets the US rule when
 * the server passed no country; every other zone (Europe, Canada, anywhere)
 * gets opt-in, the stricter one.
 */
export const US_TIME_ZONES: ReadonlySet<string> = new Set([
  "America/New_York", "America/Detroit", "America/Kentucky/Louisville", "America/Kentucky/Monticello", "America/Indiana/Indianapolis",
  "America/Indiana/Vincennes", "America/Indiana/Winamac", "America/Indiana/Marengo", "America/Indiana/Petersburg", "America/Indiana/Vevay",
  "America/Chicago", "America/Indiana/Tell_City", "America/Indiana/Knox", "America/Menominee", "America/North_Dakota/Center",
  "America/North_Dakota/New_Salem", "America/North_Dakota/Beulah", "America/Denver", "America/Boise", "America/Phoenix",
  "America/Los_Angeles", "America/Anchorage", "America/Juneau", "America/Sitka", "America/Metlakatla", "America/Yakutat", "America/Nome",
  "America/Adak", "Pacific/Honolulu", "America/Indianapolis", "America/Fort_Wayne", "America/Louisville", "America/Knox_IN", "America/Shiprock",
  "Navajo", "US/Eastern", "US/Central", "US/Mountain", "US/Pacific", "US/Alaska", "US/Hawaii", "US/Arizona", "US/Michigan", "US/Aleutian",
  "US/East-Indiana", "US/Indiana-Starke",
]);

/**
 * The rule for a visitor: a two-letter `country` when the caller knows it
 * (the browser's server passing Vercel's `x-vercel-ip-country`; a server
 * reading the same header directly), else a `timeZone` the caller supplies
 * (a server has none of its own — Intl.DateTimeFormat reflects the SERVER's
 * zone, never the visitor's, so `./server-conversions`' `adRequestFacts`
 * never calls this without a country). Only the US is opt-out.
 */
export function adRuleFor(where: { country?: string | null; timeZone?: string | null } = {}): AdRule {
  const country = where.country?.trim().toUpperCase() ?? "";
  if (/^[A-Z]{2}$/.test(country)) return country === "US" ? "opt-out" : "opt-in";
  const zone = where.timeZone ?? null;
  return zone !== null && US_TIME_ZONES.has(zone) ? "opt-out" : "opt-in";
}

/**
 * The event id a conversion carries on BOTH sides — the browser tag
 * (`<AdConversion eventId={adEventId("purchase", order.number)}>`) and the
 * server send (`sendServerConversion({ eventId: adEventId(...), ... })`) —
 * so Meta, TikTok and GA4 each see one id for one sale and count it once
 * however many times either side reports it. `key` is the caller's own id
 * for the conversion (an order number, a sign-up id); never put anything
 * sensitive in it, since ad platforms receive it as plain text.
 */
export function adEventId(kind: AdConversionKind, key: string | number): string {
  return `${kind}-${String(key).trim().slice(0, 100)}`;
}
