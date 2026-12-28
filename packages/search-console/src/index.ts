/**
 * @adminigloo/search-console — Google Search Console for an app's own site,
 * kept in the app's own Postgres.
 *
 *   const searchConsole = createSearchConsole({ db });   // ./instance
 *
 * See the README. Modules: env (the three env var names + `missingEnv`,
 * import-free — also its own subpath, `@adminigloo/search-console/env`, for a
 * client component), config (resolving/validating them), jwt (the
 * service-account JWT and the OAuth token exchange — zero new dependencies),
 * search-analytics (the daily Search Analytics pull), url-inspection ("is
 * this URL actually on Google"), cron (both, isolated so a failure returns a
 * result instead of throwing), window (the report's 28-day comparison
 * ranges). Tables live in `./schema`.
 */
export * from "./env.js";

export { createGoogleJwt, getGscAccessToken, GSC_READONLY_SCOPE, GSC_TOKEN_URL } from "./jwt.js";

export { getGscConfig, normalizePrivateKey, resolveGscConfig } from "./config.js";
export type { GscConfig } from "./config.js";

export { mapSearchAnalyticsRows, pullSearchAnalytics, resolveTargetDate } from "./search-analytics.js";
export type { GscApiRow, GscPullSummary, PullSearchAnalyticsOptions } from "./search-analytics.js";

export { inspectUrl, inspectUrls, URL_INSPECTION_CAP } from "./url-inspection.js";
export type { InspectUrlsOptions, UrlInspectionRow, UrlInspectionSummary } from "./url-inspection.js";

export { runSearchConsoleCronStep } from "./cron.js";
export type {
  RunSearchConsoleCronStepOptions,
  SearchConsoleCronErrorInfo,
  SearchConsoleCronStepResult,
} from "./cron.js";

export { gscComparisonRanges, GSC_WINDOW_DAYS } from "./window.js";
export type { GscComparisonRanges } from "./window.js";

export { createSearchConsole } from "./instance.js";
export type { CreateSearchConsoleOptions, SearchConsole } from "./instance.js";

export type { SearchConsoleDb } from "./types.js";
