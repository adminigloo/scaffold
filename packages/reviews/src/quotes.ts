/**
 * REAL REVIEW QUOTES, OR NOTHING (reviews 0.1). Pure — no database, no
 * React: rows in, quotes out. Ported from a production storefront's own
 * `reviewQuotes.ts`/`toReviewQuotes`, generalized off a product so any
 * project can quote its reviews.
 *
 * THE RULE THESE EXIST TO ENFORCE: a quote is only ever a real, approved,
 * non-test review with text to quote. Below `MIN_REVIEW_QUOTES` there is no
 * lone quote, no "no reviews yet" placeholder and no made-up example —
 * `toReviewQuotes` returns `[]`, and the two display components on `./ui`
 * render nothing for an empty list. Never raise the bar by hand per call;
 * if a page needs its own minimum, it still never shows a single real quote
 * alone below two.
 */

/** Fewer than this many quotable reviews: no strip, no quote, no placeholder. */
export const MIN_REVIEW_QUOTES = 2;

/** Longest quote shown, in characters (cut at a word, with "…"). */
export const QUOTE_MAX_CHARS = 160;

/** One quote as a storefront or marketing page shows it. */
export interface ReviewQuote {
  readonly id: string;
  /** The review's body, shortened (`shortQuote`). */
  readonly quote: string;
  /** First name and last initial only, e.g. "Jane D." (`shortName`). */
  readonly name: string;
  readonly rating: number;
  /** Computed, never stored: this review is tied to a real order. */
  readonly isVerifiedBuyer: boolean;
}

/** One line, cut at a word boundary with "…" when longer than `max`. Never cuts mid-word. */
export function shortQuote(text: string, max: number = QUOTE_MAX_CHARS): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  const kept = lastSpace > max / 2 ? cut.slice(0, lastSpace) : cut;
  return `${kept.replace(/[\s,;:.\-–—]+$/, "")}…`;
}

function capitalizeFirst(word: string): string {
  return word ? word.charAt(0).toUpperCase() + word.slice(1) : word;
}

/**
 * A full name, shortened for public display: "Jane D." from "jane doe",
 * "Jane" from a single name, "" for nothing. The staff-facing `reviewerName`
 * column keeps the full name; only this shortened form is ever quoted.
 */
export function shortName(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  const first = capitalizeFirst(parts[0]!);
  const last = parts.length > 1 ? parts[parts.length - 1]! : "";
  const initial = last ? ` ${last.charAt(0).toUpperCase()}.` : "";
  return `${first}${initial}`;
}

/** True when there are enough quotes to show any. */
export function hasEnoughQuotes(quotes: readonly unknown[], minimum: number = MIN_REVIEW_QUOTES): boolean {
  return quotes.length >= minimum;
}

/** A review row exactly as `toReviewQuotes` needs it — the shape `./reviews`' `listReviewQuotes` queries. */
export interface ReviewQuoteSourceRow {
  readonly id: string;
  readonly rating: number;
  readonly body: string | null;
  readonly status: string;
  readonly isTest: boolean;
  readonly orderId: string | null;
  readonly reviewerName: string;
}

/**
 * Rows to quotes, in the rows' own order (sort in the query: featured first,
 * then rating, then newest — `./reviews`' `listReviewQuotes` does this).
 * Keeps only approved, real (not test) reviews with text to quote; empty
 * when fewer than `minimum` qualify, so a page never shows a single real
 * quote alone. Never more than `limit`.
 */
export function toReviewQuotes(rows: readonly ReviewQuoteSourceRow[], options: { limit?: number; minimum?: number } = {}): ReviewQuote[] {
  const minimum = options.minimum ?? MIN_REVIEW_QUOTES;
  const limit = options.limit ?? 3;
  const quotes: ReviewQuote[] = [];
  for (const row of rows) {
    if (row.status !== "approved" || row.isTest) continue;
    const text = row.body?.trim();
    if (!text) continue;
    quotes.push({
      id: row.id,
      quote: shortQuote(text),
      name: shortName(row.reviewerName),
      rating: row.rating,
      isVerifiedBuyer: Boolean(row.orderId),
    });
  }
  return quotes.length >= minimum ? quotes.slice(0, limit) : [];
}
