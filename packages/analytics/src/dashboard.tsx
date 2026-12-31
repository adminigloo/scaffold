import { Fragment, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode } from "react";
import type { ActivityReport, CrawlerReport, Metric } from "./reports.js";
import type { PipelineHealth } from "./health.js";
import type { MarketReadinessReport, ReadinessCheck, ReadinessStatus } from "./readiness.js";
import { SOURCE_LABELS, type SourceBucket } from "./sources.js";
import { CRAWLER_KIND_LABELS, type CrawlerKind } from "./crawlers.js";
import { formatWebVital, WEB_VITAL_LABELS, WEB_VITAL_THRESHOLDS, type WebVitalSummary } from "./vitals.js";
// 0.9 (w1, w5): server-side ad conversions and admin-editable ad tag IDs.
// `./ad-tags.js` is zero-dependency (see its own file), safe to import here;
// everything from `./server-conversions.js` below is `import type`, erased
// at build, so this client bundle never needs react's absence there either.
import { AD_TAG_FIELDS, adTagFieldErrors, type AdTagField } from "./ad-tags.js";
import type { ServerConversionPlatformStatus, ServerConversionStatusRow } from "./server-conversions.js";
// 0.9 (w2): ad spend / Paid Campaigns. `./ad-platforms.js` is zero-dependency
// (safe here, same reasoning as `./ad-tags.js` above); `./reports.js`'
// report types are `import type`, erased at build.
import { AD_LINK_TAGS, AD_PLATFORMS, PLATFORM_LABELS, type AdPlatform } from "./ad-platforms.js";
import type { PaidCampaignKind, PaidCampaignReport } from "./reports.js";

/**
 * The report components — the `./dashboard` entry. Presentational and
 * controlled: they draw what the host's reports return and fetch nothing, so
 * they work under tRPC, server components passing props, or plain fetch.
 * Styling is injected and `aim-`-prefixed, the board's rule: a package class
 * name means nothing to the consumer's Tailwind build, and the components must
 * read as native in a light or dark admin whose theme they cannot know.
 */

// `aim-` (analytics metrics), not `aia-`: @adminigloo/assistant-widget already
// injects <style id="aia-styles"> with `.aia-` classes, so an admin that showed
// both got whichever mounted first and an unstyled other.
const STYLE_ID = "aim-styles";

// 0.3: the faint ink is #5a6671 (light) and #8a99a5 (dark), 4.5:1 or better on
// every surface it sits on — the panel, the second surface and the soft bar
// fills — so table headings, hints and tags read at AA (axe, in a real browser).
const CSS_TEXT = `
.aia {
  --aim-surface: #ffffff;
  --aim-surface-2: #f5f7f9;
  --aim-ink: #0e161c;
  --aim-ink-muted: #55636f;
  --aim-ink-faint: #5a6671;
  --aim-line: #e1e7ec;
  --aim-line-strong: #c3ced7;
  --aim-accent: #0f766e;
  --aim-accent-soft: #d9efec;
  --aim-ai: #6d4bd8;
  --aim-ai-soft: #ebe5fb;
  --aim-good: #1b7a43;
  --aim-good-soft: #dcf1e4;
  --aim-warn: #8a5a00;
  --aim-warn-soft: #fbefd5;
  --aim-bad: #b3261e;
  --aim-bad-soft: #f9e0dd;
  --aim-shadow: 0 1px 2px rgba(14,22,28,.06);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  color: var(--aim-ink);
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]):not(.light) .aia {
    --aim-surface: #161d23; --aim-surface-2: #0f1418; --aim-ink: #e8edf1; --aim-ink-muted: #93a2ae; --aim-ink-faint: #8a99a5;
    --aim-line: #29343d; --aim-line-strong: #3c4a55; --aim-accent: #45c4ad; --aim-accent-soft: #113029; --aim-ai: #a993f5; --aim-ai-soft: #251d45;
    --aim-good: #5fd08f; --aim-good-soft: #12301f; --aim-warn: #e2b553; --aim-warn-soft: #332608; --aim-bad: #f08a80; --aim-bad-soft: #3a1512;
    --aim-shadow: 0 1px 2px rgba(0,0,0,.4);
  }
}
:root[data-theme="dark"] .aia, .dark .aia {
  --aim-surface: #161d23; --aim-surface-2: #0f1418; --aim-ink: #e8edf1; --aim-ink-muted: #93a2ae; --aim-ink-faint: #8a99a5;
  --aim-line: #29343d; --aim-line-strong: #3c4a55; --aim-accent: #45c4ad; --aim-accent-soft: #113029; --aim-ai: #a993f5; --aim-ai-soft: #251d45;
  --aim-good: #5fd08f; --aim-good-soft: #12301f; --aim-warn: #e2b553; --aim-warn-soft: #332608; --aim-bad: #f08a80; --aim-bad-soft: #3a1512;
  --aim-shadow: 0 1px 2px rgba(0,0,0,.4);
}
.aia *, .aia *::before, .aia *::after { box-sizing: border-box; }
.aim-panel { background: var(--aim-surface); border: 1px solid var(--aim-line); border-radius: 14px; box-shadow: var(--aim-shadow); min-width: 0; }
.aim-panel-head { display: flex; align-items: flex-start; gap: 12px; padding: 14px 16px 0; }
.aim-panel-title { font-size: 13px; font-weight: 650; letter-spacing: -.005em; }
.aim-panel-sub { font-size: 12px; color: var(--aim-ink-muted); margin-top: 2px; line-height: 1.45; }
.aim-panel-actions { margin-left: auto; display: flex; gap: 6px; align-items: center; }
.aim-panel-body { padding: 12px 16px 16px; }
.aim-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }
.aim-kpi { padding: 14px 16px; }
.aim-kpi-label { font-size: 12px; color: var(--aim-ink-muted); font-weight: 550; }
.aim-kpi-value { font-size: 28px; font-weight: 680; letter-spacing: -.02em; margin-top: 4px; font-variant-numeric: tabular-nums; line-height: 1.1; }
.aim-kpi-foot { display: flex; align-items: center; gap: 6px; margin-top: 8px; font-size: 11.5px; color: var(--aim-ink-faint); min-height: 18px; flex-wrap: wrap; }
.aim-delta { font-weight: 650; font-variant-numeric: tabular-nums; padding: 1px 6px; border-radius: 999px; font-size: 11px; }
.aim-delta-up { color: var(--aim-good); background: var(--aim-good-soft); }
.aim-delta-down { color: var(--aim-bad); background: var(--aim-bad-soft); }
.aim-delta-flat { color: var(--aim-ink-muted); background: var(--aim-surface-2); }
.aim-tag { font-size: 10.5px; font-weight: 600; padding: 1px 6px; border-radius: 999px; border: 1px solid var(--aim-line); color: var(--aim-ink-muted); white-space: nowrap; }
.aim-tag-ai { color: var(--aim-ai); background: var(--aim-ai-soft); border-color: transparent; }
.aim-tag-good { color: var(--aim-good); background: var(--aim-good-soft); border-color: transparent; }
.aim-tag-warn { color: var(--aim-warn); background: var(--aim-warn-soft); border-color: transparent; }
.aim-tag-bad { color: var(--aim-bad); background: var(--aim-bad-soft); border-color: transparent; }
.aim-chart { position: relative; width: 100%; }
.aim-chart svg { display: block; overflow: visible; }
.aim-chart-legend { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: var(--aim-ink-muted); margin-bottom: 8px; }
.aim-chart-legend span { display: inline-flex; align-items: center; gap: 6px; }
.aim-swatch { width: 10px; height: 3px; border-radius: 2px; display: inline-block; }
.aim-tip { position: absolute; top: 0; pointer-events: none; background: var(--aim-surface); border: 1px solid var(--aim-line-strong); border-radius: 8px;
  padding: 7px 9px; font-size: 12px; box-shadow: 0 6px 20px rgba(0,0,0,.14); white-space: nowrap; z-index: 2; }
.aim-tip-date { font-weight: 650; margin-bottom: 3px; }
.aim-tip-row { display: flex; align-items: center; gap: 6px; color: var(--aim-ink-muted); }
.aim-tip-row b { color: var(--aim-ink); margin-left: auto; padding-left: 12px; font-variant-numeric: tabular-nums; }
.aim-bars { display: flex; flex-direction: column; gap: 6px; }
.aim-bar { position: relative; display: flex; align-items: center; gap: 10px; padding: 6px 8px; border-radius: 7px; font-size: 13px; min-height: 30px; }
.aim-bar-fill { position: absolute; inset: 0 auto 0 0; border-radius: 7px; background: var(--aim-accent-soft); }
.aim-bar-fill.aim-tone-ai { background: var(--aim-ai-soft); }
.aim-bar-label { position: relative; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: flex; align-items: center; gap: 6px; }
.aim-bar-value { position: relative; margin-left: auto; font-variant-numeric: tabular-nums; font-weight: 600; }
.aim-bar-hint { position: relative; font-size: 11.5px; color: var(--aim-ink-faint); font-variant-numeric: tabular-nums; min-width: 44px; text-align: right; }
.aim-empty { font-size: 13px; color: var(--aim-ink-muted); padding: 18px 4px; text-align: center; line-height: 1.5; }
.aim-table-wrap { overflow-x: auto; margin: 0 -16px; padding: 0 16px; }
.aim-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.aim-table th { text-align: left; font-size: 11px; font-weight: 650; text-transform: uppercase; letter-spacing: .04em; color: var(--aim-ink-faint);
  padding: 6px 8px; border-bottom: 1px solid var(--aim-line); white-space: nowrap; }
.aim-table th button { all: unset; cursor: pointer; }
.aim-table th button:focus-visible { outline: 2px solid var(--aim-accent); outline-offset: 2px; border-radius: 3px; }
.aim-table td { padding: 8px; border-bottom: 1px solid var(--aim-line); font-variant-numeric: tabular-nums; vertical-align: top; }
.aim-table tr:last-child td { border-bottom: 0; }
.aim-num { text-align: right !important; }
.aim-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; word-break: break-all; }
.aim-btn { font: inherit; font-size: 12px; font-weight: 600; padding: 5px 10px; border-radius: 8px; border: 1px solid var(--aim-line-strong);
  background: var(--aim-surface); color: var(--aim-ink); cursor: pointer; }
.aim-btn:hover { background: var(--aim-surface-2); }
.aim-btn:focus-visible { outline: 2px solid var(--aim-accent); outline-offset: 2px; }
.aim-tabs { display: inline-flex; border: 1px solid var(--aim-line); border-radius: 9px; padding: 2px; background: var(--aim-surface-2); }
.aim-tabs button { font: inherit; font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 7px; border: 0; background: transparent; color: var(--aim-ink-muted); cursor: pointer; }
.aim-tabs button[aria-pressed="true"] { background: var(--aim-surface); color: var(--aim-ink); box-shadow: var(--aim-shadow); }
.aim-vitals { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
.aim-vital { border: 1px solid var(--aim-line); border-radius: 10px; padding: 10px 12px; }
.aim-vital-name { font-size: 12px; font-weight: 650; display: flex; align-items: center; gap: 6px; }
.aim-vital-full { font-size: 11px; color: var(--aim-ink-faint); }
.aim-vital-value { font-size: 22px; font-weight: 680; margin: 6px 0 8px; font-variant-numeric: tabular-nums; }
.aim-vital-scale { position: relative; height: 6px; border-radius: 3px; display: flex; overflow: hidden; }
.aim-vital-scale i { display: block; height: 100%; }
.aim-vital-marker { position: absolute; top: -3px; width: 2px; height: 12px; background: var(--aim-ink); border-radius: 1px; }
.aim-vital-foot { font-size: 11px; color: var(--aim-ink-faint); margin-top: 6px; }
.aim-health { display: flex; flex-wrap: wrap; gap: 8px 18px; font-size: 12px; color: var(--aim-ink-muted); }
.aim-health span { display: inline-flex; align-items: center; gap: 6px; }
.aim-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; background: var(--aim-line-strong); }
.aim-dot-good { background: var(--aim-good); }
.aim-dot-warn { background: var(--aim-warn); }
.aim-heat { display: grid; grid-template-columns: 34px repeat(24, minmax(0, 1fr)); gap: 2px; font-size: 10px; color: var(--aim-ink-faint); }
.aim-heat-cell { aspect-ratio: 1; border-radius: 3px; background: var(--aim-surface-2); min-height: 10px; }
.aim-kinds { display: flex; height: 10px; border-radius: 5px; overflow: hidden; background: var(--aim-surface-2); margin: 4px 0 10px; }
.aim-kinds i { display: block; height: 100%; }
.aim-kind-legend { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 12px; color: var(--aim-ink-muted); margin-bottom: 12px; }
.aim-kind-legend span { display: inline-flex; align-items: center; gap: 6px; }
.aim-ready { list-style: none; margin: 0; padding: 0; }
.aim-ready-row { display: grid; grid-template-columns: 84px minmax(0, 1fr); gap: 4px 12px; padding: 10px 0; border-top: 1px solid var(--aim-line); }
.aim-ready-row:first-child { border-top: 0; padding-top: 2px; }
.aim-ready-status { justify-self: start; align-self: start; margin-top: 1px; }
.aim-ready-title { font-size: 13px; font-weight: 600; line-height: 1.45; }
.aim-ready-step { color: var(--aim-ink-faint); font-weight: 550; font-variant-numeric: tabular-nums; margin-right: 6px; }
.aim-ready-step a { color: inherit; }
.aim-ready-who { margin-left: 6px; vertical-align: 1px; }
.aim-ready-detail { font-size: 12.5px; color: var(--aim-ink-muted); line-height: 1.5; margin-top: 2px; }
.aim-ready-next { font-size: 12.5px; line-height: 1.5; margin-top: 4px; }
@media (max-width: 520px) { .aim-ready-row { grid-template-columns: minmax(0, 1fr); } }
/* 0.9: <ServerConversionsPanel>'s primary action and <AdTagSettingsForm>'s fields. */
.aim-btn-primary { background: var(--aim-accent); border-color: var(--aim-accent); color: var(--aim-surface); }
.aim-btn-primary:hover { background: var(--aim-accent); filter: brightness(1.08); }
.aim-btn:disabled { opacity: .6; cursor: default; }
.aim-form-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px 16px; }
.aim-field { display: flex; flex-direction: column; gap: 5px; font-size: 12.5px; font-weight: 550; color: var(--aim-ink-muted); }
.aim-field input { font: inherit; font-size: 13px; color: var(--aim-ink); background: var(--aim-surface); border: 1px solid var(--aim-line-strong); border-radius: 8px; padding: 7px 10px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.aim-field input:focus-visible { outline: 2px solid var(--aim-accent); outline-offset: 1px; }
.aim-field input[aria-invalid="true"] { border-color: var(--aim-bad); }
.aim-field select { font: inherit; font-size: 13px; color: var(--aim-ink); background: var(--aim-surface); border: 1px solid var(--aim-line-strong); border-radius: 8px; padding: 7px 10px; }
.aim-field select:focus-visible { outline: 2px solid var(--aim-accent); outline-offset: 1px; }
.aim-dot-bad { background: var(--aim-bad); }
/* 0.9 (w2): <AdSpendPanel>'s ad-link-tags help card. */
.aim-help { font-size: 13px; color: var(--aim-ink-muted); }
.aim-help summary { cursor: pointer; color: var(--aim-accent); font-weight: 600; min-height: 32px; display: flex; align-items: center; }
.aim-code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; background: var(--aim-surface-2); border: 1px solid var(--aim-line);
  border-radius: 8px; padding: 8px 10px; white-space: pre-wrap; overflow-wrap: anywhere; margin: 4px 0; user-select: all; }
.aim-note { font-size: 13px; color: var(--aim-ink-muted); line-height: 1.5; margin: 6px 0 0; }
`;

function injectStyles(): void {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = CSS_TEXT;
  document.head.appendChild(style);
}

function useStyles(): void {
  useEffect(injectStyles, []);
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export type ValueFormat = "number" | "percent" | "duration" | "decimal";

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 10_000) return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value);
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export function formatValue(value: number | null | undefined, format: ValueFormat = "number"): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (format === "percent") return `${value >= 10 || value === 0 ? Math.round(value) : value.toFixed(1)}%`;
  if (format === "duration") return formatDuration(value);
  if (format === "decimal") return value.toFixed(value >= 10 ? 0 : 1);
  return formatNumber(value);
}

/** "3 min ago", "2 h ago", "4 d ago" — or "not yet". */
export function formatAgo(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "not yet";
  const seconds = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86_400)} d ago`;
}

function shortDate(date: string): string {
  const parsed = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/**
 * One CSV cell, quoted, and neutralized against formula injection: a referrer,
 * campaign or click label is visitor-supplied, and `=HYPERLINK(...)` opening in
 * the owner's spreadsheet is the attack. A leading = + - @ tab or CR gets a `'`.
 */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(header: readonly string[], rows: ReadonlyArray<ReadonlyArray<unknown>>): string {
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
}

function download(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([`﻿${text}`], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------------------
// Layout primitives
// ---------------------------------------------------------------------------

/** The `.aia` scope every component needs once above it: the tokens and the dark theme. */
export function AnalyticsScope({ children, className }: { children: ReactNode; className?: string }): ReactElement {
  useStyles();
  return <div className={`aia${className ? ` ${className}` : ""}`}>{children}</div>;
}

export function Panel({ title, subtitle, actions, children, className }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }): ReactElement {
  useStyles();
  return (
    <section className={`aim-panel${className ? ` ${className}` : ""}`}>
      {title || actions ? (
        <div className="aim-panel-head">
          <div>
            {title ? <div className="aim-panel-title">{title}</div> : null}
            {subtitle ? <div className="aim-panel-sub">{subtitle}</div> : null}
          </div>
          {actions ? <div className="aim-panel-actions">{actions}</div> : null}
        </div>
      ) : null}
      <div className="aim-panel-body">{children}</div>
    </section>
  );
}

export function RangeTabs<T extends string | number>({ value, options, onChange, label = "Date range" }: { value: T; options: ReadonlyArray<{ value: T; label: string }>; onChange: (value: T) => void; label?: string }): ReactElement {
  useStyles();
  return (
    <div className="aim-tabs" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={String(option.value)} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// KPIs
// ---------------------------------------------------------------------------

export function DeltaBadge({ metric, periodLabel }: { metric: Metric; periodLabel?: string }): ReactElement {
  if (metric.priorPartial) return <span className="aim-tag" title="Counting started during the period before this one, so there is nothing fair to compare with yet">nothing to compare yet</span>;
  if (metric.deltaPct === null) return <span className="aim-tag">{metric.current > 0 ? "new" : "no change"}</span>;
  const rounded = Math.round(metric.deltaPct);
  const tone = rounded > 0 ? "up" : rounded < 0 ? "down" : "flat";
  return (
    <span className={`aim-delta aim-delta-${tone}`} title={`${formatNumber(metric.prior)} in the previous ${periodLabel ?? "period"}`}>
      {rounded > 0 ? "+" : ""}
      {rounded}%
    </span>
  );
}

export function KpiCard({ label, metric, value, format = "number", hint, periodLabel }: { label: string; metric?: Metric; value?: number | null; format?: ValueFormat; hint?: ReactNode; periodLabel?: string }): ReactElement {
  useStyles();
  const shown = metric ? metric.current : value;
  return (
    <div className="aim-panel aim-kpi">
      <div className="aim-kpi-label">{label}</div>
      <div className="aim-kpi-value">{formatValue(shown, format)}</div>
      <div className="aim-kpi-foot">
        {metric ? <DeltaBadge metric={metric} periodLabel={periodLabel} /> : null}
        {metric?.smallSample && metric.current > 0 ? <span className="aim-tag aim-tag-warn" title="Fewer than 30 so far: a few visits move this a lot">only a few so far</span> : null}
        {hint ? <span>{hint}</span> : null}
      </div>
    </div>
  );
}

export function KpiGrid({ children }: { children: ReactNode }): ReactElement {
  useStyles();
  return <div className="aim-kpis">{children}</div>;
}

// ---------------------------------------------------------------------------
// Trend chart — dependency-free SVG; nulls (before tracking) break the line.
// ---------------------------------------------------------------------------

export type Tone = "accent" | "ai" | "muted";
const TONE_VAR: Record<Tone, string> = { accent: "var(--aim-accent)", ai: "var(--aim-ai)", muted: "var(--aim-ink-faint)" };

export interface TrendSeries {
  key: string;
  label: string;
  tone?: Tone;
  /** Fill under the line. Default true for the first series only. */
  area?: boolean;
}

export interface TrendAnnotation {
  day: string;
  label: string;
}

function niceCeil(value: number): number {
  if (value <= 4) return 4;
  const power = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) if (step * power >= value) return step * power;
  return 10 * power;
}

export function TrendChart<P extends { date: string }>({
  points,
  series,
  annotations = [],
  height = 220,
  format = "number",
  empty = "No visits recorded in this range yet.",
}: {
  points: readonly P[];
  series: readonly TrendSeries[];
  annotations?: readonly TrendAnnotation[];
  height?: number;
  format?: ValueFormat;
  empty?: ReactNode;
}): ReactElement {
  useStyles();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const node = wrapRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(240, Math.round(entry.contentRect.width)));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const valueOf = (point: P, key: string): number | null => {
    const raw = (point as unknown as Record<string, unknown>)[key];
    return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
  };
  const max = useMemo(() => niceCeil(Math.max(0, ...points.flatMap((point) => series.map((s) => valueOf(point, s.key) ?? 0)))), [points, series]);
  const hasData = points.some((point) => series.some((s) => (valueOf(point, s.key) ?? 0) > 0));
  const firstTracked = points.findIndex((point) => series.some((s) => valueOf(point, s.key) !== null));

  const pad = { top: 8, right: 8, bottom: 22, left: 34 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const x = (index: number) => pad.left + (points.length <= 1 ? innerW / 2 : (index / (points.length - 1)) * innerW);
  const y = (value: number) => pad.top + innerH - (value / max) * innerH;

  const paths = series.map((s, seriesIndex) => {
    let line = "";
    let area = "";
    let runStart: number | null = null;
    let lastIndex = -1;
    points.forEach((point, index) => {
      const value = valueOf(point, s.key);
      if (value === null) {
        if (runStart !== null) area += `L${x(lastIndex)},${y(0)}L${x(runStart)},${y(0)}Z`;
        runStart = null;
        return;
      }
      const command = runStart === null ? "M" : "L";
      line += `${command}${x(index).toFixed(1)},${y(value).toFixed(1)}`;
      area += `${command}${x(index).toFixed(1)},${y(value).toFixed(1)}`;
      if (runStart === null) runStart = index;
      lastIndex = index;
    });
    if (runStart !== null) area += `L${x(lastIndex)},${y(0)}L${x(runStart)},${y(0)}Z`;
    return { s, line, area, showArea: s.area ?? seriesIndex === 0 };
  });

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f));
  const labelIndexes = points.length <= 1 ? [0] : [0, Math.floor((points.length - 1) / 2), points.length - 1];
  const annotationIndexes = annotations.map((a) => ({ ...a, index: points.findIndex((p) => p.date === a.day) })).filter((a) => a.index >= 0);

  const onMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const relative = ((event.clientX - rect.left) / rect.width) * width - pad.left;
    const index = Math.round((relative / innerW) * (points.length - 1));
    setHover(index >= 0 && index < points.length ? index : null);
  };

  const hovered = hover === null ? null : points[hover];
  return (
    <div className="aim-chart" ref={wrapRef}>
      {series.length > 1 ? (
        <div className="aim-chart-legend">
          {series.map((s) => (
            <span key={s.key}>
              <i className="aim-swatch" style={{ background: TONE_VAR[s.tone ?? "accent"] }} />
              {s.label}
            </span>
          ))}
        </div>
      ) : null}
      <svg width={width} height={height} role="img" aria-label={`${series.map((s) => s.label).join(" and ")} by day`} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} stroke="var(--aim-line)" strokeDasharray={tick === 0 ? undefined : "2 4"} />
            <text x={pad.left - 6} y={y(tick) + 3} textAnchor="end" fontSize="10" fill="var(--aim-ink-faint)">
              {formatNumber(tick)}
            </text>
          </g>
        ))}
        {firstTracked > 0 ? (
          <g>
            <rect x={pad.left} y={pad.top} width={Math.max(0, x(firstTracked) - pad.left)} height={innerH} fill="var(--aim-surface-2)" />
            {x(firstTracked) - pad.left > 70 ? (
              <text x={(pad.left + x(firstTracked)) / 2} y={pad.top + innerH / 2} textAnchor="middle" fontSize="10.5" fill="var(--aim-ink-faint)">
                not tracking yet
              </text>
            ) : null}
          </g>
        ) : null}
        {paths.map(({ s, area, showArea }) =>
          showArea && area ? <path key={`${s.key}-area`} d={area} fill={TONE_VAR[s.tone ?? "accent"]} opacity={0.12} /> : null,
        )}
        {paths.map(({ s, line }) => (line ? <path key={s.key} d={line} fill="none" stroke={TONE_VAR[s.tone ?? "accent"]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" /> : null))}
        {paths.map(({ s }) =>
          points.length <= 45
            ? points.map((point, index) => {
                const value = valueOf(point, s.key);
                return value !== null && value > 0 ? <circle key={`${s.key}-${index}`} cx={x(index)} cy={y(value)} r={2.4} fill={TONE_VAR[s.tone ?? "accent"]} /> : null;
              })
            : null,
        )}
        {annotationIndexes.map((a) => (
          <g key={`${a.day}-${a.label}`}>
            <line x1={x(a.index)} x2={x(a.index)} y1={pad.top} y2={pad.top + innerH} stroke="var(--aim-warn)" strokeDasharray="3 3" />
            <circle cx={x(a.index)} cy={pad.top + 3} r={3.5} fill="var(--aim-warn)">
              <title>{`${shortDate(a.day)}: ${a.label}`}</title>
            </circle>
          </g>
        ))}
        {labelIndexes.map((index) =>
          points[index] ? (
            <text key={index} x={x(index)} y={height - 6} textAnchor={index === 0 ? "start" : index === points.length - 1 ? "end" : "middle"} fontSize="10.5" fill="var(--aim-ink-faint)">
              {shortDate(points[index]!.date)}
            </text>
          ) : null,
        )}
        {hover !== null ? <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + innerH} stroke="var(--aim-line-strong)" /> : null}
      </svg>
      {!hasData ? <div className="aim-empty" style={{ position: "absolute", inset: `${pad.top}px 0 ${pad.bottom}px ${pad.left}px`, display: "grid", placeItems: "center", padding: 0 }}>{empty}</div> : null}
      {hovered && hover !== null ? (
        <div className="aim-tip" style={{ left: Math.min(Math.max(0, x(hover) + 12), width - 170) }}>
          <div className="aim-tip-date">{shortDate(hovered.date)}</div>
          {series.map((s) => (
            <div key={s.key} className="aim-tip-row">
              <i className="aim-swatch" style={{ background: TONE_VAR[s.tone ?? "accent"] }} />
              {s.label}
              <b>{valueOf(hovered, s.key) === null ? "not tracked" : formatValue(valueOf(hovered, s.key), format)}</b>
            </div>
          ))}
          {annotationIndexes
            .filter((a) => a.index === hover)
            .map((a) => (
              <div key={a.label} className="aim-tip-row" style={{ color: "var(--aim-warn)" }}>
                ◆ {a.label}
              </div>
            ))}
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Ranked bars
// ---------------------------------------------------------------------------

export interface BarRow {
  key: string;
  label: ReactNode;
  value: number;
  hint?: ReactNode;
  tone?: Tone;
  badge?: ReactNode;
}

export function BarList({ rows, format = "number", empty = "Nothing recorded in this range yet.", limit }: { rows: readonly BarRow[]; format?: ValueFormat; empty?: ReactNode; limit?: number }): ReactElement {
  useStyles();
  const shown = (limit ? rows.slice(0, limit) : rows).filter((row) => row.value > 0);
  if (shown.length === 0) return <div className="aim-empty">{empty}</div>;
  const top = Math.max(...shown.map((row) => row.value));
  return (
    <div className="aim-bars">
      {shown.map((row) => (
        <div key={row.key} className="aim-bar">
          <span className={`aim-bar-fill${row.tone === "ai" ? " aim-tone-ai" : ""}`} style={{ width: `${Math.max(2, (row.value / top) * 100)}%` }} />
          <span className="aim-bar-label">
            {row.label}
            {row.badge}
          </span>
          <span className="aim-bar-value">{formatValue(row.value, format)}</span>
          {row.hint !== undefined ? <span className="aim-bar-hint">{row.hint}</span> : null}
        </div>
      ))}
    </div>
  );
}

/** Sources as bars, AI assistants in their own colour — the row people ask about. */
export function SourceBars({ rows, empty }: { rows: ReadonlyArray<{ source: SourceBucket; visits: number; deltaPct?: number | null; engagedRate?: number | null }>; empty?: ReactNode }): ReactElement {
  return (
    <BarList
      empty={empty}
      rows={rows.map((row) => ({
        key: row.source,
        label: SOURCE_LABELS[row.source] ?? row.source,
        value: row.visits,
        tone: row.source === "aiAssistant" ? "ai" : "accent",
        hint: row.engagedRate === null || row.engagedRate === undefined ? undefined : `${Math.round(row.engagedRate)}% stayed`,
      }))}
    />
  );
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

export interface Column<T> {
  key: string;
  label: string;
  value: (row: T) => string | number | null;
  render?: (row: T) => ReactNode;
  format?: ValueFormat;
  numeric?: boolean;
  mono?: boolean;
}

export function DataTable<T>({ columns, rows, csvName, empty = "Nothing recorded in this range yet.", initialSort, limit }: { columns: ReadonlyArray<Column<T>>; rows: readonly T[]; csvName?: string; empty?: ReactNode; initialSort?: { key: string; desc?: boolean }; limit?: number }): ReactElement {
  useStyles();
  const [sort, setSort] = useState<{ key: string; desc: boolean } | null>(initialSort ? { key: initialSort.key, desc: initialSort.desc ?? true } : null);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const column = columns.find((c) => c.key === sort.key);
    if (!column) return rows;
    return [...rows].sort((a, b) => {
      const av = column.value(a);
      const bv = column.value(b);
      if (av === bv) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      const order = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv));
      return sort.desc ? -order : order;
    });
  }, [rows, columns, sort]);
  const shown = limit ? sorted.slice(0, limit) : sorted;
  if (rows.length === 0) return <div className="aim-empty">{empty}</div>;
  return (
    <div>
      {csvName ? (
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 6 }}>
          <button type="button" className="aim-btn" onClick={() => download(`${csvName}.csv`, toCsv(columns.map((c) => c.label), sorted.map((row) => columns.map((c) => c.value(row)))))}>
            Export CSV
          </button>
        </div>
      ) : null}
      <div className="aim-table-wrap">
        <table className="aim-table">
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column.key} className={column.numeric ? "aim-num" : undefined} aria-sort={sort?.key === column.key ? (sort.desc ? "descending" : "ascending") : undefined}>
                  <button type="button" onClick={() => setSort((current) => ({ key: column.key, desc: current?.key === column.key ? !current.desc : column.numeric !== false }))}>
                    {column.label}
                    {sort?.key === column.key ? (sort.desc ? " ↓" : " ↑") : ""}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, index) => (
              <tr key={index}>
                {columns.map((column) => (
                  <td key={column.key} className={[column.numeric ? "aim-num" : "", column.mono ? "aim-mono" : ""].filter(Boolean).join(" ") || undefined}>
                    {column.render ? column.render(row) : column.format ? formatValue(column.value(row) as number | null, column.format) : (column.value(row) ?? "—")}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {limit && sorted.length > limit ? <div className="aim-empty" style={{ padding: "8px 0 0", textAlign: "left" }}>Showing {limit} of {sorted.length}{csvName ? " — the CSV has all of them" : ""}.</div> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Crawlers
// ---------------------------------------------------------------------------

const KIND_COLOR: Record<CrawlerKind, string> = {
  "ai-assistant": "var(--aim-ai)",
  "ai-search": "color-mix(in srgb, var(--aim-ai) 65%, var(--aim-surface))",
  "ai-training": "color-mix(in srgb, var(--aim-ai) 35%, var(--aim-surface))",
  search: "var(--aim-accent)",
  social: "color-mix(in srgb, var(--aim-accent) 50%, var(--aim-surface))",
  "seo-tool": "var(--aim-warn)",
  other: "var(--aim-line-strong)",
};

export function CrawlerPanel({ report, now, limit = 12 }: { report: CrawlerReport; now?: Date; limit?: number }): ReactElement {
  useStyles();
  const total = Object.values(report.byKind).reduce((sum, value) => sum + value, 0);
  if (total === 0) return <div className="aim-empty">No crawler has fetched a page in this range yet. Search engines and AI assistants show up here as they read the site.</div>;
  const kinds = (Object.keys(report.byKind) as CrawlerKind[]).filter((kind) => report.byKind[kind] > 0);
  return (
    <div>
      <div className="aim-kinds" role="img" aria-label="Crawler fetches by kind">
        {kinds.map((kind) => (
          <i key={kind} style={{ width: `${(report.byKind[kind] / total) * 100}%`, background: KIND_COLOR[kind] }} title={`${CRAWLER_KIND_LABELS[kind]}: ${report.byKind[kind]}`} />
        ))}
      </div>
      <div className="aim-kind-legend">
        {kinds.map((kind) => (
          <span key={kind}>
            <i className="aim-dot" style={{ background: KIND_COLOR[kind] }} />
            {CRAWLER_KIND_LABELS[kind]} <b style={{ color: "var(--aim-ink)" }}>{formatNumber(report.byKind[kind])}</b>
          </span>
        ))}
      </div>
      <DataTable
        rows={report.bots}
        limit={limit}
        initialSort={{ key: "hits" }}
        columns={[
          {
            key: "bot",
            label: "Crawler",
            value: (row) => row.botName,
            render: (row) => (
              <span style={{ display: "inline-flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <b style={{ fontWeight: 600 }}>{row.botName}</b>
                {row.operator ? <span style={{ color: "var(--aim-ink-faint)" }}>{row.operator}</span> : null}
                <span className={`aim-tag${row.kind.startsWith("ai-") ? " aim-tag-ai" : ""}`}>{CRAWLER_KIND_LABELS[row.kind]}</span>
              </span>
            ),
          },
          { key: "hits", label: "Fetches", value: (row) => row.hits, format: "number", numeric: true },
          {
            key: "verified",
            label: "Confirmed",
            numeric: true,
            value: (row) => (row.hits ? row.verifiedHits / row.hits : 0),
            render: (row) =>
              row.verifiedHits === row.hits ? (
                <span className="aim-tag aim-tag-good" title="Every read came from the addresses its company publishes">confirmed</span>
              ) : row.verifiedHits > 0 ? (
                <span className="aim-tag aim-tag-warn">{Math.round((row.verifiedHits / row.hits) * 100)}%</span>
              ) : (
                <span className="aim-tag" title="It used this name, but didn't come from the addresses its company publishes (or that company publishes none)">not confirmed</span>
              ),
          },
          { key: "pages", label: "Pages", value: (row) => row.pages, format: "number", numeric: true },
          { key: "last", label: "Last seen", value: (row) => row.lastSeen, render: (row) => formatAgo(row.lastSeen, now) },
        ]}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Core Web Vitals
// ---------------------------------------------------------------------------

export function VitalsCard({ summary, minSamples = 1 }: { summary: readonly WebVitalSummary[]; minSamples?: number }): ReactElement {
  useStyles();
  return (
    <div className="aim-vitals">
      {summary.map((entry) => {
        const threshold = WEB_VITAL_THRESHOLDS[entry.metric];
        const scaleMax = threshold.poor * 1.5;
        const shown = entry.p75 !== null && entry.samples >= minSamples;
        const tone = entry.rating === "good" ? "good" : entry.rating === "poor" ? "bad" : "warn";
        return (
          <div key={entry.metric} className="aim-vital">
            <div className="aim-vital-name">
              {entry.metric}
              {shown && entry.rating ? <span className={`aim-tag aim-tag-${tone}`}>{entry.rating === "needs-improvement" ? "needs work" : entry.rating}</span> : null}
            </div>
            <div className="aim-vital-full">{WEB_VITAL_LABELS[entry.metric]}</div>
            <div className="aim-vital-value">{shown && entry.p75 !== null ? formatWebVital(entry.metric, entry.p75) : "—"}</div>
            <div className="aim-vital-scale" aria-hidden="true">
              <i style={{ width: `${(threshold.good / scaleMax) * 100}%`, background: "var(--aim-good)" }} />
              <i style={{ width: `${((threshold.poor - threshold.good) / scaleMax) * 100}%`, background: "var(--aim-warn)" }} />
              <i style={{ flex: 1, background: "var(--aim-bad)" }} />
              {shown && entry.p75 !== null ? <span className="aim-vital-marker" style={{ left: `calc(${Math.min(100, (entry.p75 / scaleMax) * 100)}% - 1px)` }} /> : null}
            </div>
            <div className="aim-vital-foot">
              {entry.samples === 0 ? "No field data yet" : shown ? `p75 of ${formatNumber(entry.samples)} page loads` : `${entry.samples} of ${minSamples} loads needed`}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Activity heatmap
// ---------------------------------------------------------------------------

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function ActivityHeatmap({ activity }: { activity: ActivityReport }): ReactElement {
  useStyles();
  const top = Math.max(0, ...activity.grid.flat());
  if (top === 0) return <div className="aim-empty">No visits in this range yet.</div>;
  return (
    <div className="aim-heat" role="img" aria-label="Visits by weekday and hour">
      <span />
      {Array.from({ length: 24 }, (_, hour) => (
        <span key={hour} style={{ textAlign: "center" }}>
          {hour % 6 === 0 ? hour : ""}
        </span>
      ))}
      {activity.grid.map((day, weekday) => (
        <Fragment key={weekday}>
          <span style={{ alignSelf: "center" }}>{WEEKDAYS[weekday]}</span>
          {day.map((visits, hour) => (
            <span
              key={hour}
              className="aim-heat-cell"
              title={`${WEEKDAYS[weekday]} ${String(hour).padStart(2, "0")}:00 — ${visits} visit${visits === 1 ? "" : "s"}`}
              style={visits ? { background: `color-mix(in srgb, var(--aim-accent) ${Math.round(18 + (visits / top) * 82)}%, var(--aim-surface-2))` } : undefined}
            />
          ))}
        </Fragment>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pipeline health — a report can be empty because nobody came, or because
// the beacon broke. This strip says which.
// ---------------------------------------------------------------------------

/** The lines the health strip can show. */
export type HealthItem = "pageView" | "event" | "webVital" | "conversion" | "crawler" | "aiCrawler";

const HEALTH_ITEMS: ReadonlyArray<{ key: HealthItem; label: string; field: keyof PipelineHealth }> = [
  { key: "pageView", label: "Last page view", field: "lastPageView" },
  { key: "event", label: "Last click", field: "lastEvent" },
  { key: "webVital", label: "Last page-speed reading", field: "lastWebVital" },
  { key: "conversion", label: "Last action taken", field: "lastConversion" },
  { key: "crawler", label: "Last search-engine read", field: "lastCrawlerHit" },
  { key: "aiCrawler", label: "Last AI crawler read", field: "lastAiCrawlerHit" },
];

export function HealthStrip({
  health,
  now = new Date(),
  staleHours = 48,
  items,
}: {
  health: PipelineHealth;
  now?: Date;
  staleHours?: number;
  /** Which lines to show. Default: all of them. */
  items?: readonly HealthItem[];
}): ReactElement {
  useStyles();
  const item = (label: string, iso: string | null) => {
    const age = iso ? (now.getTime() - new Date(iso).getTime()) / 3_600_000 : null;
    const tone = age === null ? "" : age <= staleHours ? " aim-dot-good" : " aim-dot-warn";
    return (
      <span key={label} title={iso ?? "nothing recorded yet"}>
        <i className={`aim-dot${tone}`} />
        {label} <b style={{ color: "var(--aim-ink)", fontWeight: 600 }}>{formatAgo(iso, now)}</b>
      </span>
    );
  };
  return (
    <div className="aim-health">
      {HEALTH_ITEMS.filter((line) => !items || items.includes(line.key)).map((line) => item(line.label, health[line.field] as string | null))}
      <span>
        Counting since <b style={{ color: "var(--aim-ink)", fontWeight: 600 }}>{health.trackingSince ? new Date(health.trackingSince).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—"}</b>
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Ready to market (0.7) — the checklist before any ad, outreach push or
// marketing report: what to fix first, then what is waiting, then what's done.
// ---------------------------------------------------------------------------

const READINESS_TAGS: Record<ReadinessStatus, { label: string; tone: string }> = {
  fail: { label: "Fix first", tone: "bad" },
  manual: { label: "To do", tone: "warn" },
  waiting: { label: "Waiting", tone: "" },
  pass: { label: "Done", tone: "good" },
};
const READINESS_ORDER: readonly ReadinessStatus[] = ["fail", "manual", "waiting", "pass"];
const READINESS_WHO: Record<NonNullable<ReadinessCheck["who"]>, string> = { owner: "Owner only", "business-owner": "Business owner only" };

/**
 * The readiness checklist from `analytics.getMarketReadiness`, at the top of
 * the SEO & AEO page. `stepHref` links each step number to the playbook.
 */
export function MarketReadiness({
  report,
  title = "Ready to market",
  stepHref,
}: {
  report: MarketReadinessReport;
  title?: ReactNode;
  stepHref?: (step: string) => string | null;
}): ReactElement {
  useStyles();
  const rows = report.checks
    .map((check, index) => ({ check, index }))
    .sort((a, b) => READINESS_ORDER.indexOf(a.check.status) - READINESS_ORDER.indexOf(b.check.status) || a.index - b.index)
    .map(({ check }) => check);
  const subtitle = report.ready
    ? "Nothing to fix before ads, outreach or a marketing report."
    : `${report.fails} to fix before any ad, outreach push or marketing report.`;
  return (
    <Panel title={title} subtitle={subtitle}>
      {rows.length === 0 ? (
        <div className="aim-empty">No checks yet.</div>
      ) : (
        <ul className="aim-ready">
          {rows.map((check, index) => {
            const tag = READINESS_TAGS[check.status];
            const href = stepHref?.(check.step) ?? null;
            return (
              <li key={`${check.step}-${index}`} className="aim-ready-row">
                <span className={`aim-tag aim-ready-status${tag.tone ? ` aim-tag-${tag.tone}` : ""}`}>{tag.label}</span>
                <div>
                  <div className="aim-ready-title">
                    <span className="aim-ready-step">{href ? <a href={href}>{check.step}</a> : check.step}</span>
                    {check.title}
                    {check.who ? <span className="aim-tag aim-ready-who">{READINESS_WHO[check.who]}</span> : null}
                  </div>
                  <div className="aim-ready-detail">{check.detail}</div>
                  {check.next && check.status !== "pass" ? <div className="aim-ready-next">{check.next}</div> : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Server-side ad conversions (0.9, w1) — `getServerConversionStatus`' report, drawn.
// ---------------------------------------------------------------------------

const PLATFORM_NAME: Readonly<Record<ServerConversionPlatformStatus["platform"], string>> = { meta: "Meta", tiktok: "TikTok", ga4: "GA4", linkedin: "LinkedIn" };

/**
 * What an admin's "Server conversions" page shows for `getServerConversionStatus`'s
 * report: per platform whether its secret and public ID are set (never the
 * secret's value — the host never had it to pass here), a LOUD warning the
 * moment a test-event code is set (every real sale is going to that
 * platform's Test Events tool instead of counting), and the newest rows.
 */
export function ServerConversionsPanel({ platforms, recent, title = "Server-side conversions" }: { platforms: readonly ServerConversionPlatformStatus[]; recent: readonly ServerConversionStatusRow[]; title?: ReactNode }): ReactElement {
  useStyles();
  const testCodeLive = platforms.filter((p) => p.testCodeSet);
  return (
    <Panel title={title} subtitle="Meta Conversions API, TikTok Events API, GA4 Measurement Protocol and LinkedIn Conversions API — the same sale the browser tag reports, sent again from the server so ad blockers and Safari can't drop it.">
      {testCodeLive.length > 0 ? (
        <div className="aim-tag aim-tag-bad" style={{ marginBottom: 10 }} role="alert">
          {testCodeLive.map((p) => PLATFORM_NAME[p.platform]).join(" and ")} {testCodeLive.length === 1 ? "has" : "have"} a test-event code set — every real sale is going to {testCodeLive.length === 1 ? "its" : "their"} Test Events tool, not counting. Remove {testCodeLive.length === 1 ? "it" : "them"} once testing is done.
        </div>
      ) : null}
      <div className="aim-kpis" style={{ marginBottom: 14 }}>
        {platforms.map((p) => (
          <div key={p.platform} className="aim-panel aim-kpi">
            <div className="aim-kpi-label">{PLATFORM_NAME[p.platform]}</div>
            <div className="aim-kpi-foot" style={{ flexWrap: "wrap" }}>
              <span className={`aim-tag${p.publicIdSet ? "" : " aim-tag-warn"}`}>{p.publicIdSet ? "ID set" : "no ID"}</span>
              <span className={`aim-tag${p.tokenSet ? "" : " aim-tag-warn"}`}>{p.tokenSet ? "secret set" : `${p.tokenEnvVar} not set`}</span>
              {p.testCodeSet ? <span className="aim-tag aim-tag-bad">test events</span> : null}
            </div>
          </div>
        ))}
      </div>
      <DataTable<ServerConversionStatusRow>
        empty="Nothing sent from the server yet."
        columns={[
          { key: "conversionKey", label: "Conversion", value: (r) => r.conversionKey, mono: true },
          { key: "platform", label: "Platform", value: (r) => PLATFORM_NAME[r.platform] },
          { key: "kind", label: "Kind", value: (r) => r.kind },
          {
            key: "status",
            label: "Status",
            value: (r) => r.status,
            render: (r) => (
              <span className={`aim-tag${r.status === "sent" ? "" : r.status === "failed" ? " aim-tag-bad" : " aim-tag-warn"}`}>
                {r.status}
                {r.skipReason ? ` — ${r.skipReason}` : r.error ? ` — ${r.error}` : ""}
              </span>
            ),
          },
          { key: "attempts", label: "Attempts", value: (r) => r.attempts, numeric: true },
          { key: "createdAt", label: "When", value: (r) => r.createdAt.toISOString(), render: (r) => formatAgo(r.createdAt.toISOString()) },
        ]}
        rows={recent}
        initialSort={{ key: "createdAt", desc: true }}
      />
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Admin-editable ad tag IDs (0.9, w5) — the alternative to env vars for a
// `businessModel: "companies"` app (env can't differ per company).
// ---------------------------------------------------------------------------

const AD_TAG_FIELD_LABELS: Readonly<Record<AdTagField, string>> = {
  metaPixelId: "Meta Pixel ID",
  ga4MeasurementId: "GA4 Measurement ID",
  googleAdsId: "Google Ads tag ID",
  googleAdsPurchaseLabel: "Google Ads purchase conversion label",
  googleAdsSignUpLabel: "Google Ads sign-up conversion label",
  googleAdsLeadLabel: "Google Ads lead conversion label",
  tiktokPixelId: "TikTok Pixel ID",
  pinterestTagId: "Pinterest Tag ID",
  linkedinPartnerId: "LinkedIn Partner ID",
  linkedinPurchaseConversionId: "LinkedIn purchase conversion ID (Insight Tag)",
  linkedinSignUpConversionId: "LinkedIn sign-up conversion ID (Insight Tag)",
  linkedinLeadConversionId: "LinkedIn lead conversion ID (Insight Tag)",
  linkedinPurchaseCapiConversionId: "LinkedIn purchase conversion ID (Conversions API)",
  linkedinSignUpCapiConversionId: "LinkedIn sign-up conversion ID (Conversions API)",
  linkedinLeadCapiConversionId: "LinkedIn lead conversion ID (Conversions API)",
};
const AD_TAG_FIELD_PLACEHOLDERS: Readonly<Record<AdTagField, string>> = {
  metaPixelId: "123456789012345",
  ga4MeasurementId: "G-ABC123DEF4",
  googleAdsId: "AW-123456789",
  googleAdsPurchaseLabel: "AbCdEfGhIjKlMnOp",
  googleAdsSignUpLabel: "QrStUvWxYzAbCdEf",
  googleAdsLeadLabel: "GhIjKlMnOpQrStUv",
  tiktokPixelId: "C4ABCDEF12GHIJ34KLMN",
  pinterestTagId: "123456789012345",
  linkedinPartnerId: "123456",
  linkedinPurchaseConversionId: "104012",
  linkedinSignUpConversionId: "104013",
  linkedinLeadConversionId: "104014",
  linkedinPurchaseCapiConversionId: "104015",
  linkedinSignUpCapiConversionId: "104016",
  linkedinLeadCapiConversionId: "104017",
};

/**
 * The admin-DB ad tag ID form: one field per platform, left blank meaning
 * "use whatever the environment has" (`getAdTagIds`' fallback) — so clearing
 * every field here is a plain, visible way back to env-only. Inline errors
 * as the owner types (`adTagFieldErrors`, the SAME rule `saveAdTagIds`
 * re-checks server-side); `onSave` does that save and should return its
 * result so this form can show the server's own errors too, not just its
 * own guess.
 */
export function AdTagSettingsForm({
  values,
  onChange,
  sendHashedEmail,
  onSendHashedEmailChange,
  onSave,
  saving = false,
  savedAt,
  title = "Ad tag IDs",
}: {
  values: Readonly<Record<AdTagField, string>>;
  onChange: (field: AdTagField, value: string) => void;
  /** The per-tenant "send hashed email for matching" switch (`analytics_ad_tags.send_hashed_email`), OFF by default — see the warning this form shows beside it. */
  sendHashedEmail: boolean;
  onSendHashedEmailChange: (value: boolean) => void;
  onSave: (values: Readonly<Record<AdTagField, string>>, sendHashedEmail: boolean) => Promise<{ ok: boolean; errors: Partial<Record<AdTagField, string>> } | void>;
  saving?: boolean;
  /** An ISO timestamp from the last successful save, for "Saved just now" / "Saved 3 hours ago". */
  savedAt?: string | null;
  title?: ReactNode;
}): ReactElement {
  useStyles();
  const [serverErrors, setServerErrors] = useState<Partial<Record<AdTagField, string>>>({});
  const liveErrors = useMemo(() => adTagFieldErrors(values), [values]);
  const errors = { ...liveErrors, ...serverErrors };
  const submit = async () => {
    const result = await onSave(values, sendHashedEmail);
    setServerErrors(result?.errors ?? {});
  };
  return (
    <Panel
      title={title}
      subtitle="Leave a field blank to use the environment's ID instead. Saved IDs are re-checked here and again when they're used — a bad value never reaches an ad platform."
      actions={
        <button type="button" className="aim-btn aim-btn-primary" disabled={saving} onClick={() => void submit()}>
          {saving ? "Saving…" : "Save"}
        </button>
      }
    >
      <div className="aim-form-grid">
        {AD_TAG_FIELDS.map((field) => (
          <label key={field} className="aim-field">
            <span>{AD_TAG_FIELD_LABELS[field]}</span>
            <input
              type="text"
              inputMode="text"
              autoComplete="off"
              spellCheck={false}
              placeholder={AD_TAG_FIELD_PLACEHOLDERS[field]}
              value={values[field]}
              aria-invalid={errors[field] ? true : undefined}
              onChange={(e) => {
                setServerErrors((current) => ({ ...current, [field]: undefined }));
                onChange(field, e.target.value);
              }}
            />
            {errors[field] ? (
              <span className="aim-tag aim-tag-bad" role="alert">
                {errors[field]}
              </span>
            ) : null}
          </label>
        ))}
      </div>
      <p className="aim-note">
        LinkedIn's six fields are deliberately split into two sets of three: the first three fire LinkedIn's browser Insight Tag, the "(Conversions API)" three feed the server-side send below. LinkedIn
        requires a SEPARATE conversion rule per data source — create one of each kind in Campaign Manager (the second one with its data source set to "Conversions API" / the <code>/conversions</code> API's{" "}
        <code>conversionMethod: CONVERSIONS_API</code>) and paste each rule's own id into its matching field here. They are never the same id.
      </p>
      <label className="aim-field" style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 14 }}>
        <input type="checkbox" checked={sendHashedEmail} onChange={(e) => onSendHashedEmailChange(e.target.checked)} />
        <span>Send hashed email for matching</span>
      </label>
      <p className="aim-note">
        <span className="aim-tag aim-tag-warn">Off by default.</span> Turn this on only after your privacy policy says you share hashed contact details with ad platforms. While off, server-side
        conversions never include a customer's email, IP address or browser (user agent) — only the platform's own first-party click id, when one was set.
      </p>
      {savedAt ? <div className="aim-empty" style={{ textAlign: "left", padding: "10px 0 0" }}>Saved {formatAgo(savedAt)}.</div> : null}
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Paid campaigns (0.9, w2) — `getPaidCampaigns`' report, drawn; and the admin's
// ad-spend import status, manual entry and "ad link tags" helper card.
// ---------------------------------------------------------------------------

/** "$12.34". */
function money(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

interface PaidRow {
  platform: string;
  campaign: string;
  ad: string;
  kind: PaidCampaignKind;
  visits: number;
  conversions: number;
  /** null: no revenue was ever supplied for this name — shown as "—", never as $0.00. */
  revenueCents: number | null;
  spendCents: number;
  /** null: no spend, or no revenue supplied. */
  roas: number | null;
  /** 0–100; null with no visits. */
  conversionRate: number | null;
}

/**
 * The Paid Campaigns / ROAS report from `analytics.getPaidCampaigns`:
 * platform → campaign → ad, spend, visits and — only where the host passed
 * `conversions` to `getPaidCampaigns` — revenue and ROAS. One flat, sortable,
 * exportable table (`DataTable`, so CSV escaping is the package's own
 * `csvCell`/`toCsv`, not re-written here) rather than a nested tree: a
 * campaign with no separate ad tag (utm_content) shows as its own row.
 */
export function PaidCampaigns({ report, title = "Paid campaigns" }: { report: PaidCampaignReport; title?: ReactNode }): ReactElement {
  useStyles();
  const rows: PaidRow[] = report.platforms.flatMap((platform) =>
    platform.campaigns.flatMap((campaign) =>
      campaign.ads.length > 0
        ? campaign.ads.map(
            (ad): PaidRow => ({
              platform: PLATFORM_LABELS[platform.platform],
              campaign: campaign.name,
              ad: ad.name,
              kind: campaign.kind,
              visits: ad.visits,
              conversions: ad.conversions,
              revenueCents: ad.roas === null ? null : ad.revenueCents,
              spendCents: ad.spendCents,
              roas: ad.roas,
              conversionRate: ad.conversionRate,
            }),
          )
        : [
            {
              platform: PLATFORM_LABELS[platform.platform],
              campaign: campaign.name,
              ad: "—",
              kind: campaign.kind,
              visits: campaign.visits,
              conversions: campaign.conversions,
              revenueCents: campaign.roas === null ? null : campaign.revenueCents,
              spendCents: campaign.spendCents,
              roas: campaign.roas,
              conversionRate: campaign.conversionRate,
            },
          ],
    ),
  );
  const noRevenueYet = rows.every((row) => row.roas === null);
  return (
    <Panel
      title={title}
      subtitle={`${money(report.spend.totalCents)} spent in this range${report.spend.manualCents > 0 ? ` (${money(report.spend.manualCents)} hand-entered)` : ""}.${
        noRevenueYet ? " Revenue and ROAS show once your own orders are passed to getPaidCampaigns' `conversions` option — never invented." : ""
      }`}
    >
      <DataTable
        rows={rows}
        csvName="paid-campaigns"
        initialSort={{ key: "spendCents" }}
        empty="No paid spend or paid visits in this range yet."
        columns={[
          { key: "platform", label: "Platform", value: (row) => row.platform },
          { key: "campaign", label: "Campaign", value: (row) => row.campaign },
          { key: "ad", label: "Ad", value: (row) => row.ad },
          { key: "visits", label: "Visits", value: (row) => row.visits, numeric: true, format: "number" },
          { key: "conversionRate", label: "Conv. rate", value: (row) => row.conversionRate, numeric: true, format: "percent" },
          { key: "conversions", label: "Conversions", value: (row) => row.conversions, numeric: true, format: "number" },
          { key: "spendCents", label: "Spend", value: (row) => row.spendCents, numeric: true, render: (row) => money(row.spendCents) },
          { key: "revenueCents", label: "Revenue", value: (row) => row.revenueCents, numeric: true, render: (row) => (row.revenueCents === null ? "—" : money(row.revenueCents)) },
          { key: "roas", label: "ROAS", value: (row) => row.roas, numeric: true, render: (row) => (row.roas === null ? "—" : `${row.roas.toFixed(1)}×`) },
        ]}
      />
    </Panel>
  );
}

/** One platform's ad-spend import (Meta's, today): whether it's configured, and how current it is. Every other platform is manual-only (0.9, w2) — no status to show. */
export interface AdSpendImportStatus {
  configured: boolean;
  /** When the last run finished (ok or skipped), for "Last ran 3 h ago". */
  lastRanAt?: string | null;
  /** The last day it actually has spend through (its `until`), for "Spend through Dec 12". */
  through?: string | null;
}

export interface ManualAdSpendValues {
  platform: AdPlatform;
  /** YYYY-MM-DD. */
  date: string;
  /** What the owner typed, as text (so "12.5" and a stray space don't fight the input while they're typing). */
  dollars: string;
}

/**
 * The ad-spend half of the Paid Campaigns screen: Meta's and (once LinkedIn
 * approves the app's reporting access, 0.10) LinkedIn's own import status
 * ("On"/"Off" plus how current each is), and hand entry for a platform with
 * none (TikTok, Google, Pinterest, and LinkedIn until then —
 * `recordManualAdSpend`) — plus the exact URL tags to paste into each ad's
 * tracking settings, so its clicks join this report by name (see
 * `getPaidCampaigns`' doc comment on name-matching).
 */
export function AdSpendPanel({
  metaStatus,
  linkedinStatus,
  manual,
  onManualChange,
  onManualSave,
  saving = false,
  title = "Ad spend",
}: {
  metaStatus: AdSpendImportStatus;
  /** Left out: the LinkedIn import status row doesn't show at all (an app that hasn't wired it up yet, or whose LinkedIn reporting access LinkedIn hasn't approved). */
  linkedinStatus?: AdSpendImportStatus;
  manual: ManualAdSpendValues;
  onManualChange: (field: keyof ManualAdSpendValues, value: string) => void;
  onManualSave: () => Promise<{ ok: boolean; errors?: readonly string[] } | void>;
  saving?: boolean;
  title?: ReactNode;
}): ReactElement {
  useStyles();
  const [errors, setErrors] = useState<readonly string[]>([]);
  const [saved, setSaved] = useState(false);
  const submit = async () => {
    setSaved(false);
    const result = await onManualSave();
    const next = result?.errors ?? [];
    setErrors(next);
    if (result?.ok !== false) setSaved(true);
  };
  return (
    <Panel title={title} subtitle="Meta's and LinkedIn's spend import on their own (once LinkedIn approves reporting access); enter every other platform's by hand.">
      <div className="aim-health" style={{ marginBottom: 12 }}>
        <span>
          <i className={`aim-dot${metaStatus.configured ? " aim-dot-good" : " aim-dot-bad"}`} />
          Meta: <b style={{ color: "var(--aim-ink)", fontWeight: 600 }}>{metaStatus.configured ? "On" : "Off — set META_AD_ACCOUNT_ID and META_MARKETING_ACCESS_TOKEN in the hosting provider"}</b>
        </span>
        {metaStatus.configured ? (
          <>
            <span>
              Last ran <b style={{ color: "var(--aim-ink)", fontWeight: 600 }}>{formatAgo(metaStatus.lastRanAt)}</b>
            </span>
            {metaStatus.through ? (
              <span>
                Spend through <b style={{ color: "var(--aim-ink)", fontWeight: 600 }}>{metaStatus.through}</b>
              </span>
            ) : null}
          </>
        ) : null}
      </div>
      {linkedinStatus ? (
        <div className="aim-health" style={{ marginBottom: 12 }}>
          <span>
            <i className={`aim-dot${linkedinStatus.configured ? " aim-dot-good" : " aim-dot-bad"}`} />
            LinkedIn:{" "}
            <b style={{ color: "var(--aim-ink)", fontWeight: 600 }}>
              {linkedinStatus.configured ? "On" : "Off — set LINKEDIN_AD_ACCOUNT_ID and LINKEDIN_MARKETING_ACCESS_TOKEN once LinkedIn approves reporting access"}
            </b>
          </span>
          {linkedinStatus.configured ? (
            <>
              <span>
                Last ran <b style={{ color: "var(--aim-ink)", fontWeight: 600 }}>{formatAgo(linkedinStatus.lastRanAt)}</b>
              </span>
              {linkedinStatus.through ? (
                <span>
                  Spend through <b style={{ color: "var(--aim-ink)", fontWeight: 600 }}>{linkedinStatus.through}</b>
                </span>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
      <div className="aim-form-grid">
        <label className="aim-field">
          <span>Platform</span>
          <select value={manual.platform} onChange={(event) => onManualChange("platform", event.target.value)}>
            {AD_PLATFORMS.map((platform) => (
              <option key={platform} value={platform}>
                {PLATFORM_LABELS[platform]}
              </option>
            ))}
          </select>
        </label>
        <label className="aim-field">
          <span>Day</span>
          <input type="date" value={manual.date} onChange={(event) => onManualChange("date", event.target.value)} />
        </label>
        <label className="aim-field">
          <span>Spend that day ($)</span>
          <input type="text" inputMode="decimal" placeholder="0.00" value={manual.dollars} onChange={(event) => onManualChange("dollars", event.target.value)} />
        </label>
      </div>
      {errors.length > 0 ? (
        <div className="aim-tag aim-tag-bad" role="alert" style={{ marginTop: 10 }}>
          {errors.join(" ")}
        </div>
      ) : null}
      <button type="button" className="aim-btn aim-btn-primary" style={{ marginTop: 10 }} disabled={saving} onClick={() => void submit()}>
        {saving ? "Saving…" : "Save this day's spend"}
      </button>
      {saved && errors.length === 0 ? <div className="aim-empty" style={{ textAlign: "left", padding: "10px 0 0" }}>Saved.</div> : null}
      <details className="aim-help" style={{ marginTop: 16 }}>
        <summary>Ad link tags — paste these into each ad so its clicks join this report</summary>
        {AD_LINK_TAGS.map((tag) => (
          <div key={tag.platform} className="aim-ready-row" style={{ display: "block", padding: "8px 0" }}>
            <div className="aim-ready-title">{tag.label}</div>
            <pre className="aim-code">{tag.params}</pre>
            <div className="aim-ready-detail">{tag.where}</div>
          </div>
        ))}
        <p className="aim-note">
          Google Ads, Pinterest and LinkedIn aren&rsquo;t listed: tag their links by hand with utm_source/utm_medium/utm_campaign/utm_content, spelled exactly
          as the campaign and ad are named in that platform &mdash; a mismatch is the single most common reason spend doesn&rsquo;t join to visits. (LinkedIn
          does have real dynamic macros, but only through its adTrackingParameters API, not a pasteable Campaign Manager field &mdash; see
          AD_LINK_TAGS&rsquo; own comment in @adminigloo/analytics/ad-platforms.)
        </p>
      </details>
    </Panel>
  );
}

// 0.3: the drop-in website screens and their transport.
export * from "./website-ui.js";
