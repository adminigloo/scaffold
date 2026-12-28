import type { GscConfig } from "./config.js";
import { pullSearchAnalytics, type GscPullSummary } from "./search-analytics.js";
import type { SearchConsoleTables } from "./schema.js";
import type { SearchConsoleDb } from "./types.js";
import { inspectUrls, type UrlInspectionSummary } from "./url-inspection.js";

export interface SearchConsoleCronErrorInfo {
  step: "pull" | "urlInspection";
  message: string;
  stack?: string | null;
  /** "warning" for per-URL inspection failures that didn't stop the step; "error" otherwise. */
  severity: "error" | "warning";
}

export interface RunSearchConsoleCronStepOptions {
  db: SearchConsoleDb;
  tables?: SearchConsoleTables;
  /** Defaults to `getGscConfig()`. */
  config?: GscConfig;
  /** The URLs to run URL Inspection on (e.g. the app's own sitemap). A function is awaited once per run. */
  urls: string[] | (() => Promise<string[]>);
  /**
   * Skip the whole step without calling Google at all — pass your app's own
   * "is this a preview deployment" check. Defaults to `false`.
   */
  skip?: boolean;
  /**
   * Called once per failure (a thrown error from either step, or a
   * per-URL inspection error) so the app can log it however it already
   * does. Never thrown past this function.
   */
  onError?: (info: SearchConsoleCronErrorInfo) => void | Promise<void>;
}

export type SearchConsoleCronStepResult =
  | { skipped: true }
  | {
      skipped?: false;
      pull: GscPullSummary | { error: string };
      urlStatus: UrlInspectionSummary | { error: string };
    };

/**
 * The two Search Console steps (the daily Search Analytics pull and URL
 * Inspection), meant to run as one step of an app's own existing cron —
 * isolated so a Google-side failure never breaks whatever else that cron
 * does. Never throws: each step's failure is caught and reported through
 * `onError`, then returned as `{ error }` instead of thrown.
 */
export async function runSearchConsoleCronStep(
  options: RunSearchConsoleCronStepOptions,
): Promise<SearchConsoleCronStepResult> {
  if (options.skip) return { skipped: true };

  let pull: GscPullSummary | { error: string };
  try {
    pull = await pullSearchAnalytics({ db: options.db, tables: options.tables, config: options.config });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await options.onError?.({
      step: "pull",
      message,
      stack: error instanceof Error ? error.stack : null,
      severity: "error",
    });
    pull = { error: message };
  }

  let urlStatus: UrlInspectionSummary | { error: string };
  try {
    const urls = typeof options.urls === "function" ? await options.urls() : options.urls;
    urlStatus = await inspectUrls({ db: options.db, tables: options.tables, config: options.config, urls });
    if ("errors" in urlStatus && urlStatus.errors.length > 0) {
      await options.onError?.({
        step: "urlInspection",
        message: `${urlStatus.errors.length} URL(s) failed inspection: ${urlStatus.errors.slice(0, 3).join("; ")}`,
        severity: "warning",
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await options.onError?.({
      step: "urlInspection",
      message,
      stack: error instanceof Error ? error.stack : null,
      severity: "error",
    });
    urlStatus = { error: message };
  }

  return { pull, urlStatus };
}
