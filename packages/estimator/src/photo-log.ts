import { and, desc, eq, gte, inArray, lt, ne, sql, type SQL } from "drizzle-orm";
import { estimatorPhotoAlertsFor, type EstimatorAlertDraft, type EstimatorPhotoAlertsOptions } from "./alerts.js";
import { validCeiling } from "./company.js";
import { DAY_MS, utcDayKey, utcDayStart } from "./day.js";
import { clientIpKey } from "./client-ip.js";
import type { EstimatorHandlers } from "./handlers.js";
import { requestFacts } from "./request-facts.js";
import { requesterHashFor } from "./requester.js";
import { estimatorPhotoRequests, estimatorSettings, estimatorTakeoffs } from "./schema.js";
import { DEFAULT_ESTIMATOR_SETTINGS } from "./settings.js";
import { DEFAULT_TAKEOFF_MODEL, maxTakeoffCallMicros, TAKEOFF_MODEL_RATES } from "./takeoff.js";
import type { EstimatorDb } from "./types.js";

/**
 * THE PHOTO-REQUEST LOG (0.8): every request to read a customer's photo,
 * what became of it, and today's spend against the budget, so staff can tell
 * real customers from a script hammering the photo reader, and hear about it
 * before the day's budget is gone. From adminigloo-studio's photo log
 * (owner, 2026-11-28: "Is there a way that I could be pinged in the
 * notifications if we're going over this, and then I could review whether
 * it's spam bots or something, or if people are actually just overusing it,
 * or where it's coming from?").
 *
 *   1. `withPhotoRequestLog(handlers, deps)` wraps the PUBLIC handlers at the
 *      route: every POST to `v1/takeoff` is written to
 *      `estimator_photo_requests` — the ones the host's rate limit refused
 *      too, which the package answers before it reads a photo. When, which
 *      tenant and product, how it ended, the visitor's key for the day, a
 *      coarse place, the user agent and a bot-like flag.
 *   2. `afterRecord` runs after each row (create-app: `checkPhotoAlerts`, the
 *      three alerts in alerts.ts, each at most once a UTC day).
 *   3. `photoEstimatesReport` is the staff screen's numbers
 *      (`GET v1/admin/photo-requests`).
 *
 * WHAT IS NEVER STORED: the visitor's address, the photo, and anything they
 * typed. The body is never read here (the handler reads it, and notes the
 * product it named); the answer is read from a CLONE, so the visitor gets
 * all of it. The network key is the visitor's requester key for that UTC
 * day (requester.ts) and becomes "cleared" once the day is over; rows go
 * after 30 days. Both happen after a write (once a day per tenant per
 * process) and in the daily cron (`purgeOrphanPhotos` calls
 * `clearPhotoRequestLog`).
 *
 * NO ANALYTICS IMPORT. Whether a user agent looks like a bot is the host's
 * call (`isBotLike`, e.g. @adminigloo/analytics' own): without one, only a
 * missing user agent counts.
 *
 * THE DAY is the package's: midnight UTC (`utcDayStart`), the instant the
 * budget and the per-visitor count turn over, so "today's spend" here is the
 * sum the package refuses on.
 */

/** Rows older than this are deleted. */
export const PHOTO_LOG_RETENTION_DAYS = 30;

/** What a row's network key becomes once its UTC day is over. */
export const CLEARED_NETWORK_KEY = "cleared";

/**
 * The outcomes that count as "refused by a daily limit": the host's rate
 * limit (`rate_limited`) and the package's own count per visitor
 * (`limited`). A budget refusal (`paused`) is the budget alerts' business.
 */
export const PHOTO_LIMIT_REFUSALS: readonly string[] = Object.freeze(["rate_limited", "limited"]);

/** A cent is 10,000 micro-dollars (the package's unit). */
const MICROS_PER_CENT = 10_000;

/**
 * The most one reading can cost, as the package books it before calling the
 * model: its input ceiling and the default 150 output tokens at the default
 * model's rates. A budget whose spend plus this passes it gets no more
 * readings today (the package answers `paused`).
 */
export const READING_WORST_CASE_MICROS: number = (() => {
  const rates = TAKEOFF_MODEL_RATES[DEFAULT_TAKEOFF_MODEL];
  return rates ? maxTakeoffCallMicros({ rates }, 150) : 0;
})();

// -----------------------------------------------------------------------------
// One request's facts
// -----------------------------------------------------------------------------

/** A photo being sent for reading: POST …/v1/takeoff. */
export function isPhotoRequest(req: Request): boolean {
  if (req.method !== "POST") return false;
  try {
    return /\/v1\/takeoff\/*$/.test(new URL(req.url).pathname);
  } catch {
    return false;
  }
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** A user agent as stored: one line, at most 256 characters, or null. */
export function trimUserAgent(userAgent: string | null | undefined): string | null {
  const text = (userAgent ?? "").replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  return text === "" ? null : text.slice(0, 256);
}

export interface PhotoPlace {
  readonly country: string | null;
  readonly region: string | null;
  readonly city: string | null;
}

const NOWHERE: PhotoPlace = Object.freeze({ country: null, region: null, city: null });

/** A place header, URL-decoded ("Salt%20Lake%20City"), one line, at most 80 characters. */
function placeHeader(value: string | null): string | null {
  if (!value) return null;
  let text = value;
  try {
    text = decodeURIComponent(value);
  } catch {
    /* not percent-encoded after all: keep it as sent */
  }
  text = text.replace(CONTROL, "").trim();
  return text === "" ? null : text.slice(0, 80);
}

/** Vercel's coarse guess at where a request came from (`x-vercel-ip-country`, `-country-region`, `-city`). All null elsewhere. */
export function placeFromVercelHeaders(headers: Headers): PhotoPlace {
  return {
    country: placeHeader(headers.get("x-vercel-ip-country")),
    region: placeHeader(headers.get("x-vercel-ip-country-region")),
    city: placeHeader(headers.get("x-vercel-ip-city")),
  };
}

/** "Provo, UT, US", or null with no place at all. */
export function placeLabel(place: PhotoPlace): string | null {
  const parts = [place.city, place.region, place.country].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(", ") : null;
}

const CODE = /^[a-z][a-z0-9_]{0,39}$/;
function cleanCode(code: string): string {
  return CODE.test(code) ? code : "other";
}

/**
 * How a photo request ended, from the answer the visitor is about to get,
 * read from a CLONE: its error code (`rate_limited`, `photo_invalid`,
 * `estimates_closed`, `forbidden`, …), else its status (`read`,
 * `unreadable`, `limited`, `paused`, `unavailable`, `not_needed`,
 * `not_supported`, `busy`), else `http_{status}`. Always a short code.
 */
export async function photoOutcomeOf(response: Response): Promise<string> {
  let body: unknown = null;
  try {
    body = await response.clone().json();
  } catch {
    body = null;
  }
  const record = body !== null && typeof body === "object" ? (body as Record<string, unknown>) : null;
  const error = record && record.error !== null && typeof record.error === "object" ? (record.error as Record<string, unknown>) : null;
  if (error && typeof error.code === "string") return cleanCode(error.code);
  if (record && typeof record.status === "string") return cleanCode(record.status);
  return response.ok ? "other" : `http_${response.status}`;
}

// -----------------------------------------------------------------------------
// Writing a row
// -----------------------------------------------------------------------------

export interface PhotoRequestRecord extends PhotoPlace {
  readonly tenantId: string;
  readonly productId: string | null;
  readonly outcome: string;
  readonly httpStatus: number;
  /** The visitor's requester key for that UTC day (`requesterHashFor`). */
  readonly networkKey: string;
  readonly userAgent: string | null;
  readonly botLike: boolean;
  readonly at: Date;
}

export interface ClearPhotoRequestLogOptions {
  now?: Date;
  /** Only this tenant's rows. Default: every tenant (the cron). */
  tenantId?: string;
  /** Default `PHOTO_LOG_RETENTION_DAYS` (30). */
  retentionDays?: number;
}

/**
 * Earlier days' network keys become "cleared" (the row keeps its counts and
 * place, never a key) and rows past the retention go. `purgeOrphanPhotos`
 * runs it site-wide every day; `recordPhotoRequest` runs it for its tenant
 * on the first write of each UTC day.
 */
export async function clearPhotoRequestLog(db: EstimatorDb, options: ClearPhotoRequestLogOptions = {}): Promise<{ cleared: number; deleted: number }> {
  const now = options.now ?? new Date();
  const days = Math.max(1, Math.trunc(options.retentionDays ?? PHOTO_LOG_RETENTION_DAYS));
  const t = estimatorPhotoRequests;
  const scope = options.tenantId !== undefined ? eq(t.tenantId, options.tenantId) : undefined;
  const one = { one: sql<number>`1` };
  const cleared = (
    await db
      .update(t)
      .set({ networkKey: CLEARED_NETWORK_KEY })
      .where(and(scope, lt(t.createdAt, utcDayStart(now)), ne(t.networkKey, CLEARED_NETWORK_KEY)))
      .returning(one)
  ).length;
  const deleted = (
    await db
      .delete(t)
      .where(and(scope, lt(t.createdAt, new Date(now.getTime() - days * DAY_MS))))
      .returning(one)
  ).length;
  return { cleared, deleted };
}

/** The UTC day each (database, tenant) last had its log cleared by this process. */
const logClearedOn = new WeakMap<object, Map<string, string>>();

/** One row; then, on the tenant's first write of a UTC day here, `clearPhotoRequestLog` for that tenant. */
export async function recordPhotoRequest(db: EstimatorDb, row: PhotoRequestRecord): Promise<void> {
  await db.insert(estimatorPhotoRequests).values({
    tenantId: row.tenantId,
    productId: row.productId,
    outcome: cleanCode(row.outcome),
    httpStatus: Math.trunc(row.httpStatus),
    networkKey: row.networkKey,
    country: row.country,
    region: row.region,
    city: row.city,
    userAgent: trimUserAgent(row.userAgent),
    botLike: row.botLike,
    createdAt: row.at,
  });
  const day = utcDayKey(row.at);
  let tenants = logClearedOn.get(db as object);
  if (tenants?.get(row.tenantId) === day) return;
  if (!tenants) {
    tenants = new Map();
    logClearedOn.set(db as object, tenants);
  }
  if (tenants.size > 1000) tenants.clear();
  await clearPhotoRequestLog(db, { now: row.at, tenantId: row.tenantId });
  tenants.set(row.tenantId, day);
}

export interface PhotoLogDeps {
  readonly db: EstimatorDb;
  /**
   * The tenant to log a request under when the handler refused it before
   * knowing one (a cross-site POST). The handler's own answer wins: it notes
   * the tenant it resolved, from the web address or the embed key. Pass the
   * same `tenantId` / `resolveTenant` you give `createEstimatorHandlers`.
   * Without either, such a request isn't logged.
   */
  readonly tenantId?: string;
  readonly resolveTenant?: (req: Request) => string | null | Promise<string | null>;
  /** The same `requesterKey` as the handler's (default `clientIpKey`), so the log's network key is the visitor's requester key. */
  readonly requesterKey?: (req: Request) => string | null | Promise<string | null>;
  /** Where a request came from. Default `placeFromVercelHeaders`; false records no place. */
  readonly place?: ((headers: Headers) => PhotoPlace) | false;
  /** Does this user agent look like a bot (e.g. @adminigloo/analytics' `isBotLike`)? A missing user agent always does. */
  readonly isBotLike?: (userAgent: string) => boolean;
  readonly now?: () => Date;
  /**
   * Run the write once the answer has gone (Next's `after`). Absent, or
   * throwing (outside a request), the write runs before the answer returns.
   */
  readonly defer?: (task: () => Promise<void>) => void;
  /** After each row is written (the alert check, `checkPhotoAlerts`). */
  readonly afterRecord?: (row: { readonly tenantId: string; readonly at: Date; readonly outcome: string }) => Promise<void> | void;
  /** A write that failed. Never changes the visitor's answer. */
  readonly onError?: (error: unknown) => void;
}

/**
 * The public handlers with every photo-reading request written down, AT THE
 * ROUTE: outside the package's handler, so a request the rate limit refuses
 * (answered before a photo is read) is logged like any other. Everything
 * else passes straight through. A failed write is reported (`onError`) and
 * the visitor's answer is unchanged.
 *
 *   const handlers = withPhotoRequestLog(createEstimatorHandlers(options), {
 *     db, tenantId, isBotLike, defer: after, afterRecord: ({ tenantId, at }) => checkPhotoAlerts(db, { tenantId, now: at, notify }),
 *   });
 */
export function withPhotoRequestLog(handlers: EstimatorHandlers, deps: PhotoLogDeps): EstimatorHandlers {
  const report = (error: unknown) => {
    try {
      deps.onError?.(error);
    } catch {
      /* a broken reporter must not change the answer */
    }
  };
  return {
    handle: async (req: Request) => {
      if (!isPhotoRequest(req)) return handlers.handle(req);
      const at = deps.now?.() ?? new Date();
      // Headers only: the body is the handler's. The caller stays in memory.
      let requesterKey: string | null = null;
      try {
        requesterKey = deps.requesterKey ? await deps.requesterKey(req) : clientIpKey(req);
      } catch (error) {
        report(error);
      }
      let place = NOWHERE;
      try {
        place = deps.place === false ? NOWHERE : (deps.place ?? placeFromVercelHeaders)(req.headers);
      } catch (error) {
        report(error);
      }
      const userAgent = trimUserAgent(req.headers.get("user-agent"));
      let botLike = userAgent === null;
      if (!botLike && deps.isBotLike) {
        try {
          botLike = deps.isBotLike(userAgent as string) === true;
        } catch (error) {
          report(error);
        }
      }
      const response = await handlers.handle(req);
      const outcome = await photoOutcomeOf(response);
      const facts = requestFacts(req);
      const write = async (): Promise<void> => {
        try {
          const tenantId = facts?.tenantId ?? (deps.resolveTenant ? await deps.resolveTenant(req) : (deps.tenantId ?? null));
          if (!tenantId) return;
          const networkKey = await requesterHashFor(deps.db, tenantId, requesterKey, at);
          await recordPhotoRequest(deps.db, {
            tenantId,
            productId: facts?.productId ?? null,
            outcome,
            httpStatus: response.status,
            networkKey,
            ...place,
            userAgent,
            botLike,
            at,
          });
          await deps.afterRecord?.({ tenantId, at, outcome });
        } catch (error) {
          report(error);
        }
      };
      if (deps.defer) {
        try {
          deps.defer(write);
          return response;
        } catch {
          /* outside a request: write it now */
        }
      }
      await write();
      return response;
    },
  };
}

// -----------------------------------------------------------------------------
// Today, on the package's day
// -----------------------------------------------------------------------------

/** Which tenants a report or a day's state covers: one, a list, or every tenant (the site). */
export interface PhotoScope {
  /** One tenant: a business's own screen and alerts. */
  readonly tenantId?: string;
  /** Several (the site's businesses, a group). */
  readonly tenantIds?: readonly string[];
}

export interface PhotoBudgetOptions {
  /** The site's ceiling on each business's daily budget, in cents (the handlers' `aiBudgetCeilingCents`). */
  readonly aiBudgetCeilingCents?: number;
  /** The site's daily ceiling across every business, in cents (the handlers' `aiSiteBudgetCents`): the cap of an all-tenants state. */
  readonly aiSiteBudgetCents?: number;
}

export interface PhotoTenantSpend {
  readonly tenantId: string;
  /** Micro-dollars booked today: the package's own sum (a reading in flight counts at its worst case). */
  readonly spentMicros: number;
  /** The business's daily budget (its setting, under the site's ceiling), in micro-dollars. */
  readonly budgetMicros: number;
  /** Model calls today, and how they ended. */
  readonly readings: number;
  readonly read: number;
  readonly unreadable: number;
  readonly failed: number;
  /** No more readings today: the next one's worst case doesn't fit, or the package already answered `paused`. */
  readonly out: boolean;
}

export interface PhotoNetworkSummary {
  readonly tenantId: string;
  /** The full key ("r1:" + 32 hex); a screen shows `shortNetworkKey`. */
  readonly networkKey: string;
  readonly requests: number;
  /** Refused by a daily limit (`PHOTO_LIMIT_REFUSALS`). */
  readonly refused: number;
  readonly botLike: number;
  readonly place: string | null;
  readonly firstSeen: Date;
  readonly lastSeen: Date;
}

export interface PhotoDayState {
  /** "2026-11-28", UTC. */
  readonly day: string;
  readonly dayStart: Date;
  readonly scope: "tenant" | "tenants" | "all";
  readonly spentMicros: number;
  /** One business: its budget. A list: the sum of theirs. Every tenant: the site's ceiling when given, else the sum. */
  readonly capMicros: number;
  /** Each business with a budget or activity today, busiest first. */
  readonly tenants: readonly PhotoTenantSpend[];
  /** Photo requests today, and those refused by a daily limit. */
  readonly requests: number;
  readonly refused: number;
  /** The network refused most often today, or null with none refused. */
  readonly topRefusedNetwork: PhotoNetworkSummary | null;
}

function scopeOf(scope: PhotoScope): { kind: "tenant" | "tenants" | "all"; ids: readonly string[] | null } {
  if (scope.tenantId !== undefined) return { kind: "tenant", ids: [scope.tenantId] };
  if (scope.tenantIds !== undefined) return { kind: "tenants", ids: [...new Set(scope.tenantIds)] };
  return { kind: "all", ids: null };
}

function inScope(column: typeof estimatorTakeoffs.tenantId | typeof estimatorPhotoRequests.tenantId, ids: readonly string[] | null): SQL | undefined {
  if (ids === null) return undefined;
  return ids.length === 0 ? sql`false` : inArray(column, [...ids]);
}

const refusedSql = sql<number>`(count(*) filter (where ${estimatorPhotoRequests.outcome} in ('rate_limited', 'limited')))::int`;

/** The networks seen since `since`, in scope: requests, refusals, bot-like count, last place, first and last seen. Busiest (or most refused) first. */
export async function photoNetworksSince(
  db: EstimatorDb,
  since: Date,
  options: PhotoScope & { readonly limit?: number; readonly by?: "requests" | "refused" } = {},
): Promise<PhotoNetworkSummary[]> {
  const t = estimatorPhotoRequests;
  const { ids } = scopeOf(options);
  const order = options.by === "refused" ? [desc(refusedSql), desc(sql`count(*)`)] : [desc(sql`count(*)`), desc(sql`max(${t.createdAt})`)];
  const rows = (await db
    .select({
      tenantId: t.tenantId,
      networkKey: t.networkKey,
      requests: sql<number>`count(*)::int`,
      refused: refusedSql,
      botLike: sql<number>`(count(*) filter (where ${t.botLike}))::int`,
      city: sql<string | null>`(array_agg(${t.city} order by ${t.createdAt} desc))[1]`,
      region: sql<string | null>`(array_agg(${t.region} order by ${t.createdAt} desc))[1]`,
      country: sql<string | null>`(array_agg(${t.country} order by ${t.createdAt} desc))[1]`,
      firstSeen: sql<Date | string>`min(${t.createdAt})`,
      lastSeen: sql<Date | string>`max(${t.createdAt})`,
    })
    .from(t)
    .where(and(gte(t.createdAt, since), ne(t.networkKey, CLEARED_NETWORK_KEY), inScope(t.tenantId, ids)))
    .groupBy(t.tenantId, t.networkKey)
    .orderBy(...order)
    .limit(Math.max(1, Math.min(500, Math.trunc(options.limit ?? 50))))) as Array<{
    tenantId: string;
    networkKey: string;
    requests: number;
    refused: number;
    botLike: number;
    city: string | null;
    region: string | null;
    country: string | null;
    firstSeen: Date | string;
    lastSeen: Date | string;
  }>;
  return rows.map((row) => ({
    tenantId: row.tenantId,
    networkKey: row.networkKey,
    requests: Number(row.requests),
    refused: Number(row.refused),
    botLike: Number(row.botLike),
    place: placeLabel(row),
    firstSeen: new Date(row.firstSeen),
    lastSeen: new Date(row.lastSeen),
  }));
}

/** Each tenant's daily budget in micro-dollars: its setting (or the default), under the site's ceiling. */
async function budgetsFor(db: EstimatorDb, tenantIds: readonly string[], ceilingCents: number | undefined): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (tenantIds.length === 0) return out;
  const rows = (await db
    .select({ tenantId: estimatorSettings.tenantId, cents: estimatorSettings.aiDailyBudgetCents })
    .from(estimatorSettings)
    .where(inArray(estimatorSettings.tenantId, [...tenantIds]))) as Array<{ tenantId: string; cents: number }>;
  const ceiling = validCeiling(ceilingCents);
  for (const id of tenantIds) {
    const own = rows.find((row) => row.tenantId === id)?.cents ?? DEFAULT_ESTIMATOR_SETTINGS.aiDailyBudgetCents;
    out.set(id, (ceiling === null ? own : Math.min(own, ceiling)) * MICROS_PER_CENT);
  }
  return out;
}

/** Everything the photo alerts look at, for the UTC day `now` falls in, over one tenant, a list or every tenant. */
export async function photoDayState(db: EstimatorDb, options: PhotoScope & PhotoBudgetOptions & { readonly now?: Date } = {}): Promise<PhotoDayState> {
  const now = options.now ?? new Date();
  const dayStart = utcDayStart(now);
  const { kind, ids } = scopeOf(options);
  const t = estimatorPhotoRequests;
  const spend = (await db
    .select({
      tenantId: estimatorTakeoffs.tenantId,
      micros: sql<string | number>`coalesce(sum(${estimatorTakeoffs.costMicros}), 0)::bigint`,
      readings: sql<number>`count(*)::int`,
      read: sql<number>`(count(*) filter (where ${estimatorTakeoffs.status} = 'read'))::int`,
      unreadable: sql<number>`(count(*) filter (where ${estimatorTakeoffs.status} = 'unreadable'))::int`,
      failed: sql<number>`(count(*) filter (where ${estimatorTakeoffs.status} = 'failed'))::int`,
    })
    .from(estimatorTakeoffs)
    .where(and(gte(estimatorTakeoffs.createdAt, dayStart), inScope(estimatorTakeoffs.tenantId, ids)))
    .groupBy(estimatorTakeoffs.tenantId)) as Array<{ tenantId: string; micros: string | number; readings: number; read: number; unreadable: number; failed: number }>;
  const asked = (await db
    .select({
      tenantId: t.tenantId,
      requests: sql<number>`count(*)::int`,
      refused: refusedSql,
      paused: sql<number>`(count(*) filter (where ${t.outcome} = 'paused'))::int`,
    })
    .from(t)
    .where(and(gte(t.createdAt, dayStart), inScope(t.tenantId, ids)))
    .groupBy(t.tenantId)) as Array<{ tenantId: string; requests: number; refused: number; paused: number }>;
  const tenantIds = ids ?? [...new Set([...spend.map((row) => row.tenantId), ...asked.map((row) => row.tenantId)])];
  const budgets = await budgetsFor(db, tenantIds, options.aiBudgetCeilingCents);
  const tenants: PhotoTenantSpend[] = tenantIds.map((tenantId) => {
    const row = spend.find((r) => r.tenantId === tenantId);
    const spentMicros = Number(row?.micros ?? 0);
    const budgetMicros = budgets.get(tenantId) ?? 0;
    const paused = Number(asked.find((r) => r.tenantId === tenantId)?.paused ?? 0) > 0;
    return {
      tenantId,
      spentMicros,
      budgetMicros,
      readings: Number(row?.readings ?? 0),
      read: Number(row?.read ?? 0),
      unreadable: Number(row?.unreadable ?? 0),
      failed: Number(row?.failed ?? 0),
      out: paused || spentMicros + READING_WORST_CASE_MICROS > budgetMicros,
    };
  });
  tenants.sort((a, b) => b.spentMicros - a.spentMicros || a.tenantId.localeCompare(b.tenantId));
  const sum = (pick: (row: PhotoTenantSpend) => number) => tenants.reduce((total, row) => total + pick(row), 0);
  const site = validCeiling(options.aiSiteBudgetCents);
  const capMicros = kind === "all" && site !== null ? site * MICROS_PER_CENT : sum((row) => row.budgetMicros);
  const [mostRefused] = await photoNetworksSince(db, dayStart, { ...(ids ? { tenantIds: ids } : {}), limit: 1, by: "refused" });
  return {
    day: utcDayKey(now),
    dayStart,
    scope: kind,
    spentMicros: sum((row) => row.spentMicros),
    capMicros,
    tenants,
    requests: asked.reduce((total, row) => total + Number(row.requests), 0),
    refused: asked.reduce((total, row) => total + Number(row.refused), 0),
    topRefusedNetwork: mostRefused && mostRefused.refused > 0 ? mostRefused : null,
  };
}

// -----------------------------------------------------------------------------
// The staff screen's numbers
// -----------------------------------------------------------------------------

/** The first 11 characters of a network key ("r1:" and 8 hex): what a screen shows. */
export function shortNetworkKey(networkKey: string): string {
  return networkKey === CLEARED_NETWORK_KEY ? networkKey : networkKey.slice(0, 11);
}

export interface PhotoDayRow {
  /** "2026-11-28", UTC. */
  readonly day: string;
  readonly spentMicros: number;
  readonly readings: number;
  readonly read: number;
  readonly requests: number;
  readonly refused: number;
  readonly botLike: number;
}

export interface PhotoRequestView {
  readonly id: string;
  readonly at: Date;
  readonly tenantId: string;
  readonly productId: string | null;
  readonly outcome: string;
  readonly httpStatus: number;
  readonly place: string | null;
  readonly userAgent: string | null;
  readonly botLike: boolean;
  readonly networkKey: string;
}

export interface PhotoEstimatesReport {
  readonly generatedAt: Date;
  readonly today: PhotoDayState & {
    /** Refused today, by why. */
    readonly refusedByRateLimit: number;
    readonly refusedByVisitorLimit: number;
    readonly refusedByBudget: number;
  };
  /** Today first, then the six days before it. */
  readonly days: readonly PhotoDayRow[];
  /** Since midnight UTC. Earlier days' keys are cleared, so there is no weekly view by network. */
  readonly networksToday: readonly PhotoNetworkSummary[];
  /** The latest requests, newest first. */
  readonly latest: readonly PhotoRequestView[];
}

/** The photo-estimates screen as numbers: today, the last 7 days, today's networks and the latest requests (100 by default). */
export async function photoEstimatesReport(
  db: EstimatorDb,
  options: PhotoScope & PhotoBudgetOptions & { readonly now?: Date; readonly latest?: number } = {},
): Promise<PhotoEstimatesReport> {
  const now = options.now ?? new Date();
  const t = estimatorPhotoRequests;
  const { ids } = scopeOf(options);
  const scope = ids ? { tenantIds: ids } : {};
  const today = await photoDayState(db, { ...options, now });
  const weekStart = new Date(today.dayStart.getTime() - 6 * DAY_MS);

  const reasons = (await db
    .select({ outcome: t.outcome, n: sql<number>`count(*)::int` })
    .from(t)
    .where(and(gte(t.createdAt, today.dayStart), inArray(t.outcome, ["rate_limited", "limited", "paused"]), inScope(t.tenantId, ids)))
    .groupBy(t.outcome)) as Array<{ outcome: string; n: number }>;
  const reason = (outcome: string) => Number(reasons.find((row) => row.outcome === outcome)?.n ?? 0);

  const dayOf = (column: typeof t.createdAt | typeof estimatorTakeoffs.createdAt) => sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD')`;
  const spendByDay = (await db
    .select({
      day: dayOf(estimatorTakeoffs.createdAt),
      micros: sql<string | number>`coalesce(sum(${estimatorTakeoffs.costMicros}), 0)::bigint`,
      readings: sql<number>`count(*)::int`,
      read: sql<number>`(count(*) filter (where ${estimatorTakeoffs.status} = 'read'))::int`,
    })
    .from(estimatorTakeoffs)
    .where(and(gte(estimatorTakeoffs.createdAt, weekStart), inScope(estimatorTakeoffs.tenantId, ids)))
    .groupBy(dayOf(estimatorTakeoffs.createdAt))) as Array<{ day: string; micros: string | number; readings: number; read: number }>;
  const requestsByDay = (await db
    .select({
      day: dayOf(t.createdAt),
      requests: sql<number>`count(*)::int`,
      refused: refusedSql,
      botLike: sql<number>`(count(*) filter (where ${t.botLike}))::int`,
    })
    .from(t)
    .where(and(gte(t.createdAt, weekStart), inScope(t.tenantId, ids)))
    .groupBy(dayOf(t.createdAt))) as Array<{ day: string; requests: number; refused: number; botLike: number }>;
  const days: PhotoDayRow[] = Array.from({ length: 7 }, (_, back) => {
    const day = utcDayKey(new Date(today.dayStart.getTime() - back * DAY_MS));
    const spent = spendByDay.find((row) => row.day === day);
    const seen = requestsByDay.find((row) => row.day === day);
    return {
      day,
      spentMicros: Number(spent?.micros ?? 0),
      readings: Number(spent?.readings ?? 0),
      read: Number(spent?.read ?? 0),
      requests: Number(seen?.requests ?? 0),
      refused: Number(seen?.refused ?? 0),
      botLike: Number(seen?.botLike ?? 0),
    };
  });

  const latestRows = (await db
    .select()
    .from(t)
    .where(inScope(t.tenantId, ids))
    .orderBy(desc(t.createdAt), desc(t.id))
    .limit(Math.max(1, Math.min(500, Math.trunc(options.latest ?? 100))))) as Array<typeof t.$inferSelect>;

  return {
    generatedAt: now,
    today: {
      ...today,
      refusedByRateLimit: reason("rate_limited"),
      refusedByVisitorLimit: reason("limited"),
      refusedByBudget: reason("paused"),
    },
    days,
    networksToday: await photoNetworksSince(db, today.dayStart, scope),
    latest: latestRows.map((row) => ({
      id: row.id,
      at: new Date(row.createdAt),
      tenantId: row.tenantId,
      productId: row.productId,
      outcome: row.outcome,
      httpStatus: row.httpStatus,
      place: placeLabel(row),
      userAgent: row.userAgent,
      botLike: row.botLike,
      networkKey: row.networkKey,
    })),
  };
}

/** How each outcome reads on a screen. */
export function photoOutcomeLabel(outcome: string): string {
  switch (outcome) {
    case "read":
      return "Read";
    case "unreadable":
      return "Couldn't read it";
    case "rate_limited":
      return "Refused: too many requests";
    case "limited":
      return "Refused: visitor's daily limit";
    case "paused":
      return "Refused: budget spent";
    case "unavailable":
      return "Reader unavailable";
    case "not_needed":
      return "Count already typed";
    case "not_supported":
      return "No photo for this product";
    case "busy":
      return "Already being read";
    case "photo_invalid":
      return "Not a usable photo";
    case "photos_disabled":
      return "Photos off";
    case "estimates_closed":
      return "Estimates closed";
    case "forbidden":
      return "Refused: from another site";
    default:
      return `Error: ${outcome}`;
  }
}

/** Is this outcome a refusal (a daily limit or the budget)? */
export function isPhotoRefusal(outcome: string): boolean {
  return PHOTO_LIMIT_REFUSALS.includes(outcome) || outcome === "paused";
}

// -----------------------------------------------------------------------------
// On the wire (GET v1/admin/photo-requests)
// -----------------------------------------------------------------------------

type Wire<T> = T extends Date ? string : T extends ReadonlyArray<infer U> ? Wire<U>[] : T extends object ? { [K in keyof T]: Wire<T[K]> } : T;

/** `PhotoEstimatesReport` with every date as an ISO string. */
export type PhotoEstimatesReportWire = Wire<PhotoEstimatesReport>;

/** The report as JSON sends it: dates as ISO strings. */
export function toPhotoEstimatesReportWire(report: PhotoEstimatesReport): PhotoEstimatesReportWire {
  return JSON.parse(JSON.stringify(report)) as PhotoEstimatesReportWire;
}

// -----------------------------------------------------------------------------
// The alerts (the words are alerts.ts's: `estimatorPhotoAlertsFor`)
// -----------------------------------------------------------------------------

/** Dedupe keys this process already handed to `notify` (they are per day, so the set stays small). */
const notifiedHere = new Set<string>();

export interface CheckPhotoAlertsOptions extends PhotoScope, PhotoBudgetOptions, EstimatorPhotoAlertsOptions {
  readonly now?: Date;
  /** The alerts package's `notify` (create-app: `alerts.notify`). */
  readonly notify: (drafts: EstimatorAlertDraft[]) => Promise<unknown>;
  /** Keys already sent; default one set per process. */
  readonly memo?: Set<string>;
}

/**
 * Check today and alert: the drafts `estimatorPhotoAlertsFor` calls for,
 * minus any this process already handed over (so a busy day doesn't ask the
 * alerts package to look everyone up on every photo; across processes its
 * own dedupe keeps each to once a day). Returns the drafts handed to `notify`.
 * Use it as `withPhotoRequestLog`'s `afterRecord`.
 */
export async function checkPhotoAlerts(db: EstimatorDb, options: CheckPhotoAlertsOptions): Promise<EstimatorAlertDraft[]> {
  const memo = options.memo ?? notifiedHere;
  const state = await photoDayState(db, options);
  const drafts = estimatorPhotoAlertsFor(state, options).filter((draft) => !memo.has(`${draft.tenantId}|${draft.dedupeKey}`));
  if (drafts.length === 0) return [];
  await options.notify(drafts);
  if (memo.size > 500) memo.clear();
  for (const draft of drafts) memo.add(`${draft.tenantId}|${draft.dedupeKey}`);
  return drafts;
}
