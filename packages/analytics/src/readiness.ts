import type { AnalyticsContext } from "./context.js";
import { dayInZone } from "./periods.js";
import * as reports from "./reports.js";
import { normalizePath } from "./visitor.js";
import { WEB_VITAL_LABELS, WEB_VITAL_THRESHOLDS } from "./vitals.js";

/**
 * Ready to market (0.7): the checklist an admin's SEO & AEO page shows before
 * any ad, outreach push or marketing report, from the app's own numbers. It
 * is the in-app half of the SEO playbook's phase 10; the SEO doctor checks
 * the code and the live pages.
 *
 * Every line here was found by hand in two marketing reviews (of two earlier
 * apps, December 2026): a home page real visitors waited 6.6 seconds
 * for, a third of paid orders with no source, no tagged links, Search Console
 * not connected. A review should start from a site where these are done.
 *
 * Only counted reports are read (the internal audience stays out, as in every
 * other report), so "visits are being counted" means real visitors', not the
 * team's.
 */

export type ReadinessStatus = "pass" | "fail" | "waiting" | "manual";

export interface ReadinessCheck {
  /** The SEO playbook step, "10.1". */
  step: string;
  title: string;
  status: ReadinessStatus;
  detail: string;
  /** What to do about a fail or a manual line. */
  next?: string;
  /** Only this person can do it. */
  who?: "owner" | "business-owner";
}

/** The ad IDs an app has, from its environment (`process.env.NEXT_PUBLIC_META_PIXEL_ID` …). */
export type AdTagIds = Partial<Record<"meta" | "google" | "tiktok" | "pinterest" | "linkedin", string | null | undefined>>;

export interface MarketReadinessQuery extends reports.ReportQuery {
  /** The pages ads, posts and emails send people to. Default: the three busiest entry pages. */
  landingPages?: readonly string[];
  /**
   * The app's own counts for the same days, by the conversion's name (or the
   * label it was recorded under): `{ purchase: 21, sign_up: 40 }`. Leave out
   * free, sample and test orders. Without it, the line asks for them.
   */
  expected?: Readonly<Record<string, number>>;
  /** The ad IDs set in the environment. Left out, the line is not shown. */
  adTags?: AdTagIds;
  /** Search Console (@adminigloo/search-console): connected, and when it last pulled. Left out, the line is not shown. */
  searchConsole?: { connected: boolean; lastPull?: Date | string | null } | null;
  /** Lines only the app can check: the AI citations' competitor list, an owner's sign-off. */
  extra?: readonly ReadinessCheck[];
  /** Page loads a page needs before its speed counts. Default READINESS_MIN_LOADS. */
  minSamples?: number;
  /** For tests. */
  now?: Date;
}

export interface MarketReadinessReport {
  checkedAt: string;
  /** FAIL lines. Zero means ready. */
  fails: number;
  ready: boolean;
  /** In playbook order. */
  checks: ReadinessCheck[];
}

/** Page loads a page needs before its 75th percentile means anything. */
export const READINESS_MIN_LOADS = 20;
/** The share of sales and sign-ups that must come with a visit. Visitors with Global Privacy Control are never traced, so it is not 100%. */
export const READINESS_SOURCE_SHARE = 0.8;
/** Entry pages checked for speed when the app names none. */
const SPEED_PAGES = 3;
/** Search Console's last pull may be this old. */
const SEARCH_CONSOLE_STALE_DAYS = 3;

const PLATFORM_LABELS: Record<keyof AdTagIds, string> = { meta: "Meta", google: "Google", tiktok: "TikTok", pinterest: "Pinterest", linkedin: "LinkedIn" };

const DAY_MS = 86_400_000;

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "A, B and C". */
function joined(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Whole days from one YYYY-MM-DD to another. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** "10.2" before "10.10". */
function compareSteps(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** 10.1: each landing page's speed for real visitors, from the beacon's Core Web Vitals. */
async function speedChecks(ctx: AnalyticsContext, query: MarketReadinessQuery, minSamples: number): Promise<ReadinessCheck[]> {
  const vitals = await reports.getWebVitals(ctx, query, 500);
  const named = (query.landingPages ?? []).map((path) => normalizePath(path));
  const paths = named.length > 0 ? [...new Set(named)] : vitals.byEntryPage.slice(0, SPEED_PAGES).map((row) => row.path);
  if (paths.length === 0) {
    return [
      {
        step: "10.1",
        title: "Pages load fast enough for real visitors",
        status: "waiting",
        detail: "No page-speed readings yet. The beacon sends them with every visit (vitals are on by default).",
      },
    ];
  }
  return paths.map((path): ReadinessCheck => {
    const title = `${path} loads fast enough for real visitors`;
    const metrics = vitals.byEntryPage.find((row) => row.path === path)?.metrics ?? [];
    const lcp = metrics.find((metric) => metric.metric === "LCP");
    const loads = lcp?.samples ?? 0;
    if (!lcp || lcp.p75 === null || loads < minSamples) {
      return { step: "10.1", title, status: "waiting", detail: `${loads} of the ${minSamples} page loads it needs measured so far.` };
    }
    const poor = metrics.filter((metric) => metric.metric !== "LCP" && metric.rating === "poor" && metric.samples >= minSamples);
    const slow = lcp.p75 > WEB_VITAL_THRESHOLDS.LCP.good;
    if (!slow && poor.length === 0) {
      return { step: "10.1", title, status: "pass", detail: `The largest content shows in ${seconds(lcp.p75)} or less for 3 in 4 page loads (${loads} measured).` };
    }
    const problems = [
      ...(slow ? [`the slowest quarter of page loads wait ${seconds(lcp.p75)} for the largest content (Google's line for good is 2.5 s)`] : []),
      ...poor.map((metric) => `${WEB_VITAL_LABELS[metric.metric]} is poor`),
    ];
    return {
      step: "10.1",
      title,
      status: "fail",
      detail: `${problems.join("; ")}. ${loads} page loads measured.`.replace(/^./, (first) => first.toUpperCase()),
      next: "Find what holds the page back (PageSpeed Insights' diagnostics: render-blocking scripts, an unsized or lazy hero image, a slow server answer), fix it, and send no ads to it until it is under 2.5 s (10.1).",
    };
  });
}

/** 10.2: real visitors are being counted, from the daily trend (staff left out). */
async function countingCheck(ctx: AnalyticsContext, query: MarketReadinessQuery, now: Date): Promise<ReadinessCheck> {
  const title = "Visits are being counted";
  const trend = await reports.getDailyTrend(ctx, query);
  const next = "Mount <AnalyticsBeacon> on the public pages with no consent condition: it sets no cookie, so it needs no banner click (2.5, 10.2).";
  if (trend.every((point) => point.visits === null)) {
    return { step: "10.2", title, status: "fail", detail: "Nothing has been counted yet.", next };
  }
  const counted = trend.filter((point) => (point.visits ?? 0) > 0);
  const total = counted.reduce((sum, point) => sum + (point.visits ?? 0), 0);
  const last = counted[counted.length - 1]?.date ?? null;
  if (!last) return { step: "10.2", title, status: "fail", detail: `No visit counted in these ${plural(trend.length, "day")}.`, next };
  const age = daysBetween(last, dayInZone(now, query.timeZone ?? "UTC"));
  if (age <= 1) {
    return { step: "10.2", title, status: "pass", detail: `${plural(total, "visit")} counted in these ${plural(trend.length, "day")}, the last ${age === 0 ? "today" : "yesterday"}. No banner click needed.` };
  }
  if (age <= 7) {
    return { step: "10.2", title, status: "waiting", detail: `The last counted visit was ${age} days ago. Quiet days happen; past a week, check the beacon.` };
  }
  return { step: "10.2", title, status: "fail", detail: `The last counted visit was ${age} days ago.`, next };
}

/** 10.3: the app's own sales and sign-ups against the conversions that came with a visit. */
async function conversionChecks(ctx: AnalyticsContext, query: MarketReadinessQuery): Promise<ReadinessCheck[]> {
  const expected = query.expected ?? {};
  const names = Object.keys(expected).filter((name) => name.trim() !== "");
  if (names.length === 0) {
    const overview = await reports.getOverview(ctx, query);
    const converted = overview.conversions.current;
    return [
      {
        step: "10.3",
        title: "Sales, sign-ups and leads come with the visit they came from",
        status: "manual",
        detail: `${plural(converted, "visit")} converted in these days. Pass the app's own counts (getMarketReadiness's \`expected\`) to see how many sales and sign-ups have a source.`,
        next: "Pass expected: { purchase: <paid orders>, sign_up: <new accounts> } for the same days, leaving out free and test orders (10.3).",
      },
    ];
  }
  const counts = await reports.getConversionCounts(ctx, query, names);
  return names.map((name): ReadinessCheck => {
    const title = `Every ${name} comes with the visit it came from`;
    const want = Math.max(0, Math.floor(Number(expected[name]) || 0));
    const got = counts[name] ?? 0;
    if (want === 0) return { step: "10.3", title, status: "waiting", detail: `None in these days to compare (${got} recorded).` };
    const share = got / want;
    const pct = Math.round(Math.min(share, 1) * 100);
    if (share >= READINESS_SOURCE_SHARE) {
      return { step: "10.3", title, status: "pass", detail: `${got} of ${want} came with a visit (${pct}%).` };
    }
    return {
      step: "10.3",
      title,
      status: "fail",
      detail: `${got} of ${want} came with a visit (${pct}%), so the rest can't be traced to an ad, a post or a search.`,
      next: "Call analytics.recordConversion where each one is saved, with the request's IP, user agent and headers. Visitors who send Global Privacy Control are never traced, which is why the line is 80% (10.3).",
    };
  });
}

/** 10.4: the ad IDs the app has. */
function adTagCheck(ids: AdTagIds): ReadinessCheck {
  const title = "Ad tags have their IDs";
  const set = (Object.keys(PLATFORM_LABELS) as Array<keyof AdTagIds>).filter((platform) => {
    const id = ids[platform];
    return typeof id === "string" && id.trim() !== "";
  });
  if (set.length > 0) {
    const names = joined(set.map((platform) => PLATFORM_LABELS[platform]));
    return { step: "10.4", title, status: "pass", detail: `${names} ${set.length === 1 ? "is" : "are"} set. The tags load for visitors who haven't said no.` };
  }
  return {
    step: "10.4",
    title,
    status: "manual",
    who: "owner",
    detail: "No ad ID is set, so the ad tags load nothing.",
    next: "Open the ad accounts and set NEXT_PUBLIC_META_PIXEL_ID (and Google, TikTok, Pinterest, LinkedIn as used) in the hosting provider about a month before the first ad, so the platforms have visitors to learn from (10.4).",
  };
}

/** 10.7: Search Console, as the app reports it. */
function searchConsoleCheck(state: MarketReadinessQuery["searchConsole"], now: Date): ReadinessCheck {
  const title = "Search Console is connected, and current";
  if (!state || !state.connected) {
    return {
      step: "10.7",
      title,
      status: "fail",
      who: "owner",
      detail: "Search Console is not connected, so nobody can see which searches show the site.",
      next: "Playbook 1.3 to 1.5 and 2.8: the three variables in the hosting provider, then the nightly pull (10.7).",
    };
  }
  const pulled = state.lastPull ? new Date(state.lastPull) : null;
  const age = pulled && !Number.isNaN(pulled.getTime()) ? Math.floor((now.getTime() - pulled.getTime()) / DAY_MS) : null;
  if (age === null || age > SEARCH_CONSOLE_STALE_DAYS) {
    return {
      step: "10.7",
      title,
      status: "fail",
      detail: age === null ? "Connected, but it has never pulled." : `Connected, but its last pull was ${age} days ago.`,
      next: "Check the daily job (2.9) and the Search Console variables; Google's numbers run two to three days behind, so older than that is a stopped pull (10.7).",
    };
  }
  return { step: "10.7", title, status: "pass", detail: `Connected; last pull ${age === 0 ? "today" : age === 1 ? "yesterday" : `${age} days ago`}.` };
}

/** 10.8: tagged links that brought visits. */
async function campaignCheck(ctx: AnalyticsContext, query: MarketReadinessQuery): Promise<ReadinessCheck> {
  const title = "Links you control carry campaign tags";
  const campaigns = await reports.getCampaigns(ctx, query, 5);
  if (campaigns.length > 0) {
    const shown = campaigns.slice(0, 3).map((row) => `${row.campaign} (${plural(row.visits, "visit")})`);
    return { step: "10.8", title, status: "pass", detail: `Tagged visits in these days: ${joined(shown)}${campaigns.length > 3 ? " and more" : ""}.` };
  }
  return {
    step: "10.8",
    title,
    status: "manual",
    detail: "No tagged link brought a visit in these days.",
    next: "Put utm_source, utm_medium and utm_campaign on every post, outreach email, QR code and ad before it goes out, from one list of names (10.8).",
  };
}

/**
 * The checklist, for the admin's SEO & AEO page:
 *
 *   const readiness = await analytics.getMarketReadiness({
 *     tenantId, ...lastDays(30), timeZone,
 *     landingPages: ["/", "/pricing"],
 *     expected: { purchase: paidOrders, sign_up: newAccounts },
 *     adTags: { meta: process.env.NEXT_PUBLIC_META_PIXEL_ID, google: process.env.NEXT_PUBLIC_GOOGLE_TAG_ID },
 *     searchConsole: { connected, lastPull },
 *   });
 *   <MarketReadiness report={readiness} />
 */
export async function getMarketReadiness(ctx: AnalyticsContext, query: MarketReadinessQuery): Promise<MarketReadinessReport> {
  const now = query.now ?? new Date();
  const minSamples = Math.max(1, Math.floor(query.minSamples ?? READINESS_MIN_LOADS));
  const [speed, counting, conversions, campaigns] = await Promise.all([
    speedChecks(ctx, query, minSamples),
    countingCheck(ctx, query, now),
    conversionChecks(ctx, query),
    campaignCheck(ctx, query),
  ]);
  const checks: ReadinessCheck[] = [...speed, counting, ...conversions, campaigns];
  if (query.adTags !== undefined) checks.push(adTagCheck(query.adTags));
  if (query.searchConsole !== undefined) checks.push(searchConsoleCheck(query.searchConsole, now));
  for (const line of query.extra ?? []) checks.push({ ...line });
  const ordered = checks.map((check, index) => ({ check, index })).sort((a, b) => compareSteps(a.check.step, b.check.step) || a.index - b.index);
  const fails = checks.filter((check) => check.status === "fail").length;
  return { checkedAt: now.toISOString(), fails, ready: fails === 0, checks: ordered.map(({ check }) => check) };
}
