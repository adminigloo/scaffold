/**
 * The estimator's day: midnight UTC, whatever the business's zone. The AI
 * budget, the per-visitor reading count, the requester salt (requester.ts)
 * and the photo-request log (photo-log.ts) all turn over at this instant, so
 * "today" means the same thing everywhere in the package. No imports, so
 * any module can use it without a cycle.
 */

/** One day, in milliseconds. */
export const DAY_MS = 24 * 60 * 60 * 1000;

/** The start of the UTC day `now` is in: the AI budget's day, whatever the business's zone. */
export function utcDayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** "2026-11-28": the UTC day `at` falls in. */
export function utcDayKey(at: Date): string {
  return utcDayStart(at).toISOString().slice(0, 10);
}
