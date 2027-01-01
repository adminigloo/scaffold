import { and, eq, gte, lt, lte, sql } from "drizzle-orm";
import type { AnalyticsDb } from "./context.js";
import { analyticsTables, type AnalyticsTables } from "./schema.js";
import { dayInZone, addDays } from "./periods.js";
import type { AdPlatform } from "./ad-platforms.js";

/**
 * Ad spend import and manual entry — the `./ad-spend` entry (0.9, w2).
 * SERVER-ONLY, zero React: a cron job can import this without pulling
 * `react` into its bundle, the same reasoning as `./server-conversions`.
 *
 *   const summary = await runMetaAdSpendImport(db, tenantId, {
 *     adAccountId: env.META_AD_ACCOUNT_ID,
 *     accessToken: env.META_MARKETING_ACCESS_TOKEN,
 *   });
 *
 * Ported from TrailDek's `src/server/services/metaAdSpend.ts` (already
 * platform-agnostic there — this is mostly a rename onto the kit's own
 * tenant-scoped table and env var names, plus the tenant id every write
 * needs that TrailDek's single-tenant table did not).
 *
 * ONE ROW PER (tenant, platform, day, level, entity) in
 * `analytics_ad_spend_daily`, filled three ways:
 *   - "ad" level, source "api": `runMetaAdSpendImport`, from Meta's Insights
 *     API (read-only, `ads_read`). Each run RE-READS the last `days`
 *     calendar days (default 7, the ad account's own time zone), so Meta's
 *     late corrections land; an ad that no longer has spend on a re-read day
 *     is removed, so a corrected-away day doesn't linger.
 *   - "ad" level, source "api": `runLinkedInAdSpendImport` (0.10), from
 *     LinkedIn's Marketing/Advertising API ad analytics (read-only,
 *     `r_ads_reporting`) — campaign-and-creative pivoted, daily, the same
 *     re-read-and-remove-stale-rows shape as Meta's above. LinkedIn must
 *     approve the app for this reporting scope first, which the function's
 *     own doc comment says more about (can take longer than Meta's review).
 *   - "manual" level, source "manual": `recordManualAdSpend`, a hand-entered
 *     total for a platform with no import yet (TikTok, Google, Pinterest, and
 *     LinkedIn until its API access is approved) — one row per (tenant,
 *     platform, day), no campaign/ad detail.
 *
 * NEEDS TWO ENV VARS, both optional (`META_AD_SPEND_ENV_VARS` /
 * `LINKEDIN_AD_SPEND_ENV_VARS`): META_AD_ACCOUNT_ID (with or without "act_")
 * and META_MARKETING_ACCESS_TOKEN (an `ads_read` system-user token) for Meta;
 * LINKEDIN_AD_ACCOUNT_ID and LINKEDIN_MARKETING_ACCESS_TOKEN (an
 * `r_ads_reporting` + `r_ads` token; `r_ads` reads campaign/creative names)
 * for LinkedIn. With either of a platform's two
 * unset, that platform's import does nothing and says so ({ status:
 * "skipped", reason: "not_configured" }) — an unconfigured project shows a
 * clean cron, not a nightly failure. Neither secret belongs on this machine:
 * set them in the hosting provider only, never in a local `.env` or the
 * shell.
 *
 * TOKEN REDACTION: the access token travels in the request URL for Meta
 * (its paging links carry it too) and in an Authorization header for
 * LinkedIn — `redactToken` strips the raw token value from every error
 * message either import raises; no URL or header is ever logged whole.
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const META_GRAPH_VERSION = "v21.0";

export const META_INSIGHTS_FIELDS = ["campaign_id", "campaign_name", "adset_id", "adset_name", "ad_id", "ad_name", "spend", "impressions", "clicks"] as const;

/** The env var names, in one place so messages can't drift. */
export const META_AD_SPEND_ENV_VARS = ["META_AD_ACCOUNT_ID", "META_MARKETING_ACCESS_TOKEN"] as const;

/**
 * LinkedIn-Version header (0.10, w+linkedin) — kept as its own constant here
 * rather than importing `./server-conversions`' `LINKEDIN_API_VERSION`: this
 * file is already independent of that one (same relationship
 * META_GRAPH_VERSION above has with `./server-conversions`' own
 * META_API_VERSION — two different LinkedIn/Meta surfaces, each versioned on
 * its own). https://learn.microsoft.com/en-us/linkedin/marketing/versioning
 */
export const LINKEDIN_MARKETING_API_VERSION = "202610";
export const LINKEDIN_AD_SPEND_ENV_VARS = ["LINKEDIN_AD_ACCOUNT_ID", "LINKEDIN_MARKETING_ACCESS_TOKEN"] as const;

/** Days re-read on each run: a week, so Meta's late corrections land. */
export const DEFAULT_IMPORT_DAYS = 7;
/** Most days one manual backfill run (`?days=`) may ask for. */
export const MAX_IMPORT_DAYS = 90;
/** Rows per Insights page (Meta's `limit`). */
const PAGE_LIMIT = 500;
/** Hard cap on pages per run so a runaway response can't blow a cron's time limit. */
const DEFAULT_MAX_PAGES = 50;
const UPSERT_CHUNK_SIZE = 250;

type SpendTables = Pick<AnalyticsTables, "adSpendDaily">;

// ---------------------------------------------------------------------------
// Configuration (pure — unit-tested)
// ---------------------------------------------------------------------------

export type MetaAdSpendConfig = { configured: true; accountId: string; accessToken: string } | { configured: false; missing: string[] };

/** "act_1234" and "1234" both mean ad account 1234. */
export function normalizeAdAccountId(raw: string): string {
  return raw.trim().replace(/^act_/i, "");
}

export function resolveMetaAdSpendConfig(input: { adAccountId?: string | null; accessToken?: string | null }): MetaAdSpendConfig {
  const accountId = input.adAccountId ? normalizeAdAccountId(input.adAccountId) : "";
  const accessToken = input.accessToken?.trim() ?? "";
  const missing: string[] = [];
  if (!accountId) missing.push("META_AD_ACCOUNT_ID");
  if (!accessToken) missing.push("META_MARKETING_ACCESS_TOKEN");
  if (missing.length > 0) return { configured: false, missing };
  return { configured: true, accountId, accessToken };
}

/** The cron's `?days=` as a whole number of days in range, or null (use the default). */
export function parseDaysParam(raw: string | null | undefined): number | null {
  if (raw == null || raw.trim() === "") return null;
  const days = Number(raw);
  if (!Number.isInteger(days) || days < 1 || days > MAX_IMPORT_DAYS) return null;
  return days;
}

/** The days to (re)import: the last `days` calendar days in `zone`, today included. */
export function importWindow(now: Date, days: number = DEFAULT_IMPORT_DAYS, zone = "UTC"): { since: string; until: string } {
  const span = Math.min(Math.max(Math.floor(days), 1), MAX_IMPORT_DAYS);
  const until = dayInZone(now, zone);
  return { since: addDays(until, -(span - 1)), until };
}

/** First page of the Insights request: one row per ad per day. */
export function buildInsightsUrl(input: { accountId: string; accessToken: string; since: string; until: string }): string {
  const url = new URL(`https://graph.facebook.com/${META_GRAPH_VERSION}/act_${input.accountId}/insights`);
  url.searchParams.set("access_token", input.accessToken);
  url.searchParams.set("level", "ad");
  url.searchParams.set("fields", META_INSIGHTS_FIELDS.join(","));
  url.searchParams.set("time_increment", "1");
  url.searchParams.set("time_range", JSON.stringify({ since: input.since, until: input.until }));
  url.searchParams.set("limit", String(PAGE_LIMIT));
  return url.toString();
}

/** Removes the token (raw or URL-encoded) from text before it is shown or logged. */
export function redactToken(text: string, accessToken: string): string {
  if (!accessToken) return text;
  return text.split(accessToken).join("[redacted]").split(encodeURIComponent(accessToken)).join("[redacted]");
}

// ---------------------------------------------------------------------------
// Response mapping (pure — unit-tested)
// ---------------------------------------------------------------------------

/** One Insights row at level=ad with time_increment=1. Numbers arrive as strings. */
export interface MetaInsightsRow {
  account_id?: string;
  campaign_id?: string;
  campaign_name?: string;
  adset_id?: string;
  adset_name?: string;
  ad_id?: string;
  ad_name?: string;
  spend?: string | number;
  impressions?: string | number;
  clicks?: string | number;
  date_start?: string;
  date_stop?: string;
}

/** "12.34" (dollars) → 1234 cents. Null when not a non-negative number. */
export function spendToCents(spend: string | number | null | undefined): number | null {
  if (spend == null || spend === "") return 0;
  const dollars = Number(spend);
  if (!Number.isFinite(dollars) || dollars < 0) return null;
  return Math.round(dollars * 100);
}

function toCount(value: string | number | null | undefined): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : null;
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** One `analytics_ad_spend_daily` row, ready for `.values()`. */
export interface AdSpendDailyInsert {
  tenantId: string;
  platform: AdPlatform;
  date: string;
  level: "ad" | "campaign" | "manual";
  entityId: string;
  accountId: string | null;
  campaignId: string | null;
  campaignName: string | null;
  adsetId: string | null;
  adsetName: string | null;
  adId: string | null;
  adName: string | null;
  spendCents: number;
  impressions: number | null;
  clicks: number | null;
  currency: string;
  source: "api" | "manual";
  updatedAt: Date;
}

/**
 * Map Insights rows to `analytics_ad_spend_daily` rows (platform meta, level
 * ad, entity = ad id, source api). Rows without an ad id or a day, or with a
 * spend that isn't a number, are dropped rather than poisoning the run. A
 * repeated (day, ad) keeps the last copy: Postgres refuses to upsert the
 * same key twice in one statement.
 */
export function mapInsightsRows(rows: readonly MetaInsightsRow[], opts: { tenantId: string; accountId: string; syncedAt: Date }): AdSpendDailyInsert[] {
  const byKey = new Map<string, AdSpendDailyInsert>();
  for (const row of rows) {
    const adId = row.ad_id?.trim();
    const date = row.date_start?.trim();
    if (!adId || !date || !DAY_PATTERN.test(date)) continue;
    const spendCents = spendToCents(row.spend);
    if (spendCents == null) continue;
    byKey.set(`${date}|${adId}`, {
      tenantId: opts.tenantId,
      platform: "meta",
      date,
      level: "ad",
      entityId: adId,
      accountId: row.account_id?.trim() || opts.accountId,
      campaignId: row.campaign_id ?? null,
      campaignName: row.campaign_name ?? null,
      adsetId: row.adset_id ?? null,
      adsetName: row.adset_name ?? null,
      adId,
      adName: row.ad_name ?? null,
      spendCents,
      impressions: toCount(row.impressions),
      clicks: toCount(row.clicks),
      currency: "USD",
      source: "api",
      updatedAt: opts.syncedAt,
    });
  }
  return [...byKey.values()];
}

/** Meta's error body is `{ error: { message, type, code } }`; fall back to raw text. */
function graphErrorMessage(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string; code?: number } };
    if (parsed.error?.message) return parsed.error.code != null ? `${parsed.error.message} (code ${parsed.error.code})` : parsed.error.message;
  } catch {
    // not JSON
  }
  return body.slice(0, 500);
}

// ---------------------------------------------------------------------------
// Insights fetch (follows paging.next)
// ---------------------------------------------------------------------------

async function fetchInsights(
  firstUrl: string,
  accessToken: string,
  maxPages: number,
  fetchFn: typeof fetch,
): Promise<{ rows: MetaInsightsRow[]; pages: number; truncated: boolean }> {
  const rows: MetaInsightsRow[] = [];
  let next: string | null = firstUrl;
  let pages = 0;
  while (next && pages < maxPages) {
    let res: Response;
    try {
      res = await fetchFn(next, { headers: { Accept: "application/json" }, cache: "no-store" });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(redactToken(`Meta insights request didn't complete: ${message}`, accessToken));
    }
    pages += 1;
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(redactToken(`Meta insights request failed (${res.status}): ${graphErrorMessage(body)}`, accessToken));
    }
    const json = (await res.json()) as { data?: MetaInsightsRow[]; paging?: { next?: string } };
    rows.push(...(json.data ?? []));
    next = json.paging?.next ?? null;
  }
  return { rows, pages, truncated: next != null };
}

// ---------------------------------------------------------------------------
// Import orchestration
// ---------------------------------------------------------------------------

export type MetaAdSpendImportSummary =
  | { status: "skipped"; reason: "not_configured"; missing: string[]; message: string }
  | {
      status: "ok";
      since: string;
      until: string;
      pages: number;
      rowsFetched: number;
      rowsUpserted: number;
      /** Rows in the window Meta no longer reports (spend corrected away). */
      staleRowsRemoved: number;
      /** True when the page cap stopped paging early; stale rows are kept then. */
      truncated: boolean;
      spendCents: number;
      durationMs: number;
    };

/**
 * Import one tenant's Meta spend for the last `days` days (default 7).
 * Idempotent: re-running replaces the same rows. Pass `now`/`fetchFn`/
 * `maxPages` only from tests — never to point this at anything but Meta's
 * real Graph API in a real run.
 */
export async function runMetaAdSpendImport(
  db: AnalyticsDb,
  tenantId: string,
  options: {
    adAccountId?: string | null;
    accessToken?: string | null;
    days?: number | null;
    zone?: string;
    tables?: SpendTables;
    now?: Date;
    fetchFn?: typeof fetch;
    /** Page cap override (tests). */
    maxPages?: number;
  } = {},
): Promise<MetaAdSpendImportSummary> {
  const config = resolveMetaAdSpendConfig({ adAccountId: options.adAccountId, accessToken: options.accessToken });
  if (!config.configured) {
    return {
      status: "skipped",
      reason: "not_configured",
      missing: config.missing,
      message: `Meta ad spend import is off: set ${config.missing.join(" and ")} in the hosting env to turn it on.`,
    };
  }
  const tables = options.tables ?? analyticsTables;
  const t = tables.adSpendDaily;
  const startedMs = Date.now();
  const now = options.now ?? new Date();
  const zone = options.zone ?? "UTC";
  const { since, until } = importWindow(now, options.days ?? DEFAULT_IMPORT_DAYS, zone);

  const fetched = await fetchInsights(
    buildInsightsUrl({ accountId: config.accountId, accessToken: config.accessToken, since, until }),
    config.accessToken,
    options.maxPages ?? DEFAULT_MAX_PAGES,
    options.fetchFn ?? fetch,
  );

  // One timestamp for every row this run writes: rows in the window still
  // carrying an older one weren't in Meta's answer, so they're stale.
  const syncedAt = new Date(now.getTime());
  const rows = mapInsightsRows(fetched.rows, { tenantId, accountId: config.accountId, syncedAt });

  for (let i = 0; i < rows.length; i += UPSERT_CHUNK_SIZE) {
    await db
      .insert(t)
      .values(rows.slice(i, i + UPSERT_CHUNK_SIZE))
      .onConflictDoUpdate({
        target: [t.tenantId, t.platform, t.date, t.level, t.entityId],
        set: {
          accountId: sql`excluded.account_id`,
          campaignId: sql`excluded.campaign_id`,
          campaignName: sql`excluded.campaign_name`,
          adsetId: sql`excluded.adset_id`,
          adsetName: sql`excluded.adset_name`,
          adId: sql`excluded.ad_id`,
          adName: sql`excluded.ad_name`,
          spendCents: sql`excluded.spend_cents`,
          impressions: sql`excluded.impressions`,
          clicks: sql`excluded.clicks`,
          source: sql`excluded.source`,
          updatedAt: sql`excluded.updated_at`,
        },
      });
  }

  // Only after a complete read: a truncated one can't tell stale from unread.
  let staleRowsRemoved = 0;
  if (!fetched.truncated) {
    const removed = await db
      .delete(t)
      .where(and(eq(t.tenantId, tenantId), eq(t.platform, "meta"), eq(t.level, "ad"), eq(t.source, "api"), gte(t.date, since), lte(t.date, until), lt(t.updatedAt, syncedAt)))
      .returning({ id: t.id });
    staleRowsRemoved = removed.length;
  }

  return {
    status: "ok",
    since,
    until,
    pages: fetched.pages,
    rowsFetched: fetched.rows.length,
    rowsUpserted: rows.length,
    staleRowsRemoved,
    truncated: fetched.truncated,
    spendCents: rows.reduce((sum, r) => sum + r.spendCents, 0),
    durationMs: Date.now() - startedMs,
  };
}

// ---------------------------------------------------------------------------
// LinkedIn ad spend import (0.10, w+linkedin)
// ---------------------------------------------------------------------------

/**
 * NEEDS TWO ENV VARS, both optional: LINKEDIN_AD_ACCOUNT_ID (the plain
 * numeric id Campaign Manager shows, no "urn:li:sponsoredAccount:" wrapper)
 * and LINKEDIN_MARKETING_ACCESS_TOKEN (a token scoped `r_ads_reporting`, plus
 * `r_ads` so the import can read campaign and creative names, 0.10.1).
 * With either unset the import does nothing and says so, same contract as
 * Meta's own import above.
 *
 * LinkedIn must approve the app for Advertising API access (the
 * `r_ads_reporting` reporting scope) before this works — a review LinkedIn's
 * own developer docs don't give a fixed timeline for, and which several
 * third-party integration guides describe as commonly taking longer than
 * Meta's or TikTok's own app review. Manual monthly entry
 * (`recordManualAdSpend`, below) covers the gap until it's approved.
 */
export type LinkedInAdSpendConfig = { configured: true; accountId: string; accessToken: string } | { configured: false; missing: string[] };

export function resolveLinkedInAdSpendConfig(input: { adAccountId?: string | null; accessToken?: string | null }): LinkedInAdSpendConfig {
  const accountId = input.adAccountId?.trim() ?? "";
  const accessToken = input.accessToken?.trim() ?? "";
  const missing: string[] = [];
  if (!accountId) missing.push("LINKEDIN_AD_ACCOUNT_ID");
  if (!accessToken) missing.push("LINKEDIN_MARKETING_ACCESS_TOKEN");
  if (missing.length > 0) return { configured: false, missing };
  return { configured: true, accountId, accessToken };
}

/** "2026-12-01" -> {year:2026, month:12, day:1}, the shape LinkedIn's `dateRange` query param wants (unpadded month/day). */
function dateRangePart(day: string): string {
  const [y, m, d] = day.split("-").map((part) => Number(part));
  return `(year:${y},month:${m},day:${d})`;
}

/**
 * The Ad Analytics "Statistics Finder" request: campaign AND creative pivot
 * together, daily, for one ad account — confirmed against LinkedIn's own
 * reporting docs (up to 3 pivots; `pivotValues` then carries one URN per
 * pivot, in the order given):
 * https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads-reporting/ads-reporting
 * This endpoint doesn't support pagination (same doc) and caps a response at
 * 15,000 elements — a 7-day daily campaign+creative pull stays well under
 * that for any ordinary account; not verified against an account large
 * enough to hit it.
 */
export function buildLinkedInAnalyticsUrl(input: { accountId: string; since: string; until: string }): string {
  const url = new URL("https://api.linkedin.com/rest/adAnalytics");
  url.searchParams.set("q", "statistics");
  url.searchParams.set("pivots", "List(CAMPAIGN,CREATIVE)");
  url.searchParams.set("timeGranularity", "DAILY");
  url.searchParams.set("dateRange", `(start:${dateRangePart(input.since)},end:${dateRangePart(input.until)})`);
  url.searchParams.set("accounts", `List(urn:li:sponsoredAccount:${input.accountId})`);
  url.searchParams.set("fields", "impressions,clicks,costInLocalCurrency,dateRange,pivotValues");
  return url.toString();
}

/** One row of the Statistics Finder's response, pivoted by CAMPAIGN then CREATIVE. `costInLocalCurrency` arrives as a string, same as Meta's `spend`. */
export interface LinkedInAnalyticsRow {
  pivotValues?: readonly string[];
  impressions?: number;
  clicks?: number;
  costInLocalCurrency?: string;
  dateRange?: { start?: { year: number; month: number; day: number } };
}

/** The numeric id at the end of a LinkedIn URN ("urn:li:sponsoredCreative:12345" -> "12345"), or null. */
function linkedinUrnId(urn: string | undefined): string | null {
  const match = urn ? /:(\d+)$/.exec(urn) : null;
  return match ? (match[1] ?? null) : null;
}

function linkedinDate(parts: LinkedInAnalyticsRow["dateRange"]): string | null {
  const start = parts?.start;
  if (!start) return null;
  return `${start.year}-${String(start.month).padStart(2, "0")}-${String(start.day).padStart(2, "0")}`;
}

/** Display names for the ids an analytics pull returned: campaign id -> `name`, creative id -> `name` (a creative's name is optional, set by the advertiser). */
export interface LinkedInEntityNames {
  readonly campaigns: ReadonlyMap<string, string>;
  readonly creatives: ReadonlyMap<string, string>;
}

const NO_LINKEDIN_NAMES: LinkedInEntityNames = { campaigns: new Map(), creatives: new Map() };

/**
 * Map Statistics Finder rows to `analytics_ad_spend_daily` rows (platform
 * linkedin, level "ad" — a creative is LinkedIn's equivalent of Meta's ad —
 * source api). The analytics endpoint returns only URNs for the CAMPAIGN and
 * CREATIVE pivots, so `campaignName`/`adName` come from `names`
 * (`fetchLinkedInEntityNames`, 0.10.1), null when a name isn't known. The
 * Paid Campaigns report joins spend to visits BY NAME, so without them
 * LinkedIn spend could never meet its visits. A row missing a creative id or
 * a usable day, or whose cost isn't a number, is dropped rather than
 * poisoning the run, same as Meta's own mapping above.
 */
export function mapLinkedInAnalyticsRows(rows: readonly LinkedInAnalyticsRow[], opts: { tenantId: string; accountId: string; syncedAt: Date; names?: LinkedInEntityNames }): AdSpendDailyInsert[] {
  const names = opts.names ?? NO_LINKEDIN_NAMES;
  const byKey = new Map<string, AdSpendDailyInsert>();
  for (const row of rows) {
    const [campaignUrn, creativeUrn] = row.pivotValues ?? [];
    const creativeId = linkedinUrnId(creativeUrn);
    const date = linkedinDate(row.dateRange);
    if (!creativeId || !date || !DAY_PATTERN.test(date)) continue;
    const spendCents = spendToCents(row.costInLocalCurrency);
    if (spendCents == null) continue;
    const campaignId = linkedinUrnId(campaignUrn);
    byKey.set(`${date}|${creativeId}`, {
      tenantId: opts.tenantId,
      platform: "linkedin",
      date,
      level: "ad",
      entityId: creativeId,
      accountId: opts.accountId,
      campaignId,
      campaignName: (campaignId && names.campaigns.get(campaignId)) || null,
      adsetId: null,
      adsetName: null,
      adId: creativeId,
      adName: names.creatives.get(creativeId) || null,
      spendCents,
      impressions: toCount(row.impressions),
      clicks: toCount(row.clicks),
      // LinkedIn reports in the ad account's own currency (costInLocalCurrency);
      // this isn't read from the account, same simplification Meta's own
      // mapInsightsRows above makes — flagged here rather than fixed.
      currency: "USD",
      source: "api",
      updatedAt: opts.syncedAt,
    });
  }
  return [...byKey.values()];
}

const LINKEDIN_NAME_BATCH = 50;

function linkedinHeaders(accessToken: string, extra: Record<string, string> = {}): Record<string, string> {
  return { Authorization: `Bearer ${accessToken}`, "Linkedin-Version": LINKEDIN_MARKETING_API_VERSION, "X-Restli-Protocol-Version": "2.0.0", Accept: "application/json", ...extra };
}

/** `ids=List(...)` for a REST.li batch get; a creative's URN is percent-encoded inside it, per LinkedIn's own sample. */
export function buildLinkedInBatchUrl(input: { accountId: string; kind: "adCampaigns" | "creatives"; ids: readonly string[] }): string {
  const list = input.kind === "creatives" ? input.ids.map((id) => encodeURIComponent(`urn:li:sponsoredCreative:${id}`)) : input.ids;
  return `https://api.linkedin.com/rest/adAccounts/${input.accountId}/${input.kind}?ids=List(${list.join(",")})`;
}

/**
 * The display names behind an analytics pull's ids (0.10.1): campaigns by
 * batch get on `adCampaigns` (each result's `name`), creatives by batch get
 * on `creatives` with `X-RestLi-Method: BATCH_GET` (the optional
 * advertiser-set `name`), per LinkedIn's "Create and Manage Campaigns" and
 * "Create and Manage Creatives" docs. Both need the `r_ads` scope as well as
 * the reporting scope. A failed lookup never fails the import: the spend is
 * still stored, the names stay null, and `error` says why (shown in the
 * import summary) — not verified against a live account.
 */
export async function fetchLinkedInEntityNames(input: {
  accountId: string;
  accessToken: string;
  campaignIds: readonly string[];
  creativeIds: readonly string[];
  fetchFn?: typeof fetch;
}): Promise<LinkedInEntityNames & { error: string | null }> {
  const fetchFn = input.fetchFn ?? fetch;
  const campaigns = new Map<string, string>();
  const creatives = new Map<string, string>();
  const errors: string[] = [];
  const lookups: Array<{ kind: "adCampaigns" | "creatives"; ids: readonly string[]; into: Map<string, string> }> = [
    { kind: "adCampaigns", ids: input.campaignIds, into: campaigns },
    { kind: "creatives", ids: input.creativeIds, into: creatives },
  ];
  for (const { kind, ids, into } of lookups) {
    for (let i = 0; i < ids.length; i += LINKEDIN_NAME_BATCH) {
      const chunk = ids.slice(i, i + LINKEDIN_NAME_BATCH);
      try {
        const res = await fetchFn(buildLinkedInBatchUrl({ accountId: input.accountId, kind, ids: chunk }), {
          headers: linkedinHeaders(input.accessToken, kind === "creatives" ? { "X-RestLi-Method": "BATCH_GET" } : {}),
          cache: "no-store",
        });
        if (!res.ok) {
          errors.push(`${kind} (${res.status}): ${linkedinErrorMessage(await res.text().catch(() => ""))}`);
          continue;
        }
        const json = (await res.json()) as { results?: Record<string, { name?: unknown }> };
        for (const [key, value] of Object.entries(json.results ?? {})) {
          const id = kind === "creatives" ? linkedinUrnId(key) : key;
          if (id && typeof value?.name === "string" && value.name.trim()) into.set(id, value.name.trim());
        }
      } catch (error) {
        errors.push(`${kind}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  return { campaigns, creatives, error: errors.length > 0 ? redactToken(`LinkedIn name lookup: ${errors.join("; ")}`, input.accessToken).slice(0, 500) : null };
}

/** LinkedIn's REST.li error body is `{ message, serviceErrorCode, status }`; fall back to raw text. */
function linkedinErrorMessage(body: string): string {
  try {
    const parsed = JSON.parse(body) as { message?: string; serviceErrorCode?: number };
    if (parsed.message) return parsed.serviceErrorCode != null ? `${parsed.message} (code ${parsed.serviceErrorCode})` : parsed.message;
  } catch {
    // not JSON
  }
  return body.slice(0, 500);
}

export type LinkedInAdSpendImportSummary =
  | { status: "skipped"; reason: "not_configured"; missing: string[]; message: string }
  | {
      status: "ok";
      since: string;
      until: string;
      rowsFetched: number;
      rowsUpserted: number;
      staleRowsRemoved: number;
      spendCents: number;
      durationMs: number;
      /** Why campaign/creative names couldn't be read (0.10.1) — most often the token lacks `r_ads`. The spend is stored either way; null when every lookup answered. */
      nameLookupError: string | null;
    };

/**
 * Import one tenant's LinkedIn spend for the last `days` days (default 7),
 * campaign and creative level. Idempotent: re-running replaces the same
 * rows. Pass `now`/`fetchFn` only from tests — never to point this at
 * anything but LinkedIn's real Marketing API in a real run.
 */
export async function runLinkedInAdSpendImport(
  db: AnalyticsDb,
  tenantId: string,
  options: {
    adAccountId?: string | null;
    accessToken?: string | null;
    days?: number | null;
    zone?: string;
    tables?: SpendTables;
    now?: Date;
    fetchFn?: typeof fetch;
  } = {},
): Promise<LinkedInAdSpendImportSummary> {
  const config = resolveLinkedInAdSpendConfig({ adAccountId: options.adAccountId, accessToken: options.accessToken });
  if (!config.configured) {
    return {
      status: "skipped",
      reason: "not_configured",
      missing: config.missing,
      message: `LinkedIn ad spend import is off: set ${config.missing.join(" and ")} in the hosting env to turn it on.`,
    };
  }
  const tables = options.tables ?? analyticsTables;
  const t = tables.adSpendDaily;
  const startedMs = Date.now();
  const now = options.now ?? new Date();
  const zone = options.zone ?? "UTC";
  const { since, until } = importWindow(now, options.days ?? DEFAULT_IMPORT_DAYS, zone);
  const fetchFn = options.fetchFn ?? fetch;

  const url = buildLinkedInAnalyticsUrl({ accountId: config.accountId, since, until });
  let res: Response;
  try {
    res = await fetchFn(url, {
      headers: { Authorization: `Bearer ${config.accessToken}`, "Linkedin-Version": LINKEDIN_MARKETING_API_VERSION, "X-Restli-Protocol-Version": "2.0.0", Accept: "application/json" },
      cache: "no-store",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(redactToken(`LinkedIn ad analytics request didn't complete: ${message}`, config.accessToken));
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(redactToken(`LinkedIn ad analytics request failed (${res.status}): ${linkedinErrorMessage(body)}`, config.accessToken));
  }
  const json = (await res.json()) as { elements?: LinkedInAnalyticsRow[] };
  const elements = json.elements ?? [];

  // The analytics rows carry only ids; the report joins by name (0.10.1).
  const campaignIds = new Set<string>();
  const creativeIds = new Set<string>();
  for (const row of elements) {
    const [campaignUrn, creativeUrn] = row.pivotValues ?? [];
    const campaignId = linkedinUrnId(campaignUrn);
    const creativeId = linkedinUrnId(creativeUrn);
    if (campaignId) campaignIds.add(campaignId);
    if (creativeId) creativeIds.add(creativeId);
  }
  const names =
    campaignIds.size + creativeIds.size > 0
      ? await fetchLinkedInEntityNames({ accountId: config.accountId, accessToken: config.accessToken, campaignIds: [...campaignIds], creativeIds: [...creativeIds], fetchFn })
      : { ...NO_LINKEDIN_NAMES, error: null };

  const syncedAt = new Date(now.getTime());
  const rows = mapLinkedInAnalyticsRows(elements, { tenantId, accountId: config.accountId, syncedAt, names });

  for (let i = 0; i < rows.length; i += UPSERT_CHUNK_SIZE) {
    await db
      .insert(t)
      .values(rows.slice(i, i + UPSERT_CHUNK_SIZE))
      .onConflictDoUpdate({
        target: [t.tenantId, t.platform, t.date, t.level, t.entityId],
        set: {
          accountId: sql`excluded.account_id`,
          campaignId: sql`excluded.campaign_id`,
          // A failed name lookup keeps the name an earlier run stored.
          campaignName: sql`coalesce(excluded.campaign_name, ${t.campaignName})`,
          adId: sql`excluded.ad_id`,
          adName: sql`coalesce(excluded.ad_name, ${t.adName})`,
          spendCents: sql`excluded.spend_cents`,
          impressions: sql`excluded.impressions`,
          clicks: sql`excluded.clicks`,
          source: sql`excluded.source`,
          updatedAt: sql`excluded.updated_at`,
        },
      });
  }

  const removed = await db
    .delete(t)
    .where(and(eq(t.tenantId, tenantId), eq(t.platform, "linkedin"), eq(t.level, "ad"), eq(t.source, "api"), gte(t.date, since), lte(t.date, until), lt(t.updatedAt, syncedAt)))
    .returning({ id: t.id });

  return {
    status: "ok",
    since,
    until,
    rowsFetched: elements.length,
    rowsUpserted: rows.length,
    staleRowsRemoved: removed.length,
    spendCents: rows.reduce((sum, r) => sum + r.spendCents, 0),
    durationMs: Date.now() - startedMs,
    nameLookupError: names.error,
  };
}

// ---------------------------------------------------------------------------
// Manual entry — a platform with no import yet (TikTok, Google, Pinterest)
// ---------------------------------------------------------------------------

export interface ManualAdSpendInput {
  tenantId: string;
  platform: AdPlatform;
  /** YYYY-MM-DD. */
  date: string;
  spendCents: number;
  currency?: string;
}

/**
 * True only for a day that exists on the calendar: round-tripped through
 * `Date.UTC` and read back, so "2027-02-30" or "2027-04-31" — both matching
 * `DAY_PATTERN`'s shape — are refused rather than silently rolled forward
 * into March or May the way `Date.UTC` itself would turn them.
 */
function isRealCalendarDate(date: string): boolean {
  if (!DAY_PATTERN.test(date)) return false;
  const parts = date.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const asDate = new Date(Date.UTC(year, month - 1, day));
  return asDate.getUTCFullYear() === year && asDate.getUTCMonth() === month - 1 && asDate.getUTCDate() === day;
}

/** A hand-entered total's day is a real calendar day, and its amount isn't negative. */
export function manualAdSpendErrors(input: ManualAdSpendInput): string[] {
  const errors: string[] = [];
  if (!DAY_PATTERN.test(input.date)) errors.push("Give a date (YYYY-MM-DD).");
  else if (!isRealCalendarDate(input.date)) errors.push("That date doesn't exist on the calendar.");
  if (!Number.isFinite(input.spendCents) || input.spendCents < 0) errors.push("Spend can't be negative.");
  return errors;
}

/**
 * Record (or replace) one day's hand-entered spend for a platform with no
 * API import — level "manual", entity "" (the schema's row key, same as
 * every other level). Replaces the whole row on a second call for the same
 * day: a typo is fixed by entering the day again, not by adding to it.
 */
export async function recordManualAdSpend(db: AnalyticsDb, input: ManualAdSpendInput, options: { tables?: SpendTables; updatedBy?: string | null; now?: Date } = {}): Promise<{ ok: true } | { ok: false; errors: string[] }> {
  const errors = manualAdSpendErrors(input);
  if (errors.length > 0) return { ok: false, errors };
  const tables = options.tables ?? analyticsTables;
  const t = tables.adSpendDaily;
  const now = options.now ?? new Date();
  const row = {
    tenantId: input.tenantId,
    platform: input.platform,
    date: input.date,
    level: "manual" as const,
    entityId: "",
    spendCents: Math.round(input.spendCents),
    currency: input.currency?.trim() || "USD",
    source: "manual" as const,
    updatedAt: now,
  };
  await db
    .insert(t)
    .values(row)
    .onConflictDoUpdate({
      target: [t.tenantId, t.platform, t.date, t.level, t.entityId],
      set: { spendCents: row.spendCents, currency: row.currency, updatedAt: row.updatedAt },
    });
  return { ok: true };
}
