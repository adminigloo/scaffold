import { isDeployed } from "__SCOPE__/env";
import { rateFor } from "__SCOPE__/ai";
import { reserveAiAllowance, settleAiReservation } from "__SCOPE__/ai/server";
import { isDbConfigured } from "__SCOPE__/db";
import { resolveRequestId } from "__SCOPE__/observability/request";
import { createAnthropicProvider } from "__SCOPE__/provider/anthropic";
import {
  DEFAULT_LIMITS,
  type SiteAssistantLimiter,
  type SiteAssistantReservation,
  type SiteAssistantRouteConfig,
  type SiteAssistantSettlement,
} from "__SCOPE__/site-assistant/server";
import { deriveKey, MIN_SECRET_LENGTH } from "__SCOPE__/site-assistant/visitor";
import type { CallTimesCardWire } from "__SCOPE__/site-assistant/wire";
import { FIRST_CALL } from "@/assistant/facts";
import { PROFILE } from "@/assistant/profile";
import { db } from "@/db";
import { env } from "@/env";
import { AI_SITE_DAILY_CENTS, MODEL_RATES, alertSiteCeiling, anthropic } from "@/server/ai";
import { log, requestLog } from "@/server/logger";
import { failClosedLimiter } from "@/server/rate-limit";

/**
 * THE PUBLIC SITE ASSISTANT'S GLUE (create-app 0.50): everything the route
 * (app/api/assistant/route.ts, on __SCOPE__/site-assistant's
 * `createSiteAssistantRoute`) is handed. The package reads no environment
 * and has no key, no default secret and no default model: the switch, the
 * signing key, the model, the prices, the limiter, the network key, the
 * ledger and the card are all chosen here.
 *
 * DARK AS GENERATED. Off until SITE_ASSISTANT_PUBLIC is exactly "on"; off
 * without ANTHROPIC_API_KEY (src/server/ai.ts builds the one client, inside
 * the running app only); off without SITE_ASSISTANT_SECRET, on every host,
 * with no fallback key; off when MODEL_RATES has no price for the model.
 * Off, the route answers 503 and the launcher isn't drawn.
 *
 * A MALFORMED SECRET IS NOT "OFF", IT IS AN ERROR: src/env.ts refuses a
 * SITE_ASSISTANT_SECRET shorter than 32 characters, so `next build` and every
 * server start fail with "Invalid environment variables" naming it, rather
 * than the site running with the assistant quietly dark. Only a MISSING (or
 * empty) one gives the 503.
 *
 * NOTHING A VISITOR TYPES IS STORED: the ledger row (ai_usage, under this
 * site's own "*") has the cost and no words, and the log lines carry codes
 * and counts.
 */

/**
 * The model the public assistant answers with: Claude Sonnet 5 unless
 * SITE_ASSISTANT_MODEL names another (thinking is turned off for it by the
 * package). Another model needs its price in MODEL_RATES (src/server/ai.ts),
 * or the assistant stays off: an unpriced call is never made.
 */
export const SITE_ASSISTANT_MODEL: string = env.SITE_ASSISTANT_MODEL ?? "claude-sonnet-5";

/** What each answer is counted as in ai_usage: its own operation, so its month and day are its own. */
export const SITE_ASSISTANT_OPERATION = "site_assistant";

/** The public assistant's money is this site's own, never a company's. */
export const SITE_ASSISTANT_TENANT = "*";

/**
 * THE MONEY CEILINGS, in cents, checked before every answer and failing
 * closed: the assistant's month and its day, inside the whole site's day
 * (AI_SITE_DAILY_CENTS). Each is lowered by the answer's own worst case
 * before it is checked, so a burst can't overrun one. At these defaults a
 * day is about a hundred answers; lower them when the assistant first goes
 * live, raise them once you've read what it says.
 */
export const SITE_ASSISTANT_MONTHLY_CENTS = 1_500;
export const SITE_ASSISTANT_DAILY_CENTS = 75;

/** The caps a chat starts with: the package's (6 answers a chat, 4 a minute and 12 a day per visitor, 10 and 30 per network). */
export const SITE_ASSISTANT_LIMITS = DEFAULT_LIMITS;

/** Is the switch on? Exactly "on", nothing else. */
export function siteAssistantSwitchedOn(value: string | undefined = env.SITE_ASSISTANT_PUBLIC): boolean {
  return value === "on";
}

/**
 * THE SIGNING KEY for visitors' cookies and the replies they send back:
 * derived from SITE_ASSISTANT_SECRET, never the secret itself. None without
 * it, on every host (the route answers 503): no fallback key, because a
 * fallback in the source is a public key on every copy of this project.
 * `pnpm dev` works because create-app wrote a random one into .env.local.
 *
 * The length check here is the second guard, not the first: a secret under
 * 32 characters never reaches it in a running app, because src/env.ts fails
 * the build and the server's start on it. It still matters where the env
 * check is skipped (the tests, SKIP_ENV_VALIDATION): a short secret there is
 * no key, never a weak one.
 */
export function siteAssistantKey(secret: string | undefined = env.SITE_ASSISTANT_SECRET): Buffer | null {
  if (!secret || secret.length < MIN_SECRET_LENGTH) return null;
  return deriveKey(secret, "site-assistant:visitor:v1");
}

/**
 * Is the assistant on, here and now: the switch, a model, a key and a price.
 * The launcher (src/components/SiteAssistantSlot.tsx) is drawn only when it is.
 */
export function siteAssistantAvailable(): boolean {
  return siteAssistantSwitchedOn() && anthropic !== null && siteAssistantKey() !== null && rateFor(MODEL_RATES, SITE_ASSISTANT_MODEL) !== undefined;
}

/**
 * An IPv6 address's eight 16-bit groups: `::` expanded to the zeros it
 * stands for, a dotted IPv4 tail (`::ffff:198.51.100.7`) read as the last two
 * groups, a zone (`%eth0`) and brackets dropped. Null when it isn't one.
 */
function ipv6Groups(address: string): number[] | null {
  let text = address.trim().toLowerCase();
  if (text.startsWith("[") && text.endsWith("]")) text = text.slice(1, -1);
  const zone = text.indexOf("%");
  if (zone !== -1) text = text.slice(0, zone);
  let tail: number[] = [];
  const dotted = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (dotted) {
    const octets = dotted.slice(2, 6).map(Number);
    if (octets.some((octet) => octet > 255)) return null;
    tail = [octets[0]! * 256 + octets[1]!, octets[2]! * 256 + octets[3]!];
    text = dotted[1]!.endsWith("::") ? dotted[1]! : dotted[1]!.slice(0, -1);
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const groupsOf = (part: string) => (part === "" ? [] : part.split(":"));
  const head = groupsOf(halves[0]!);
  const rest = halves.length === 2 ? groupsOf(halves[1]!) : [];
  if ([...head, ...rest].some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  const given = head.length + rest.length + tail.length;
  if (halves.length === 1 ? given !== 8 : given > 7) return null;
  const hex = (group: string) => Number.parseInt(group, 16);
  return [...head.map(hex), ...Array<number>(halves.length === 2 ? 8 - given : 0).fill(0), ...rest.map(hex), ...tail];
}

/**
 * THE CALLER'S NETWORK, as the nearest proxy saw it: the last
 * x-forwarded-for entry, which is right on Vercel (its edge appends the
 * address it saw). Behind another proxy, change this to whatever that proxy
 * guarantees. No proxy header at all: one shared "unknown".
 *
 *   - an IPv4 address counts by itself (a port, if a proxy adds one, dropped);
 *   - an IPv6 address counts by its /64, so one home router's addresses share
 *     one count: its first four groups, written out in full, so
 *     2001:db8::1:2:3:4 and 2001:db8:0:0:1:2:3:4 are one network
 *     (2001:db8:0:0::/64);
 *   - an IPv4 address written as IPv6 (::ffff:198.51.100.7, or
 *     ::ffff:c633:6407) is that IPv4 address, counted by the IPv4 rule;
 *   - anything else is counted by itself, as written.
 */
export function networkKey(req: Request): string {
  const last = (req.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .at(-1);
  if (!last) return "unknown";
  const ipv4 = /^(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?$/.exec(last);
  if (ipv4) return ipv4[1]!;
  const groups = ipv6Groups(/^\[(.+)\](?::\d+)?$/.exec(last)?.[1] ?? last);
  if (!groups) return last.toLowerCase();
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return [groups[6]! >> 8, groups[6]! & 255, groups[7]! >> 8, groups[7]! & 255].join(".");
  }
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(":")}::/64`;
}

/**
 * BOOK ONE ANSWER before the model is asked: the assistant's month, its day
 * and the site's day, each lowered by this answer's worst case first, so it
 * is let through only when all of it fits. A visitor isn't a person in the
 * ledger: the row's user is null. FAILS CLOSED: no database, or one that
 * can't be reached, is "unavailable" (a 503), never an unbooked call.
 */
export async function reserveSiteAssistant({ reserveMicros, model }: { readonly reserveMicros: bigint; readonly model: string }): Promise<SiteAssistantReservation> {
  if (!isDbConfigured(db)) return { ok: false, reason: "unavailable" };
  const callCents = Number((reserveMicros + 9_999n) / 10_000n);
  const less = (limit: number) => Math.max(0, limit - callCents);
  const booking = await reserveAiAllowance(db, {
    tenantId: SITE_ASSISTANT_TENANT,
    userId: null,
    operation: SITE_ASSISTANT_OPERATION,
    operations: [SITE_ASSISTANT_OPERATION],
    model,
    reserveMicros,
    allowance: { monthlyMessages: null, monthlyCents: less(SITE_ASSISTANT_MONTHLY_CENTS) },
    operationsDailyCents: less(SITE_ASSISTANT_DAILY_CENTS),
    siteDailyCents: less(AI_SITE_DAILY_CENTS),
    onSiteCeiling: (info) => {
      // Told only when the site's own day is really spent, not when this one answer wouldn't fit in what's left.
      if (BigInt(info.spentMicros) >= BigInt(AI_SITE_DAILY_CENTS) * 10_000n) alertSiteCeiling({ ...info, ceilingCents: AI_SITE_DAILY_CENTS });
    },
  });
  return booking.ok ? { ok: true, reservationId: booking.reservationId } : { ok: false, reason: booking.reason ?? "unavailable" };
}

/**
 * SETTLE A BOOKED ANSWER at what the provider reported. Null usage (nothing
 * reported, or only an estimate) keeps the booked worst case: over, never
 * under. Never throws.
 */
export async function settleSiteAssistant(reservationId: string, outcome: SiteAssistantSettlement): Promise<void> {
  await settleAiReservation(
    db,
    MODEL_RATES,
    reservationId,
    { usage: outcome.usage, status: outcome.status, latencyMs: outcome.latencyMs, error: outcome.error },
    {
      onError: (cause) =>
        log.error({ err: cause instanceof Error ? cause.message : String(cause) }, "site assistant: an answer couldn't be settled; it keeps its booked worst case"),
    },
  );
}

/**
 * THE CARD UNDER A "LET'S BOOK" ANSWER. No booking code is wired to the
 * demo, so the card shows no times and sends the visitor to the booking
 * page, where they pick one: the assistant never names a time. Wire your
 * booking code's real open times here (with --booking, @__SCOPE_NAME__/booking's
 * listOpenSlots), and the card lists them.
 *
 * The call it names, and its length, are the ones the pages state
 * (src/assistant/facts.ts, FIRST_CALL), read from there rather than typed
 * again here. With booking code wired, read them from the call type the
 * booking page offers.
 */
export async function siteAssistantCallTimes(): Promise<CallTimesCardWire> {
  return { kind: "call_times", typeName: FIRST_CALL.name, durationMinutes: FIRST_CALL.minutes, times: [], bookHref: PROFILE.words.bookingPath };
}

/** What a test swaps: the model, the limiter, the ledger, the switch, the key, the clock of deployment. */
export type SiteAssistantOverrides = Partial<Omit<SiteAssistantRouteConfig<null>, "profile">>;

/**
 * THE ROUTE'S CONFIG, every app-specific thing in one object. The route
 * builds it once; the project's tests build it again with a fake provider,
 * a fake limiter and a fake ledger (src/server/__tests__/site-assistant.test.ts).
 */
export function siteAssistantConfig(overrides: SiteAssistantOverrides = {}): SiteAssistantRouteConfig<null> {
  return {
    profile: PROFILE,
    secret: siteAssistantKey(),
    switchedOn: () => siteAssistantSwitchedOn(),
    // The one client src/server/ai.ts builds, cloned for one try per call: a retry would be a second call on one booking.
    provider: anthropic ? createAnthropicProvider({ client: anthropic.withOptions({ maxRetries: 0 }), model: SITE_ASSISTANT_MODEL }) : null,
    rates: MODEL_RATES,
    // FAILS CLOSED (src/server/rate-limit.ts). Without the Upstash pair it
    // counts in this process only, and on a deployment the route logs one
    // warning: on more than one instance the caps are per instance.
    limiter: failClosedLimiter satisfies SiteAssistantLimiter,
    networkKey,
    reserve: reserveSiteAssistant,
    settle: settleSiteAssistant,
    cards: { call_times: siteAssistantCallTimes },
    // The codes and the model's raw reply are never sent to a browser here.
    // To read them on a staging deployment only, return true there (and keep
    // that deployment behind its own protection).
    diagnostics: () => false,
    deployed: isDeployed(),
    logger: (req) => requestLog(resolveRequestId(req.headers)),
    limits: SITE_ASSISTANT_LIMITS,
    // The cookie goes only to this route, never to the rest of the site.
    cookie: { path: "/api/assistant" },
    ...overrides,
  };
}
