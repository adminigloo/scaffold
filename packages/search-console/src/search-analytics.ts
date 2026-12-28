import { eq } from "drizzle-orm";
import { getGscConfig, type GscConfig } from "./config.js";
import { getGscAccessToken } from "./jwt.js";
import { gscDaily as defaultGscDaily, type GscDailyInsert, type SearchConsoleTables } from "./schema.js";
import type { SearchConsoleDb } from "./types.js";

/** Max rows per Search Analytics page — the API's documented ceiling. */
const ROW_LIMIT = 25_000;
/** Hard cap on pages per pull so a runaway response can't blow a serverless function's time budget. */
const MAX_PAGES = 8;
const INSERT_CHUNK_SIZE = 250;

/** Shape of one row from `searchanalytics.query` with dimensions `["page", "query"]`. */
export type GscApiRow = {
  keys?: string[];
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
};

/**
 * Maps API rows to insert rows. Dimension order in `keys` matches the
 * request's `dimensions: ["page", "query"]`. Rows with missing keys or
 * non-finite metrics are dropped rather than poisoning the day.
 */
export function mapSearchAnalyticsRows(rows: GscApiRow[], date: string): GscDailyInsert[] {
  const out: GscDailyInsert[] = [];
  for (const row of rows) {
    const page = row.keys?.[0];
    const query = row.keys?.[1];
    if (!page || !query) continue;
    const clicks = Number(row.clicks ?? 0);
    const impressions = Number(row.impressions ?? 0);
    const ctr = Number(row.ctr ?? 0);
    const position = Number(row.position ?? 0);
    if (![clicks, impressions, ctr, position].every((n) => Number.isFinite(n))) continue;
    out.push({
      date,
      page,
      query,
      clicks: Math.round(clicks),
      impressions: Math.round(impressions),
      ctr,
      position,
    });
  }
  return out;
}

/** Yesterday (UTC) unless a specific day is asked for — used for backfill/repair. */
export function resolveTargetDate(date?: string | null): string {
  if (date) return date;
  const yesterday = new Date();
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  return yesterday.toISOString().slice(0, 10);
}

async function fetchSearchAnalyticsRows(property: string, accessToken: string, date: string): Promise<GscApiRow[]> {
  const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`;

  const all: GscApiRow[] = [];
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex++) {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        startDate: date,
        endDate: date,
        dimensions: ["page", "query"],
        rowLimit: ROW_LIMIT,
        startRow: pageIndex * ROW_LIMIT,
        // Include provisional (not-yet-final) data so pulling "yesterday"
        // returns rows; a later re-pull of the same day replaces them with
        // final numbers once GSC settles (2-3 days).
        dataState: "all",
        type: "web",
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`GSC searchanalytics query failed (${res.status}): ${body.slice(0, 500)}`);
    }
    const json = (await res.json()) as { rows?: GscApiRow[] };
    const rows = json.rows ?? [];
    all.push(...rows);
    if (rows.length < ROW_LIMIT) break; // last page
  }
  return all;
}

export type GscPullSummary =
  | {
      configured: false;
      /** Names of the unset env vars. */
      missing: string[];
    }
  | {
      configured: true;
      date: string;
      rowsFetched: number;
      rowsInserted: number;
      clicks: number;
      impressions: number;
      durationMs: number;
    };

export interface PullSearchAnalyticsOptions {
  db: SearchConsoleDb;
  /** Defaults to the default-prefix `gscDaily` table (`defineSearchConsoleTables()`'s). */
  tables?: Pick<SearchConsoleTables, "gscDaily">;
  /** Defaults to `getGscConfig()` (reads `GSC_SERVICE_ACCOUNT_EMAIL`/`GSC_PRIVATE_KEY`/`GSC_PROPERTY` off `process.env`). */
  config?: GscConfig;
  /** A specific day (`YYYY-MM-DD`) to backfill/repair. Defaults to yesterday (UTC). */
  date?: string | null;
}

/**
 * Pulls one day of GSC Search Analytics into `gscDaily`. Defaults to
 * yesterday (UTC); pass `date` to backfill/repair a specific day.
 * Idempotent: the day's rows are deleted and re-inserted, so re-running the
 * same day twice never duplicates it.
 */
export async function pullSearchAnalytics(options: PullSearchAnalyticsOptions): Promise<GscPullSummary> {
  const config = options.config ?? getGscConfig();
  if (!config.configured) return { configured: false, missing: config.missing };

  const table = options.tables?.gscDaily ?? defaultGscDaily;
  const startedMs = Date.now();
  const date = resolveTargetDate(options.date);

  const accessToken = await getGscAccessToken(config);
  const apiRows = await fetchSearchAnalyticsRows(config.property, accessToken, date);
  const rows = mapSearchAnalyticsRows(apiRows, date);

  // Replace the day. (Neon's HTTP driver has no interactive transactions;
  // delete + insert run sequentially — a crash between them leaves the day
  // empty, which the next run or a backfill repairs.)
  await options.db.delete(table).where(eq(table.date, date));
  for (let i = 0; i < rows.length; i += INSERT_CHUNK_SIZE) {
    await options.db.insert(table).values(rows.slice(i, i + INSERT_CHUNK_SIZE));
  }

  return {
    configured: true,
    date,
    rowsFetched: apiRows.length,
    rowsInserted: rows.length,
    clicks: rows.reduce((sum, r) => sum + (r.clicks ?? 0), 0),
    impressions: rows.reduce((sum, r) => sum + (r.impressions ?? 0), 0),
    durationMs: Date.now() - startedMs,
  };
}
