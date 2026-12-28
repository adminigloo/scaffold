import { and, count, desc, eq, lt, or, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { reviewsTables as defaultTables, type ReviewRow, type ReviewsTables } from "./schema.js";
import { MIN_REVIEW_QUOTES, toReviewQuotes, type ReviewQuote, type ReviewQuoteSourceRow } from "./quotes.js";
import { isReviewStatus, type ReviewStatus } from "./types.js";

/**
 * THE REVIEW LIST'S RULES (reviews 0.1). Every function takes the business
 * (`tenantId`) and reads and writes inside it only: a review id of another
 * tenant's is "not found", exactly like one that doesn't exist.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ReviewsDb = PgDatabase<any, any, any>;

export type ReviewsErrorCode = "invalid_input" | "not_found";

/** A refusal the owner (or the handler calling this) reads as is, in plain words. */
export class ReviewsError extends Error {
  readonly name = "ReviewsError";
  constructor(
    readonly code: ReviewsErrorCode,
    message: string,
  ) {
    super(message);
  }
}

// Exported so `./public-handlers.ts`'s zod schema enforces the SAME bounds a
// submission hits here — one number each, never two that could drift apart.
export const REVIEW_TITLE_MAX = 120;
export const REVIEW_BODY_MAX = 4_000;
export const REVIEW_NAME_MAX = 80;
export const REVIEW_REJECTION_REASON_MAX = 500;
export const REVIEW_REF_MAX = 200;
const TITLE_MAX = REVIEW_TITLE_MAX;
const BODY_MAX = REVIEW_BODY_MAX;
const NAME_MAX = REVIEW_NAME_MAX;
const REASON_MAX = REVIEW_REJECTION_REASON_MAX;
const REF_MAX = REVIEW_REF_MAX;

function tablesOf(tables: ReviewsTables | undefined): ReviewsTables {
  return tables ?? defaultTables;
}

function requireTenant(tenantId: string): void {
  if (typeof tenantId !== "string" || tenantId.trim() === "") throw new ReviewsError("invalid_input", "A review needs the business it belongs to.");
}

function cleanText(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed.slice(0, max);
}

export interface CreateReviewInput {
  readonly rating: number;
  readonly title?: string | null;
  readonly body?: string | null;
  /** The name shown with the review. Required: a quote with no name to attribute is never useful. */
  readonly reviewerName: string;
  /** The order this review came from, if any. No FK, no verification here — the caller vouches for it (or leaves it out). */
  readonly orderId?: string | null;
  readonly userId?: string | null;
  /** A staff dry run or a test send. Default false. */
  readonly isTest?: boolean;
}

function validateCreate(input: CreateReviewInput): { rating: number; title: string | null; body: string | null; reviewerName: string; orderId: string | null; userId: string | null; isTest: boolean } {
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
    throw new ReviewsError("invalid_input", "Rating must be a whole number from 1 to 5.");
  }
  const reviewerName = cleanText(input.reviewerName, NAME_MAX);
  if (!reviewerName) throw new ReviewsError("invalid_input", "A reviewer name is required.");
  return {
    rating: input.rating,
    title: cleanText(input.title, TITLE_MAX),
    body: cleanText(input.body, BODY_MAX),
    reviewerName,
    orderId: cleanText(input.orderId, REF_MAX),
    userId: cleanText(input.userId, REF_MAX),
    isTest: input.isTest ?? false,
  };
}

/** A new review, always "pending" (moderation decides whether it's ever shown). */
export async function createReview(db: ReviewsDb, tenantId: string, input: CreateReviewInput, tables?: ReviewsTables): Promise<ReviewRow> {
  requireTenant(tenantId);
  const values = validateCreate(input);
  const t = tablesOf(tables).reviews;
  const [row] = await db
    .insert(t)
    .values({ tenantId, status: "pending", ...values })
    .returning();
  return row as ReviewRow;
}

/** One of this business's reviews; null for another tenant's id, exactly like one that doesn't exist. */
export async function getReview(db: ReviewsDb, tenantId: string, id: string, tables?: ReviewsTables): Promise<ReviewRow | null> {
  const t = tablesOf(tables).reviews;
  const [row] = (await db
    .select()
    .from(t)
    .where(and(eq(t.tenantId, tenantId), eq(t.id, id)))
    .limit(1)) as ReviewRow[];
  return row ?? null;
}

export interface ListReviewsOptions {
  /** Filter to one status; omitted lists every status. */
  readonly status?: ReviewStatus;
  readonly cursor?: string | null;
  /** Default 50, at most 200. */
  readonly limit?: number;
}

export interface ListReviewsResult {
  readonly reviews: readonly ReviewRow[];
  readonly nextCursor: string | null;
}

/** The moderation queue: this business's reviews, newest first, optionally filtered to one status. */
export async function listReviews(db: ReviewsDb, tenantId: string, options: ListReviewsOptions = {}, tables?: ReviewsTables): Promise<ListReviewsResult> {
  const t = tablesOf(tables).reviews;
  const limit = Math.max(1, Math.min(options.limit ?? 50, 200));
  const conditions = [eq(t.tenantId, tenantId)];
  if (options.status) conditions.push(eq(t.status, options.status));
  if (options.cursor) {
    const [cursorRow] = (await db.select({ createdAt: t.createdAt, id: t.id }).from(t).where(and(eq(t.tenantId, tenantId), eq(t.id, options.cursor))).limit(1)) as {
      createdAt: Date;
      id: string;
    }[];
    if (cursorRow) conditions.push(or(lt(t.createdAt, cursorRow.createdAt), and(eq(t.createdAt, cursorRow.createdAt), lt(t.id, cursorRow.id)))!);
  }
  const rows = (await db
    .select()
    .from(t)
    .where(and(...conditions))
    .orderBy(desc(t.createdAt), desc(t.id))
    .limit(limit + 1)) as ReviewRow[];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return { reviews: page, nextCursor: hasMore ? page[page.length - 1]!.id : null };
}

/** How many of this business's reviews are in one status — handy for "3 waiting" on a moderation tab. */
export async function countReviewsByStatus(db: ReviewsDb, tenantId: string, status: ReviewStatus, tables?: ReviewsTables): Promise<number> {
  const t = tablesOf(tables).reviews;
  const [row] = (await db.select({ total: count() }).from(t).where(and(eq(t.tenantId, tenantId), eq(t.status, status)))) as { total: number }[];
  return row?.total ?? 0;
}

async function transition(
  db: ReviewsDb,
  tenantId: string,
  id: string,
  set: Record<string, unknown>,
  tables: ReviewsTables | undefined,
): Promise<ReviewRow | null> {
  const t = tablesOf(tables).reviews;
  const [row] = (await db
    .update(t)
    .set({ ...set, updatedAt: new Date() })
    .where(and(eq(t.tenantId, tenantId), eq(t.id, id)))
    .returning()) as ReviewRow[];
  return row ?? null;
}

/** Approve a pending (or previously rejected/hidden) review. Clears any rejection reason. null for another tenant's id. */
export async function approveReview(db: ReviewsDb, tenantId: string, id: string, moderatedBy: string | null = null, tables?: ReviewsTables): Promise<ReviewRow | null> {
  return transition(db, tenantId, id, { status: "approved", moderatedBy, moderatedAt: new Date(), rejectionReason: null }, tables);
}

/** Reject a review, with an optional reason staff gave. null for another tenant's id. */
export async function rejectReview(
  db: ReviewsDb,
  tenantId: string,
  id: string,
  moderatedBy: string | null = null,
  reason?: string | null,
  tables?: ReviewsTables,
): Promise<ReviewRow | null> {
  return transition(db, tenantId, id, { status: "rejected", moderatedBy, moderatedAt: new Date(), rejectionReason: cleanText(reason, REASON_MAX) }, tables);
}

/** Hide a review that was once shown (or never should be). null for another tenant's id. */
export async function hideReview(db: ReviewsDb, tenantId: string, id: string, moderatedBy: string | null = null, tables?: ReviewsTables): Promise<ReviewRow | null> {
  return transition(db, tenantId, id, { status: "hidden", moderatedBy, moderatedAt: new Date() }, tables);
}

/** Feature or unfeature a review — shown first in quote ordering while featured. null for another tenant's id. */
export async function setReviewFeatured(
  db: ReviewsDb,
  tenantId: string,
  id: string,
  featured: boolean,
  moderatedBy: string | null = null,
  tables?: ReviewsTables,
): Promise<ReviewRow | null> {
  return transition(db, tenantId, id, { featured, featuredAt: featured ? new Date() : null, moderatedBy }, tables);
}

export interface ListReviewQuotesOptions {
  /** At most this many quotes. Default 3. */
  readonly limit?: number;
  /** Below this many qualifying reviews, an empty list. Default `MIN_REVIEW_QUOTES`. */
  readonly minimum?: number;
  readonly tables?: ReviewsTables;
}

/**
 * This business's quotable reviews, ready for `./ui`'s `HomeReviewQuotes` or
 * `InlineReviewQuote` — approved, real, with text, featured first then
 * highest rated then newest, empty below the threshold. Reads at least
 * `minimum` rows to know whether there are enough, even when `limit` is
 * smaller.
 */
export async function listReviewQuotes(db: ReviewsDb, tenantId: string, options: ListReviewQuotesOptions = {}): Promise<ReviewQuote[]> {
  const t = tablesOf(options.tables).reviews;
  const limit = Math.max(1, Math.min(options.limit ?? 3, 20));
  const minimum = options.minimum ?? MIN_REVIEW_QUOTES;
  const rows = (await db
    .select({ id: t.id, rating: t.rating, body: t.body, status: t.status, isTest: t.isTest, orderId: t.orderId, reviewerName: t.reviewerName })
    .from(t)
    .where(and(eq(t.tenantId, tenantId), eq(t.status, "approved"), eq(t.isTest, false), sql`length(trim(coalesce(${t.body}, ''))) > 0`))
    .orderBy(desc(t.featured), desc(t.rating), desc(t.createdAt), desc(t.id))
    .limit(Math.max(limit, minimum))) as ReviewQuoteSourceRow[];
  return toReviewQuotes(rows, { limit, minimum });
}

export { isReviewStatus };
