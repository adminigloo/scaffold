/**
 * CALENDAR DAYS (social 0.10): a post's day is a plain date in the
 * business's own time zone ("2026-12-21"), so every sum here is on dates
 * written that way, never on a reader's clock. Pure: the handler checks a
 * planned day with these, and the calendar lays out its weeks with them.
 */

/** How far ahead a post can be planned: a year. */
export const PLAN_AHEAD_DAYS = 365;

/** The most days one calendar read covers: a month's grid is six weeks at most. */
export const CALENDAR_MAX_DAYS = 42;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real date written YYYY-MM-DD ("2026-02-30" isn't one). */
export function isDay(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const m = DAY.exec(value);
  if (!m) return false;
  const at = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return at.toISOString().slice(0, 10) === value;
}

const toUtc = (day: string) => Date.parse(`${day}T00:00:00Z`);
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The day `n` days after (or, negative, before) `day`. */
export function addDays(day: string, n: number): string {
  return fromUtc(toUtc(day) + n * 86_400_000);
}

/** Whole days from `a` to `b` (negative when `b` is earlier). */
export function daysBetween(a: string, b: string): number {
  return Math.round((toUtc(b) - toUtc(a)) / 86_400_000);
}

/** 0 for Sunday through 6 for Saturday. */
export function weekdayOf(day: string): number {
  return new Date(toUtc(day)).getUTCDay();
}

/** The Sunday a week starts on (the US calendar's week). */
export function weekStart(day: string): string {
  return addDays(day, -weekdayOf(day));
}

/** The first of `day`'s month. */
export function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

/** The first of the month `n` months after `day`'s. */
export function addMonths(day: string, n: number): string {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7)) - 1 + n;
  return fromUtc(Date.UTC(y + Math.floor(m / 12), ((m % 12) + 12) % 12, 1));
}

/** The days a calendar shows for a week or a month: whole weeks, Sunday to Saturday. */
export function calendarRange(view: "week" | "month", anchor: string): { readonly from: string; readonly to: string } {
  if (view === "week") {
    const from = weekStart(anchor);
    return { from, to: addDays(from, 6) };
  }
  const first = monthStart(anchor);
  const last = addDays(addMonths(anchor, 1), -1);
  return { from: weekStart(first), to: addDays(weekStart(last), 6) };
}

/** Every day from `from` to `to`, both included. */
export function daysFrom(from: string, to: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= to && out.length <= 400; day = addDays(day, 1)) out.push(day);
  return out;
}

/** Can a post be planned for `day`, as of `today`: today, or any day up to a year ahead. */
export function plannable(day: unknown, today: string): day is string {
  return isDay(day) && day >= today && day <= addDays(today, PLAN_AHEAD_DAYS);
}

/** What the screens say when a day isn't from today to a year ahead. */
export const PLAN_AHEAD_WORDS = "Pick a day from today to a year ahead.";

/** The post an app's day rule is asked about (social 0.13): what it's about, its kind, and the day it's planned for now. */
export interface DayRulePost {
  readonly key: string;
  readonly kind: string;
  readonly day: string;
}

/**
 * THE APP'S OWN RULE FOR A POST'S DAY (social 0.13), beside the year-ahead
 * one: why `day` won't do for this post, as a sentence a person reads
 * ("… is for Christmas, which ends Fri Dec 25. Pick a day by then."), or
 * null when it will. Pure and synchronous, so the one rule runs in the
 * browser (Change day, the calendar's drop) and on the server (the move
 * route, `createSocialAdminHandlers({ dayRule })`), and the screen says
 * what the server would. Only asked about a day that's plannable.
 */
export type DayRule = (post: DayRulePost, day: string) => string | null;

/**
 * Why `post` can't be planned for `day` as of `today`: the year-ahead rule's
 * words, the app's rule's own, or null. For a screen: a rule that throws is
 * read past here (the server asks it again and answers for itself).
 */
export function dayRefusal(post: DayRulePost, day: string, today: string, rule?: DayRule | null): string | null {
  if (!plannable(day, today)) return PLAN_AHEAD_WORDS;
  if (!rule) return null;
  try {
    const said = rule(post, day);
    return typeof said === "string" && said.trim() ? said.trim() : null;
  } catch {
    return null;
  }
}
