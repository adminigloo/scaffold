import { useState, type ReactElement, type ReactNode } from "react";
import type {
  PagesOnGoogleRow,
  RankCheckComparisonRow,
  SearchPerformanceDay,
  SearchPerformancePageRow,
  SearchPerformanceQueryRow,
  SearchPerformanceTotals,
} from "./wire.js";

/**
 * THE REPORT'S OTHER PIECES (0.4), on the `./ui` entry beside `<SearchCheck>`:
 * a rank-check history table, a "pages on Google" counter, a search-
 * performance chart with sparklines, a plain-text "Copy report" button and a
 * layout shell to compose a section around each one.
 *
 * Every component here takes PLAIN DATA — typed, already queried — and
 * fetches nothing itself. None of them knows what a tenant is, what the
 * transport looks like, or how the host talks to its database or to
 * `@adminigloo/search-console`; that stays the host's job, the same split
 * `<SearchCheck>` keeps from its transport. Extracted from the bespoke
 * components a glass company's admin built by hand (rank checks, pages on
 * Google, search performance, copy report), so the next app gets the same
 * panels without porting the JSX again.
 */

const REPORT_STYLE_ID = "aisc-report-styles";
const REPORT_CSS = `
.aisc { --aisc-surface:#fff; --aisc-surface-2:#f5f7f9; --aisc-ink:#0e161c; --aisc-muted:#55636f; --aisc-line:#e1e7ec; --aisc-accent:#0f766e;
  --aisc-good:#1b7a43; --aisc-good-soft:#dcf1e4; --aisc-warn:#8a5a00; --aisc-warn-soft:#fbefd5; --aisc-bad:#b3261e; --aisc-bad-soft:#f9e0dd;
  color: var(--aisc-ink); display:flex; flex-direction:column; gap:16px; min-width:0; font-size:14px; line-height:1.5; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .aisc { --aisc-surface:#161d23; --aisc-surface-2:#0f1418; --aisc-ink:#e8edf1; --aisc-muted:#93a2ae;
  --aisc-line:#29343d; --aisc-accent:#45c4ad; --aisc-good:#5fd08f; --aisc-good-soft:#12301f; --aisc-warn:#e2b553; --aisc-warn-soft:#332608; --aisc-bad:#f08a80; --aisc-bad-soft:#3a1512; } }
:root[data-theme="dark"] .aisc { --aisc-surface:#161d23; --aisc-surface-2:#0f1418; --aisc-ink:#e8edf1; --aisc-muted:#93a2ae;
  --aisc-line:#29343d; --aisc-accent:#45c4ad; --aisc-good:#5fd08f; --aisc-good-soft:#12301f; --aisc-warn:#e2b553; --aisc-warn-soft:#332608; --aisc-bad:#f08a80; --aisc-bad-soft:#3a1512; }
.aisc-panel { background: var(--aisc-surface); border:1px solid var(--aisc-line); border-radius:14px; padding:16px; min-width:0; }
.aisc-scroll { overflow-x:auto; }
.aisc-sub { color: var(--aisc-muted); margin:2px 0 0; }
.aisc-button { font:inherit; font-weight:600; min-height:44px; padding:8px 16px; border-radius:10px; border:1px solid var(--aisc-accent); background: var(--aisc-accent); color:#fff; cursor:pointer; }
.aisc-button[disabled] { opacity:.6; cursor:default; }
.aisc-button-outline { font:inherit; font-weight:600; min-height:44px; padding:8px 16px; border-radius:10px; border:1px solid var(--aisc-line); background: var(--aisc-surface); color: var(--aisc-ink); cursor:pointer; display:inline-flex; align-items:center; gap:8px; }
.aisc-button-outline[disabled] { opacity:.6; cursor:default; }
.aisc-button:focus-visible, .aisc-button-outline:focus-visible { outline:2px solid var(--aisc-accent); outline-offset:2px; }
.aisc-notice { background: var(--aisc-warn-soft); color: var(--aisc-warn); border-radius:10px; padding:10px 12px; }
.aisc-history td, .aisc-history th { text-align:left; padding:8px 6px; border-bottom:1px solid var(--aisc-line); }
.aisc-history { width:100%; border-collapse:collapse; font-size:13px; }
.aisc-pill { font-size:12px; font-weight:700; border-radius:999px; padding:2px 8px; }
.aisc-pill-pass { background: var(--aisc-good-soft); color: var(--aisc-good); }
.aisc-pill-fail { background: var(--aisc-bad-soft); color: var(--aisc-bad); }
.aisc-pill-partial { background: var(--aisc-warn-soft); color: var(--aisc-warn); }
.aisc-pill-neutral { background: var(--aisc-surface-2); color: var(--aisc-muted); }
.aisc-report-header { display:flex; flex-wrap:wrap; gap:10px 16px; align-items:flex-end; justify-content:space-between; }
.aisc-report-title { font-size:22px; font-weight:700; margin:0; }
.aisc-report-lead { color: var(--aisc-muted); margin:4px 0 0; max-width:60ch; }
.aisc-report-headline { font-weight:600; margin:4px 0 0; }
.aisc-report-controls { display:flex; flex-wrap:wrap; gap:10px; align-items:center; }
.aisc-report-section { display:flex; flex-direction:column; gap:12px; }
.aisc-section-title { font-size:17px; font-weight:700; margin:0; }
.aisc-counter-row { display:flex; flex-wrap:wrap; gap:10px 16px; align-items:center; justify-content:space-between; }
.aisc-counter { font-weight:600; color: var(--aisc-ink); }
.aisc-stat-grid { display:grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap:12px; }
.aisc-stat-card { background: var(--aisc-surface-2); border-radius:12px; padding:12px; min-width:0; }
.aisc-stat-label { color: var(--aisc-muted); font-size:13px; margin:0; }
.aisc-stat-value { font-size:26px; font-weight:700; margin:4px 0 0; }
.aisc-stat-delta { font-size:12px; display:block; margin-top:2px; }
.aisc-delta-up { color: var(--aisc-good); }
.aisc-delta-down { color: var(--aisc-bad); }
.aisc-delta-flat { color: var(--aisc-muted); }
.aisc-sparkline-wrap { margin-top:8px; }
.aisc-copy-fallback textarea { width:100%; min-height:160px; font-family:ui-monospace,monospace; font-size:12px; border:1px solid var(--aisc-line); border-radius:10px; padding:10px; background: var(--aisc-surface); color: var(--aisc-ink); }
`;

function useReportStyles(): void {
  if (typeof document !== "undefined" && !document.getElementById(REPORT_STYLE_ID)) {
    const style = document.createElement("style");
    style.id = REPORT_STYLE_ID;
    style.textContent = REPORT_CSS;
    document.head.appendChild(style);
  }
}

// ---------------------------------------------------------------------------
// Report layout shell
// ---------------------------------------------------------------------------

export interface ReportLayoutProps {
  title: string;
  lead?: ReactNode;
  /** A one-line proof, shown under the lead: "Pages on Google: 9 of 10 · Name searches at #1: 7 of 8". */
  headline?: ReactNode;
  /** The range picker, "Copy report", and anything else that belongs beside the title. */
  controls?: ReactNode;
  children: ReactNode;
}

/** The report's header (title, lead, headline proof line, controls) wrapped around its sections. */
export function ReportLayout(props: ReportLayoutProps): ReactElement {
  useReportStyles();
  return (
    <div className="aisc">
      <div className="aisc-report-header">
        <div style={{ minWidth: 0 }}>
          <h1 className="aisc-report-title">{props.title}</h1>
          {props.lead ? <p className="aisc-report-lead">{props.lead}</p> : null}
          {props.headline ? <p className="aisc-report-headline">{props.headline}</p> : null}
        </div>
        {props.controls ? <div className="aisc-report-controls">{props.controls}</div> : null}
      </div>
      {props.children}
    </div>
  );
}

export interface ReportSectionProps {
  /** Used for the heading's id and the section's `aria-labelledby`. */
  id: string;
  title: string;
  lead?: ReactNode;
  children: ReactNode;
}

/** One named section of the report — a heading with an optional lead sentence, then its content. */
export function ReportSection(props: ReportSectionProps): ReactElement {
  useReportStyles();
  return (
    <section aria-labelledby={props.id} className="aisc-report-section">
      <div>
        <h2 id={props.id} className="aisc-section-title">
          {props.title}
        </h2>
        {props.lead ? <p className="aisc-sub">{props.lead}</p> : null}
      </div>
      {props.children}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Rank-check history
// ---------------------------------------------------------------------------

/**
 * Positions as numbers, dropping anything that isn't a positive integer.
 * Some drivers (Neon's HTTP driver among them) hand an `integer[]` column
 * back as an array of strings, so `positions.includes(1)` never matches —
 * this is the fix from docs/seo-playbook.md 7.3, kept here so every caller
 * of this table gets it for free instead of each porting it again.
 */
export function toRankPositions(positions: readonly (number | string)[] | null | undefined): number[] {
  return (positions ?? []).map((p) => Number(p)).filter((p) => Number.isInteger(p) && p > 0);
}

/** "#1, #3", "not in top 10" (checked, empty), or "not checked" (null). */
export function formatRankPositions(positions: readonly (number | string)[] | null): string {
  if (positions === null) return "not checked";
  const nums = toRankPositions(positions);
  if (nums.length === 0) return "not in top 10";
  return `#${nums.join(", #")}`;
}

export interface RankCheckHistoryProps {
  rows: readonly RankCheckComparisonRow[];
  /** The baseline sweep's date, in the host's own words: "Dec 2". Shown in the "before" column headers. */
  beforeLabel: string;
  /** Each distinct way a check was measured, oldest first — shown as a note under the table. */
  methodNotes?: readonly { readonly day: string; readonly method: string }[];
}

/**
 * Real, dated rank-position measurements, Google vs Bing, baseline vs
 * latest — the proof that a rank-check claim names two dated reads rather
 * than a memory (docs/seo-playbook.md 7.6).
 */
export function RankCheckHistory(props: RankCheckHistoryProps): ReactElement {
  useReportStyles();
  const { rows, beforeLabel, methodNotes } = props;
  return (
    <div className="aisc">
      {rows.length === 0 ? (
        <p className="aisc-sub">No rank checks recorded yet.</p>
      ) : (
        <div className="aisc-panel aisc-scroll">
          <table className="aisc-history">
            <thead>
              <tr>
                <th scope="col">Query</th>
                <th scope="col">Google before ({beforeLabel})</th>
                <th scope="col">Google now</th>
                <th scope="col">Bing before ({beforeLabel})</th>
                <th scope="col">Bing now</th>
                <th scope="col">Last checked</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.query}>
                  <td>{r.query}</td>
                  <td>{formatRankPositions(r.googleBefore)}</td>
                  <td>{formatRankPositions(r.googleAfter)}</td>
                  <td>{formatRankPositions(r.bingBefore)}</td>
                  <td>{formatRankPositions(r.bingAfter)}</td>
                  <td>{new Date(r.latestCheckedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {methodNotes && methodNotes.length > 0 ? (
        <div className="aisc-panel">
          <strong>How these were measured</strong>
          <ul className="aisc-evidence" style={{ marginTop: 8 }}>
            {methodNotes.map((m) => (
              <li key={m.day + m.method}>
                {m.day}: {m.method}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pages on Google
// ---------------------------------------------------------------------------

const VERDICT_WORDS: Readonly<Record<string, string>> = {
  PASS: "On Google",
  NEUTRAL: "Not on Google",
  FAIL: "Blocked from Google",
  PARTIAL: "Partly on Google",
};

/** Google's URL Inspection verdict, in plain words; "Not checked yet" for null or an unknown value it hasn't seen. */
export function pagesOnGoogleVerdictWord(verdict: string | null): string {
  if (!verdict) return "Not checked yet";
  return VERDICT_WORDS[verdict] ?? verdict;
}

/** The pill tone for a verdict — used for both the CSS class suffix and as a plain tag name. */
export function pagesOnGoogleVerdictTone(verdict: string | null): "pass" | "fail" | "partial" | "neutral" {
  if (verdict === "PASS") return "pass";
  if (verdict === "FAIL") return "fail";
  if (verdict === "PARTIAL") return "partial";
  return "neutral";
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export interface PagesOnGoogleCounterProps {
  rows: readonly PagesOnGoogleRow[];
  /** Shown instead of the table — Search Console isn't connected yet. */
  notConnected?: ReactNode;
  /** The host's own "ask Google now" call. Omit to leave the button out entirely. */
  onRefreshNow?: () => void;
  refreshing?: boolean;
  /** A line about what the last refresh found, e.g. "Google answered. 2 of 10 pages on Google." */
  refreshNote?: ReactNode;
}

/**
 * "N of M pages on Google": the direct answer to "is this site on Google
 * now", from Google's own URL Inspection API rather than a guess — counted
 * straight off each row's `verdict`, never by reading a page's own markup.
 */
export function PagesOnGoogleCounter(props: PagesOnGoogleCounterProps): ReactElement {
  useReportStyles();
  const { rows, notConnected, onRefreshNow, refreshing, refreshNote } = props;
  if (notConnected) {
    return <div className="aisc">{notConnected}</div>;
  }
  const onGoogle = rows.filter((r) => r.verdict === "PASS").length;
  return (
    <div className="aisc">
      <div className="aisc-counter-row">
        <p className="aisc-counter">
          {onGoogle} of {rows.length} pages on Google
        </p>
        {onRefreshNow ? (
          <button type="button" className="aisc-button-outline" onClick={onRefreshNow} disabled={refreshing}>
            {refreshing ? "Asking Google…" : "Refresh from Google now"}
          </button>
        ) : null}
      </div>
      {refreshNote ? (
        <p role="status" className="aisc-sub">
          {refreshNote}
        </p>
      ) : null}
      {rows.length === 0 ? (
        <p className="aisc-sub">No pages checked yet.</p>
      ) : (
        <div className="aisc-panel aisc-scroll">
          <table className="aisc-history">
            <thead>
              <tr>
                <th scope="col">Page</th>
                <th scope="col">Google says</th>
                <th scope="col">Last crawled</th>
                <th scope="col">Checked at</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.url}>
                  <td style={{ overflowWrap: "anywhere" }}>{r.url}</td>
                  <td>
                    <span className={`aisc-pill aisc-pill-${pagesOnGoogleVerdictTone(r.verdict)}`}>{pagesOnGoogleVerdictWord(r.verdict)}</span>
                  </td>
                  <td>{formatDate(r.lastCrawlTime)}</td>
                  <td>{formatDateTime(r.checkedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Search performance (sparklines)
// ---------------------------------------------------------------------------

export interface SparklineProps {
  values: readonly number[];
  /** A CSS color; defaults to the theme's accent so it matches the rest of the report. */
  color?: string;
  /** What this is a trend of, read by a screen reader: "Clicks, last 28 days". */
  label: string;
}

/** A small inline trend line — no chart library, one series, one hue. */
export function Sparkline(props: SparklineProps): ReactElement {
  const { values, label } = props;
  const color = props.color ?? "var(--aisc-accent)";
  const width = 160;
  const height = 36;
  const pad = 2;

  if (values.length < 2) {
    return <p className="aisc-sub">Not enough days yet for a trend line.</p>;
  }

  const max = Math.max(...values, 0);
  const min = Math.min(...values, 0);
  const range = max - min || 1;
  const stepX = (width - pad * 2) / (values.length - 1);
  const points = values.map((v, i) => {
    const x = pad + i * stepX;
    const y = pad + (height - pad * 2) * (1 - (v - min) / range);
    return [x, y] as const;
  });
  const linePath = points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const last = points[points.length - 1]!;
  const first = points[0]!;
  const areaPath = `${linePath} L${last[0].toFixed(1)},${height - pad} L${first[0].toFixed(1)},${height - pad} Z`;

  const firstValue = values[0]!;
  const lastValue = values[values.length - 1]!;
  const direction = lastValue > firstValue ? "up" : lastValue < firstValue ? "down" : "flat";
  const summary = `${label}: trended ${direction} over this period, from ${Math.round(firstValue)} to ${Math.round(lastValue)}.`;

  return (
    <div className="aisc-sparkline-wrap">
      <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={summary} style={{ overflow: "visible" }}>
        <path d={areaPath} fill={color} opacity={0.12} />
        <path d={linePath} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={last[0]} cy={last[1]} r={2.5} fill={color} />
      </svg>
      <p style={{ position: "absolute", left: -9999 }}>{summary}</p>
    </div>
  );
}

/** Percent change of `current` over `previous`; null when there's no prior period to compare (0 or negative). */
export function searchPerformancePctChange(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return ((current - previous) / previous) * 100;
}

function DeltaNote({ pct }: { pct: number | null }): ReactElement {
  if (pct === null) return <span className="aisc-stat-delta aisc-delta-flat">No prior period to compare</span>;
  const rounded = Math.round(pct);
  const tone = rounded > 0 ? "aisc-delta-up" : rounded < 0 ? "aisc-delta-down" : "aisc-delta-flat";
  const sign = rounded > 0 ? "+" : "";
  return (
    <span className={`aisc-stat-delta ${tone}`}>
      {sign}
      {rounded}% vs previous period
    </span>
  );
}

const fmtNum = (n: number) => n.toLocaleString("en-US");
const fmtCtr = (fraction: number) => `${(fraction * 100).toFixed(1)}%`;
const fmtPosition = (p: number) => p.toFixed(1);

export interface SearchPerformanceChartProps {
  /** The current window's daily rows and totals. */
  current: { totals: SearchPerformanceTotals; rows: readonly SearchPerformanceDay[] };
  /** The window before that, for the percent-change note; null when there's no prior period yet. */
  previous: { totals: SearchPerformanceTotals } | null;
  /** How many days each window covers — pass `GSC_WINDOW_DAYS` from `@adminigloo/search-console`, never a number typed by hand here. */
  windowDays: number;
  topQueries?: readonly SearchPerformanceQueryRow[];
  topPages?: readonly SearchPerformancePageRow[];
  /** Shown instead of the charts — Search Console isn't connected yet. */
  notConnected?: ReactNode;
  /** A line about how fresh the data is, e.g. "Data through Dec 5 · Search Console data can lag a few days." */
  freshness?: ReactNode;
}

/**
 * Clicks, impressions, CTR and average position over the current-vs-
 * previous comparison window `@adminigloo/search-console`'s
 * `gscComparisonRanges` defines, each with its own sparkline (never a
 * dual-axis chart: two measures of different scale get two charts), plus
 * top queries and top pages.
 */
export function SearchPerformanceChart(props: SearchPerformanceChartProps): ReactElement {
  useReportStyles();
  const { current, previous, windowDays, topQueries, topPages, notConnected, freshness } = props;
  if (notConnected) {
    return <div className="aisc">{notConnected}</div>;
  }
  const clicksSeries = current.rows.map((r) => r.clicks);
  const impressionsSeries = current.rows.map((r) => r.impressions);
  const weightedPosition =
    current.totals.impressions > 0
      ? current.rows.reduce((sum, r) => sum + r.position * r.impressions, 0) / current.totals.impressions
      : null;

  return (
    <div className="aisc">
      <p className="aisc-sub">Last {windowDays} days vs the {windowDays} before that</p>
      <div className="aisc-stat-grid">
        <div className="aisc-stat-card">
          <p className="aisc-stat-label">Clicks</p>
          <p className="aisc-stat-value">{fmtNum(current.totals.clicks)}</p>
          <DeltaNote pct={previous ? searchPerformancePctChange(current.totals.clicks, previous.totals.clicks) : null} />
          <Sparkline values={clicksSeries} label={`Clicks, last ${windowDays} days`} />
        </div>
        <div className="aisc-stat-card">
          <p className="aisc-stat-label">Impressions</p>
          <p className="aisc-stat-value">{fmtNum(current.totals.impressions)}</p>
          <DeltaNote pct={previous ? searchPerformancePctChange(current.totals.impressions, previous.totals.impressions) : null} />
          <Sparkline values={impressionsSeries} label={`Impressions, last ${windowDays} days`} />
        </div>
        <div className="aisc-stat-card">
          <p className="aisc-stat-label">Average position</p>
          <p className="aisc-stat-value">{weightedPosition === null ? "—" : fmtPosition(weightedPosition)}</p>
          <span className="aisc-stat-delta aisc-delta-flat">Impressions-weighted</span>
        </div>
        <div className="aisc-stat-card">
          <p className="aisc-stat-label">CTR</p>
          <p className="aisc-stat-value">{fmtCtr(current.totals.ctr)}</p>
          <DeltaNote pct={previous ? searchPerformancePctChange(current.totals.ctr, previous.totals.ctr) : null} />
        </div>
      </div>

      {current.rows.length === 0 ? <p className="aisc-sub">No Search Console rows yet for this range. Search Console data can lag a few days.</p> : null}

      {topQueries || topPages ? (
        <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
          {topQueries ? (
            <div>
              <strong>Top queries</strong>
              {topQueries.length === 0 ? (
                <p className="aisc-sub">No queries in this range yet.</p>
              ) : (
                <div className="aisc-panel aisc-scroll" style={{ marginTop: 8 }}>
                  <table className="aisc-history">
                    <thead>
                      <tr>
                        <th scope="col">Query</th>
                        <th scope="col">Clicks</th>
                        <th scope="col">Impr.</th>
                        <th scope="col">CTR</th>
                        <th scope="col">Pos.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {topQueries.map((r) => (
                        <tr key={r.query}>
                          <td>{r.query}</td>
                          <td>{fmtNum(r.clicks)}</td>
                          <td>{fmtNum(r.impressions)}</td>
                          <td>{fmtCtr(r.ctr)}</td>
                          <td>{fmtPosition(r.position)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}
          {topPages ? (
            <div>
              <strong>Top pages</strong>
              {topPages.length === 0 ? (
                <p className="aisc-sub">No pages in this range yet.</p>
              ) : (
                <div className="aisc-panel aisc-scroll" style={{ marginTop: 8 }}>
                  <table className="aisc-history">
                    <thead>
                      <tr>
                        <th scope="col">Page</th>
                        <th scope="col">Clicks</th>
                        <th scope="col">Impr.</th>
                        <th scope="col">CTR</th>
                        <th scope="col">Pos.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {topPages.map((r) => (
                        <tr key={r.page}>
                          <td style={{ overflowWrap: "anywhere" }}>{r.page}</td>
                          <td>{fmtNum(r.clicks)}</td>
                          <td>{fmtNum(r.impressions)}</td>
                          <td>{fmtCtr(r.ctr)}</td>
                          <td>{fmtPosition(r.position)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {freshness ? <p className="aisc-sub">{freshness}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Copy report
// ---------------------------------------------------------------------------

export interface CopyReportButtonProps {
  /** The exact plain text to put on the clipboard — built by the host from its own data. Never sent to an AI. */
  text: string;
  /** Default "Copy report". */
  label?: string;
  disabled?: boolean;
}

/**
 * Puts a plain-text report on the clipboard — no AI call, ever. When the
 * browser refuses (no Clipboard API, an insecure context, a denied
 * permission), it falls back to a selectable textarea instead of failing
 * silently.
 */
export function CopyReportButton(props: CopyReportButtonProps): ReactElement {
  useReportStyles();
  const { text, disabled } = props;
  const label = props.label ?? "Copy report";
  const [note, setNote] = useState<string | null>(null);
  const [fallback, setFallback] = useState(false);

  async function copy() {
    setNote(null);
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard) throw new Error("no clipboard API");
      await navigator.clipboard.writeText(text);
      setFallback(false);
      setNote("Copied. Paste it into an email, a text or an AI assistant.");
    } catch {
      setFallback(true);
    }
  }

  return (
    <div className="aisc" style={{ gap: 8 }}>
      <button type="button" className="aisc-button-outline" onClick={() => void copy()} disabled={disabled}>
        {label}
      </button>
      {note ? (
        <p role="status" className="aisc-sub">
          {note}
        </p>
      ) : null}
      {fallback ? (
        <div className="aisc-panel aisc-copy-fallback">
          <p className="aisc-sub" style={{ marginBottom: 8 }}>
            This browser didn&apos;t let the page copy for you. Select all of the text below and copy it.
          </p>
          <textarea readOnly value={text} rows={12} onFocus={(e) => e.currentTarget.select()} />
        </div>
      ) : null}
    </div>
  );
}
