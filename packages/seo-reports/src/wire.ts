import type { CheckKind, CheckStatus, PageAudit, SeoCheck } from "./audit.js";

/**
 * WHAT THE SEARCH CHECK HANDLERS SEND (0.2), as plain JSON — read by the
 * `./ui` screen through its transport, and by a host app that draws the
 * report itself. Dates are ISO strings. Add fields, never rename them.
 */
export type SeoReportsErrorCodeWire =
  | "forbidden"
  | "not_found"
  | "invalid"
  | "limit_reached"
  | "running"
  | "closed"
  | "rate_limited"
  | "no_addresses"
  | "cross_site"
  | "internal";

export interface SeoReportsErrorWire {
  readonly error: { readonly code: SeoReportsErrorCodeWire; readonly message: string };
}

export interface SiteCheckSummaryWire {
  readonly id: string;
  /** "running", "done" or "failed" (the check broke on our side; it didn't count). */
  readonly status: "running" | "done" | "failed";
  /** "manual" or "schedule". */
  readonly trigger: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly score: number;
  readonly seoScore: number;
  readonly aeoScore: number;
  readonly pageCount: number;
  readonly passCount: number;
  readonly warnCount: number;
  readonly failCount: number;
  /** "pages" or "time" when the check stopped early; null when it read everything it found. */
  readonly stopped: string | null;
  readonly addresses: readonly string[];
}

/** One thing to do, with every place it was found. */
export interface WorkItemWire {
  /** The check's id ("page.title"). */
  readonly id: string;
  /** What to do, in plain words: "Give each page a clear title". */
  readonly todo: string;
  readonly why: string;
  /** "fail" (fix this) or "warn" (worth a look). */
  readonly status: Exclude<CheckStatus, "pass">;
  readonly kind: CheckKind;
  /** Where, and what was found there: a page's address, or null for the whole site. */
  readonly evidence: readonly { readonly page: string | null; readonly detail: string }[];
}

export interface SiteCheckWire extends SiteCheckSummaryWire {
  /** The worklist: what failed first, then what's worth a look, the most widespread first. */
  readonly worklist: readonly WorkItemWire[];
  /** What passed everywhere, as plain to-dos already done. */
  readonly done: readonly string[];
  readonly siteChecks: readonly SeoCheck[];
  readonly pages: readonly PageAudit[];
}

/**
 * WHAT THE REPORT UI'S OTHER COMPONENTS TAKE (0.4), on the `./ui` entry
 * alongside `<SearchCheck>`: `<RankCheckHistory>`, `<PagesOnGoogleCounter>`,
 * `<SearchPerformanceChart>`, `<CopyReportButton>`, `<ReportLayout>`. These
 * carry no tenant id, no transport and no fetching of their own — a host
 * app queries its own database (or `@adminigloo/search-console`) and hands
 * the result straight in. Dates are ISO strings. Add fields, never rename
 * them.
 */

/**
 * One query's rank history: the baseline sweep's top-10 positions next to
 * the latest check, Google and Bing. `null` means "not checked at that
 * point"; `[]` means "checked, not in the top 10". Positions sometimes
 * arrive as strings (a driver handing back an `integer[]` column that way —
 * see docs/seo-playbook.md 7.3); `<RankCheckHistory>` casts with `Number()`
 * before it compares or counts them, never before.
 */
export interface RankCheckComparisonRow {
  readonly query: string;
  readonly googleBefore: readonly (number | string)[] | null;
  readonly googleAfter: readonly (number | string)[] | null;
  readonly bingBefore: readonly (number | string)[] | null;
  readonly bingAfter: readonly (number | string)[] | null;
  /** When the most recent check behind `googleAfter`/`bingAfter` ran. */
  readonly latestCheckedAt: string;
  /** How the latest check was measured, e.g. "Google and Bing, signed out, hl=en&gl=us". */
  readonly method: string;
}

/**
 * One URL's Google URL Inspection result — the plain-data shape of
 * `@adminigloo/search-console`'s `UrlInspectionRow`/`GscUrlStatusRow`, dates
 * as ISO strings.
 */
export interface PagesOnGoogleRow {
  readonly url: string;
  /** Google's verdict: "PASS", "NEUTRAL", "FAIL", "PARTIAL", or null (not checked yet). */
  readonly verdict: string | null;
  readonly lastCrawlTime: string | null;
  readonly checkedAt: string;
}

/** One day's Search Console totals, for a sparkline. `ctr` is a fraction (0..1). */
export interface SearchPerformanceDay {
  readonly date: string;
  readonly clicks: number;
  readonly impressions: number;
  readonly ctr: number;
  readonly position: number;
}

/** A window's totals — current or previous 28 days. */
export interface SearchPerformanceTotals {
  readonly clicks: number;
  readonly impressions: number;
  readonly ctr: number;
  readonly position: number;
}

export interface SearchPerformanceQueryRow {
  readonly query: string;
  readonly clicks: number;
  readonly impressions: number;
  readonly ctr: number;
  readonly position: number;
}

export interface SearchPerformancePageRow {
  readonly page: string;
  readonly clicks: number;
  readonly impressions: number;
  readonly ctr: number;
  readonly position: number;
}

export interface SearchCheckOverviewWire {
  /** This company's checks, newest first. */
  readonly checks: readonly SiteCheckSummaryWire[];
  /** The newest finished check in full; null before the first. */
  readonly latest: SiteCheckWire | null;
  /** May this person press "Check now"? */
  readonly canRun: boolean;
  /** What a check reads: "Our website — greenacres.com". Empty: nothing to check yet. */
  readonly addresses: readonly string[];
  /** The same, as a sentence: "Your pages on Snowplow (app.snowplow.test/t/green-acres) and your website “Green Acres” (greenacres.com)". */
  readonly addressSentence: string;
  /** Addresses not checked yet, each with why ("We'll check this site once your visits line is working."). */
  readonly waiting: readonly string[];
  /** When the weekly check runs next (about); null when nothing checks automatically here. */
  readonly nextAutomaticAt: string | null;
  /** "Check now" presses this month and the plan's limit on them (the weekly check is free). */
  readonly month: { readonly used: number; readonly limit: number | null; readonly resetsAt: string };
  /** A sentence to show above the button (nothing to check yet, the month used up); null for none. */
  readonly notice: string | null;
}
