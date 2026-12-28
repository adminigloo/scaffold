/**
 * The one thing both ./schema (the column) and everything else (the store,
 * the handlers, the wire types) need to agree on, with no drizzle import —
 * so a client component can read `ReviewStatus` without pulling in
 * `drizzle-orm/pg-core`.
 */

export const REVIEW_STATUSES = ["pending", "approved", "rejected", "hidden"] as const;

export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export function isReviewStatus(value: unknown): value is ReviewStatus {
  return typeof value === "string" && (REVIEW_STATUSES as readonly string[]).includes(value);
}
