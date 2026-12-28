import { getGscConfig, type GscConfig } from "./config.js";
import { getGscAccessToken } from "./jwt.js";
import { gscUrlStatus as defaultGscUrlStatus, type SearchConsoleTables } from "./schema.js";
import type { SearchConsoleDb } from "./types.js";

const INSPECT_URL = "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect";

/** URLs inspected per call, so a large sitemap can't blow a cron's time budget; the rest are picked up next run. */
export const URL_INSPECTION_CAP = 25;

export type UrlInspectionRow = {
  url: string;
  verdict: string | null;
  coverageState: string | null;
  /** ISO timestamp from Google, or null. */
  lastCrawlTime: string | null;
  googleCanonical: string | null;
};

type InspectApiResponse = {
  inspectionResult?: {
    indexStatusResult?: {
      verdict?: string;
      coverageState?: string;
      lastCrawlTime?: string;
      googleCanonical?: string;
    };
  };
};

/** One URL Inspection call. Exported so its request/response shape is unit-testable on its own. */
export async function inspectUrl(
  config: Extract<GscConfig, { configured: true }>,
  accessToken: string,
  url: string,
): Promise<UrlInspectionRow> {
  const res = await fetch(INSPECT_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ inspectionUrl: url, siteUrl: config.property }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`GSC urlInspection failed (${res.status}) for ${url}: ${body.slice(0, 300)}`);
  }
  const json = (await res.json()) as InspectApiResponse;
  const result = json.inspectionResult?.indexStatusResult;
  return {
    url,
    verdict: result?.verdict ?? null,
    coverageState: result?.coverageState ?? null,
    lastCrawlTime: result?.lastCrawlTime ?? null,
    googleCanonical: result?.googleCanonical ?? null,
  };
}

function toDateOrNull(iso: string | null): Date | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export type UrlInspectionSummary =
  | { configured: false; missing: string[] }
  | {
      configured: true;
      checked: number;
      /** How many of the checked URLs came back with verdict PASS. */
      onGoogle: number;
      /** One message per URL that failed to inspect; never throws for these. */
      errors: string[];
      durationMs: number;
    };

export interface InspectUrlsOptions {
  db: SearchConsoleDb;
  /** Defaults to the default-prefix `gscUrlStatus` table (`defineSearchConsoleTables()`'s). */
  tables?: Pick<SearchConsoleTables, "gscUrlStatus">;
  /** Defaults to `getGscConfig()`. */
  config?: GscConfig;
  urls: string[];
}

/**
 * Inspects up to `URL_INSPECTION_CAP` of `options.urls` (e.g. the app's own
 * sitemap) and upserts the results into `gscUrlStatus`. A single URL's
 * failure is collected in `errors` and does not stop the rest.
 */
export async function inspectUrls(options: InspectUrlsOptions): Promise<UrlInspectionSummary> {
  const config = options.config ?? getGscConfig();
  if (!config.configured) return { configured: false, missing: config.missing };

  const table = options.tables?.gscUrlStatus ?? defaultGscUrlStatus;
  const startedMs = Date.now();
  const capped = options.urls.slice(0, URL_INSPECTION_CAP);
  const accessToken = await getGscAccessToken(config);

  const errors: string[] = [];
  let onGoogle = 0;
  for (const url of capped) {
    try {
      const row = await inspectUrl(config, accessToken, url);
      if (row.verdict === "PASS") onGoogle++;
      const checkedAt = new Date();
      await options.db
        .insert(table)
        .values({
          url: row.url,
          verdict: row.verdict,
          coverageState: row.coverageState,
          lastCrawlTime: toDateOrNull(row.lastCrawlTime),
          googleCanonical: row.googleCanonical,
          checkedAt,
        })
        .onConflictDoUpdate({
          target: table.url,
          set: {
            verdict: row.verdict,
            coverageState: row.coverageState,
            lastCrawlTime: toDateOrNull(row.lastCrawlTime),
            googleCanonical: row.googleCanonical,
            checkedAt,
          },
        });
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }

  return {
    configured: true,
    checked: capped.length,
    onGoogle,
    errors,
    durationMs: Date.now() - startedMs,
  };
}
