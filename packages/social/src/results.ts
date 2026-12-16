/**
 * HOW A POST DID (social 0.11). Two kinds of numbers, kept apart because they
 * come from different places and mean different things:
 *
 *   - The platform's own numbers (reach, likes, comments, shares, saves), read
 *     off the post by a person at 24 hours and at 7 days and typed in, per
 *     platform (`PostMetrics`, on the row). No platform API is called: the
 *     package posts nothing and reads nothing from any platform.
 *   - What the app measured itself (`PostResults`): visits that arrived through
 *     the post's tagged link (`utm_content` is the post's key) and what those
 *     visitors did after, by the app's own analytics. The app names each
 *     measure; the package only shows them.
 *
 * Pure: the handler and the screens share these.
 */

/** When the numbers were read: a day after posting, and a week after. */
export const METRIC_TIMES = ["24h", "7d"] as const;
export type MetricTime = (typeof METRIC_TIMES)[number];

/** The platform's own numbers a person can read off a post. */
export const METRIC_FIELDS = ["reach", "likes", "comments", "shares", "saves"] as const;
export type MetricField = (typeof METRIC_FIELDS)[number];

/** What to call each one on the screen. */
export const METRIC_LABELS: Readonly<Record<MetricField, string>> = {
  reach: "Reach",
  likes: "Likes",
  comments: "Comments",
  shares: "Shares",
  saves: "Saves",
};

/** One reading: the numbers a person typed, and when they saved them. */
export type PostNumbers = Readonly<Partial<Record<MetricField, number>>> & { readonly savedAt: string };

/** A platform's readings for one post, at 24 hours and at 7 days, as far as they've been typed. */
export type PostMetrics = Readonly<Partial<Record<MetricTime, PostNumbers>>>;

/** One thing the app measured for a post ("Visits": 12), with an optional line under it. */
export interface PostResultMeasure {
  readonly label: string;
  readonly value: number;
  readonly hint?: string;
}

/** What the app measured for one post, every platform of it together. */
export interface PostResults {
  readonly measures: readonly PostResultMeasure[];
  /** How the app counts them ("Within 30 days of a visitor's first click"), once, under the numbers. */
  readonly note?: string;
}

/** The most a number can be: a platform's reach in the hundreds of millions, never more. */
const METRIC_MAX = 1_000_000_000;

/** A reading from anything a request sent: whole numbers from 0 up, the fields known, at least one of them. */
export function readPostNumbers(body: unknown): { readonly ok: true; readonly numbers: Readonly<Partial<Record<MetricField, number>>> } | { readonly ok: false; readonly error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Send the numbers as { reach, likes, … }." };
  const raw = body as Record<string, unknown>;
  const out: Partial<Record<MetricField, number>> = {};
  for (const field of METRIC_FIELDS) {
    const value = raw[field];
    if (value === undefined || value === null || value === "") continue;
    const n = typeof value === "number" ? value : typeof value === "string" ? Number(value.replace(/[,\s]/g, "")) : Number.NaN;
    if (!Number.isInteger(n) || n < 0 || n > METRIC_MAX) return { ok: false, error: `${METRIC_LABELS[field]} has to be a whole number from 0 up.` };
    out[field] = n;
  }
  if (!Object.keys(out).length) return { ok: false, error: "Type at least one number." };
  return { ok: true, numbers: out };
}

/** A stored value as metrics: only the times and fields known, so a hand-edited row never breaks the screen. */
export function postMetricsOf(value: unknown): PostMetrics | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out: Partial<Record<MetricTime, PostNumbers>> = {};
  for (const time of METRIC_TIMES) {
    const reading = (value as Record<string, unknown>)[time];
    if (!reading || typeof reading !== "object") continue;
    const r = reading as Record<string, unknown>;
    const numbers: Partial<Record<MetricField, number>> = {};
    for (const field of METRIC_FIELDS) if (typeof r[field] === "number" && Number.isFinite(r[field])) numbers[field] = r[field] as number;
    out[time] = { ...numbers, savedAt: typeof r.savedAt === "string" ? r.savedAt : "" };
  }
  return Object.keys(out).length ? out : null;
}

/** The latest reading there is: a week's when it's in, else a day's. */
export function latestReading(metrics: PostMetrics | null | undefined): { readonly at: MetricTime; readonly numbers: PostNumbers } | null {
  if (metrics?.["7d"]) return { at: "7d", numbers: metrics["7d"] };
  if (metrics?.["24h"]) return { at: "24h", numbers: metrics["24h"] };
  return null;
}

/**
 * Which reading is due, if any: a day after posting with none for 24 hours
 * yet, or a week after with none for 7 days. None before a day has passed.
 */
export function readingDue(postedAt: string | null, metrics: PostMetrics | null | undefined, now: Date): MetricTime | null {
  if (!postedAt) return null;
  const posted = Date.parse(postedAt);
  if (Number.isNaN(posted)) return null;
  const age = now.getTime() - posted;
  if (age >= 7 * 86_400_000 && !metrics?.["7d"]) return "7d";
  if (age >= 86_400_000 && !metrics?.["24h"] && !metrics?.["7d"]) return "24h";
  return null;
}
