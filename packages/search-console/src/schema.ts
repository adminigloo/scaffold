import { date, index, integer, pgTable, real, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

/**
 * The two Search Console tables, in the app's own database. No tenant
 * scoping (unlike @adminigloo/analytics or @adminigloo/seo-reports) — this
 * package is one Search Console property per app deployment, exactly as
 * the two earlier apps' own ported code already runs it.
 *
 * DEFAULT NAMES AND COLUMNS MATCH THE FIRST SOURCE APP EXACTLY (`gsc_daily`,
 * `gsc_url_status`, same column names, same types): an app already running
 * that reference code (src/server/db/schema.ts's `gscDaily`/`gscUrlStatus`)
 * can switch to this package with no migration — the tables it already has
 * are the tables this package reads and writes by default.
 *
 * `defineSearchConsoleTables({ prefix })` gives a second, independent set
 * under a prefix for an app that already has its own `gsc_daily` (the same
 * option @adminigloo/analytics offers via `defineAnalyticsTables`).
 */

/** The default (empty) prefix reproduces the two source apps' table names exactly. */
export const DEFAULT_SEARCH_CONSOLE_PREFIX = "";

/** Postgres truncates identifiers past 63 bytes, which makes drizzle-kit see a rename on every push. */
const PG_MAX_IDENTIFIER = 63;

export interface DefineSearchConsoleTablesOptions {
  /**
   * Prepended to both table names (and their indexes). Default `""` — the
   * exact names above. Lower-case letters, digits and underscores, at most
   * 32 characters; end it with `_` yourself if you want one (`"aig_"`), so
   * `gsc_daily` becomes `aig_gsc_daily`, not `aiggsc_daily`.
   */
  prefix?: string;
}

function assertValidPrefix(prefix: string): void {
  const empty = prefix.length === 0;
  const shaped = /^[a-z_][a-z0-9_]*$/.test(prefix);
  if (typeof prefix !== "string" || prefix.length > 32 || !(empty || shaped)) {
    throw new Error(
      `@adminigloo/search-console: table prefix must be empty, or lower-case letters, digits and underscores starting with a letter or underscore, at most 32 characters (got ${JSON.stringify(prefix)}).`,
    );
  }
}

/**
 * The search-console tables under `prefix`. Every table and index name is
 * built from it, the same way `defineAnalyticsTables` does.
 */
export function defineSearchConsoleTables(options: DefineSearchConsoleTablesOptions = {}) {
  const prefix = options.prefix ?? DEFAULT_SEARCH_CONSOLE_PREFIX;
  assertValidPrefix(prefix);
  const name = (suffix: string) => {
    const full = `${prefix}${suffix}`;
    if (full.length > PG_MAX_IDENTIFIER) {
      throw new Error(
        `@adminigloo/search-console: table/index name "${full}" is longer than Postgres' ${PG_MAX_IDENTIFIER}-character limit. Use a shorter prefix.`,
      );
    }
    return full;
  };

  /**
   * One row per (date, page, query) from GSC `searchanalytics.query` with
   * `dimensions: ["page", "query"]`. Populated by the daily pull
   * (`pullSearchAnalytics`/`runSearchConsoleCronStep`): delete + insert per
   * day, so re-running the same day never duplicates it (the unique index
   * is the safety net for that contract, not the primary mechanism).
   *
   * `ctr` is the API's fraction (0..1), not a percentage. `position` is the
   * average position for that page/query pair that day (1-based).
   */
  const gscDaily = pgTable(
    name("gsc_daily"),
    {
      id: serial("id").primaryKey(),
      date: date("date").notNull(),
      page: text("page").notNull(),
      query: text("query").notNull(),
      clicks: integer("clicks").notNull().default(0),
      impressions: integer("impressions").notNull().default(0),
      ctr: real("ctr").notNull().default(0),
      position: real("position").notNull().default(0),
    },
    (table) => [
      index(name("idx_gsc_daily_date")).on(table.date),
      index(name("idx_gsc_daily_page")).on(table.page),
      index(name("idx_gsc_daily_query")).on(table.query),
      uniqueIndex(name("idx_gsc_daily_date_page_query")).on(table.date, table.page, table.query),
    ],
  );

  /**
   * One row per URL from Google's URL Inspection API (`urlInspection/index:inspect`),
   * upserted by `url` (the primary key) so each URL always shows its latest
   * check, never a growing history.
   */
  const gscUrlStatus = pgTable(name("gsc_url_status"), {
    url: text("url").primaryKey(),
    verdict: text("verdict"),
    coverageState: text("coverage_state"),
    lastCrawlTime: timestamp("last_crawl_time"),
    googleCanonical: text("google_canonical"),
    checkedAt: timestamp("checked_at").defaultNow().notNull(),
  });

  return { gscDaily, gscUrlStatus };
}

/** The default-prefix tables, ready to import directly — the two source apps' exact shape. */
export const { gscDaily, gscUrlStatus } = defineSearchConsoleTables();

export type SearchConsoleTables = ReturnType<typeof defineSearchConsoleTables>;
export type GscDailyRow = typeof gscDaily.$inferSelect;
export type GscDailyInsert = typeof gscDaily.$inferInsert;
export type GscUrlStatusRow = typeof gscUrlStatus.$inferSelect;
export type GscUrlStatusInsert = typeof gscUrlStatus.$inferInsert;
