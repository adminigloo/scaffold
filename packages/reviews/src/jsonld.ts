import { shortName, shortQuote } from "./quotes.js";

/**
 * AGGREGATE RATING AND REVIEW, FOR A PRODUCT'S JSON-LD — only when at least
 * one real review backs it. Pure: no database, no `@adminigloo/seo` import
 * (this package stays installable with no SEO package at all). The shape
 * matches `@adminigloo/seo`'s `ProductInput`/`SoftwareApplicationInput`
 * field-for-field, so the result spreads straight into either:
 *
 *   product(site, { path, name, offers, ...productReviewJsonLd(rows) })
 *
 * NEVER A MADE-UP RATING. `rows` must already be this tenant's rows (a
 * `listReviews` or a raw query); only `status === "approved" && !isTest`
 * ones count. Zero of those returns `{}` — no `aggregateRating`, no
 * `review` — so a product with no real reviews yet never claims one to
 * Google. `review` is left out too when none of the counted rows has text
 * to quote (a 5-star tap with no words still raises the average, but there
 * is nothing to show as a snippet).
 */

export interface ReviewJsonLdRow {
  readonly rating: number;
  readonly status: string;
  readonly isTest: boolean;
  readonly body?: string | null;
  readonly reviewerName: string;
  readonly createdAt?: Date | string | null;
}

/** Field-for-field `@adminigloo/seo`'s `AggregateRatingInput`. */
export interface AggregateRatingJsonLd {
  readonly value: number;
  readonly count: number;
  readonly countOf: "review";
}

/** Field-for-field `@adminigloo/seo`'s `ReviewInput` (a subset: author, rating, body, datePublished). */
export interface ReviewInputJsonLd {
  readonly author: string;
  readonly rating: number;
  readonly body: string;
  readonly datePublished?: string;
}

export interface ProductReviewJsonLd {
  readonly aggregateRating?: AggregateRatingJsonLd;
  readonly reviews?: readonly ReviewInputJsonLd[];
}

export interface ProductReviewJsonLdOptions {
  /** At most this many sample reviews in the `review` array. Default 5. */
  readonly limit?: number;
  /** Longest a sampled review's body is cut to. Default 300 (longer than a storefront quote — this is the review snippet, not the short card). */
  readonly bodyMaxChars?: number;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function isoDate(value: Date | string | null | undefined): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString().slice(0, 10);
}

/**
 * `{}` with no real approved reviews; `{ aggregateRating }` with real
 * ratings but none worth quoting; `{ aggregateRating, reviews }` once at
 * least one has text. `aggregateRating.count` is every real approved
 * rating, not only the ones quoted — the average Google shows should match
 * what every real rating of this product averages to.
 */
export function productReviewJsonLd(rows: readonly ReviewJsonLdRow[], options: ProductReviewJsonLdOptions = {}): ProductReviewJsonLd {
  const real = rows.filter((row) => row.status === "approved" && !row.isTest);
  if (real.length === 0) return {};
  const value = round1(real.reduce((sum, row) => sum + row.rating, 0) / real.length);
  const aggregateRating: AggregateRatingJsonLd = { value, count: real.length, countOf: "review" };

  const limit = Math.max(1, Math.min(options.limit ?? 5, 20));
  const bodyMax = Math.max(1, options.bodyMaxChars ?? 300);
  const withText = real.filter((row) => (row.body ?? "").trim() !== "");
  if (withText.length === 0) return { aggregateRating };

  const reviews: ReviewInputJsonLd[] = withText.slice(0, limit).map((row) => ({
    author: shortName(row.reviewerName) || "Verified customer",
    rating: row.rating,
    body: shortQuote(row.body!.trim(), bodyMax),
    ...(isoDate(row.createdAt) ? { datePublished: isoDate(row.createdAt) } : {}),
  }));
  return { aggregateRating, reviews };
}
