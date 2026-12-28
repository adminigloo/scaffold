import type { GscConfig } from "./config.js";
import { getGscConfig } from "./config.js";
import { runSearchConsoleCronStep, type RunSearchConsoleCronStepOptions, type SearchConsoleCronStepResult } from "./cron.js";
import { pullSearchAnalytics, type GscPullSummary } from "./search-analytics.js";
import { defineSearchConsoleTables, type SearchConsoleTables } from "./schema.js";
import type { SearchConsoleDb } from "./types.js";
import { inspectUrls, type UrlInspectionSummary } from "./url-inspection.js";

export interface CreateSearchConsoleOptions {
  db: SearchConsoleDb;
  /** Defaults to the default-prefix tables (`defineSearchConsoleTables()`'s). */
  tables?: SearchConsoleTables;
  /** Explicit config, for a secrets source other than `process.env`. Defaults to `getGscConfig()`. */
  config?: GscConfig;
}

export interface SearchConsole {
  /** The resolved config this instance was built with (`configured: false` names what's missing). */
  readonly config: GscConfig;
  readonly tables: SearchConsoleTables;
  /** Pulls one day of Search Analytics (defaults to yesterday, UTC). */
  pull(date?: string | null): Promise<GscPullSummary>;
  /** Runs URL Inspection on `urls` and upserts the verdicts. */
  inspectUrls(urls: string[]): Promise<UrlInspectionSummary>;
  /** Both steps, isolated — see `runSearchConsoleCronStep`. */
  runCronStep(options: Omit<RunSearchConsoleCronStepOptions, "db" | "tables" | "config">): Promise<SearchConsoleCronStepResult>;
}

/**
 * A client bound to one database and config, for the common case of calling
 * the Search Console API more than once in the same place.
 *
 *   const searchConsole = createSearchConsole({ db });            // from env
 *   const searchConsole = createSearchConsole({ db, config });    // explicit
 *
 * Every method is also available as a free function (`pullSearchAnalytics`,
 * `inspectUrls`, `runSearchConsoleCronStep`) for a one-off call, or for a
 * caller that wants the config/tables decision made at call time instead of
 * at construction time.
 */
export function createSearchConsole(options: CreateSearchConsoleOptions): SearchConsole {
  const config = options.config ?? getGscConfig();
  const tables = options.tables ?? defineSearchConsoleTables();
  return {
    config,
    tables,
    pull: (date) => pullSearchAnalytics({ db: options.db, tables, config, date }),
    inspectUrls: (urls) => inspectUrls({ db: options.db, tables, config, urls }),
    runCronStep: (stepOptions) => runSearchConsoleCronStep({ db: options.db, tables, config, ...stepOptions }),
  };
}
