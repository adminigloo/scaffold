import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { createdAt, idColumn, updatedAt } from "@adminigloo/db";
import type { ReviewStatus } from "./types.js";

/**
 * ONE TABLE: a customer's review of the business (or of whatever the host
 * app links it to — an order, a stay, a job). Tenant-scoped (plain text
 * `tenant_id`, no FK — the tenants table lives in @adminigloo/tenancy and an
 * install may not have it); a single-business site writes one constant id
 * ("primary", like every other package's), a multi-tenant one writes the
 * company in the path.
 *
 * NO PRODUCT LINK ON PURPOSE. This package reviews the business, not a
 * catalog item — every project has a business to review; not every project
 * has `@adminigloo/catalog`. A shop that wants per-product reviews reads
 * `orderId` back to its own order and filters there; this table doesn't
 * know what was bought.
 *
 * `order_id` and `user_id` are plain text, no FK, like `customer_links.ref_id`
 * — the record they point at lives in a package this one doesn't depend on.
 * `is_verified_buyer` is never its own column: it is computed as
 * `Boolean(orderId)` wherever a review is shown (./quotes' `toReviewQuotes`),
 * so there is no "verified" flag an admin screen could ever be given a button
 * to flip — a review earns it by being tied to a real order, or it doesn't.
 *
 * TABLE NAME comes from `defineReviewsTables({ prefix })`. The default,
 * `""`, names it plainly `reviews` — change it only if your own app already
 * has a table of that name.
 */

/** The default (empty) prefix: the plain table name `reviews`. */
export const DEFAULT_REVIEWS_PREFIX = "";

/** Postgres truncates identifiers past 63 bytes, which makes drizzle-kit see a rename on every push. */
const PG_MAX_IDENTIFIER = 63;

export interface DefineReviewsTablesOptions {
  /**
   * Prepended to the table name and its indexes. Default `""` — the plain
   * name `reviews`. Lower-case letters, digits and underscores, at most 32
   * characters; end it with `_` yourself if you want one ("aig_"), so
   * `reviews` becomes `aig_reviews`, not `aigreviews`.
   */
  prefix?: string;
}

function assertValidPrefix(prefix: string): void {
  const empty = prefix.length === 0;
  const shaped = /^[a-z_][a-z0-9_]*$/.test(prefix);
  if (typeof prefix !== "string" || prefix.length > 32 || !(empty || shaped)) {
    throw new Error(
      `@adminigloo/reviews: table prefix must be empty, or lower-case letters, digits and underscores starting with a letter or underscore, at most 32 characters (got ${JSON.stringify(prefix)}).`,
    );
  }
}

/** The reviews table under `prefix`. Every table, index and check name is built from it. */
export function defineReviewsTables(options: DefineReviewsTablesOptions = {}) {
  const prefix = options.prefix ?? DEFAULT_REVIEWS_PREFIX;
  assertValidPrefix(prefix);
  const name = (suffix: string) => {
    const full = `${prefix}${suffix}`;
    if (full.length > PG_MAX_IDENTIFIER) {
      throw new Error(`@adminigloo/reviews: table/index name "${full}" is longer than Postgres' ${PG_MAX_IDENTIFIER}-character limit. Use a shorter prefix.`);
    }
    return full;
  };

  const reviews = pgTable(
    name("reviews"),
    {
      id: idColumn(),
      tenantId: text("tenant_id").notNull(),
      rating: integer("rating").notNull(),
      title: text("title"),
      body: text("body"),
      /** pending (default) | approved | rejected | hidden. See ./types ReviewStatus. */
      status: text("status").$type<ReviewStatus>().notNull().default("pending"),
      /** Left by a test send or a staff dry run. Never shown on the storefront, never counted in a rating or a quote. */
      isTest: boolean("is_test").notNull().default(false),
      /** Shown first in the quote ordering, ahead of rating and recency. */
      featured: boolean("featured").notNull().default(false),
      featuredAt: timestamp("featured_at", { withTimezone: true }),
      /** The order it came from, if any — no FK (@adminigloo/commerce or the host's own orders may not be installed). "Verified" is `Boolean(orderId)`, computed, never stored. */
      orderId: text("order_id"),
      /** The signed-in account it came from, if any — no FK, same reason as `orderId`. */
      userId: text("user_id"),
      /** The name shown with the review, exactly as the reviewer (or the host, from their account) gave it. Quotes shorten it to a first name and last initial (./quotes' `shortName`); this column keeps the full name for staff. */
      reviewerName: text("reviewer_name").notNull(),
      moderatedBy: text("moderated_by"),
      moderatedAt: timestamp("moderated_at", { withTimezone: true }),
      /** Set only when `status` is "rejected"; cleared on any other transition. */
      rejectionReason: text("rejection_reason"),
      createdAt: createdAt(),
      updatedAt: updatedAt(),
    },
    (t) => [
      check(name("reviews_rating_range"), sql`${t.rating} between 1 and 5`),
      check(name("reviews_status_known"), sql`${t.status} in ('pending', 'approved', 'rejected', 'hidden')`),
      index(name("reviews_tenant_status_idx")).on(t.tenantId, t.status, t.createdAt),
      // The quote query's own shape: approved, real, filtered on tenant and status, ordered featured/rating/recency.
      index(name("reviews_quote_idx")).on(t.tenantId, t.status, t.isTest, t.featured, t.rating, t.createdAt),
    ],
  );

  return { prefix, reviews };
}

export type ReviewsTables = ReturnType<typeof defineReviewsTables>;

/** The default-prefix table, ready to import directly. */
export const reviewsTables: ReviewsTables = defineReviewsTables();
export const reviews = reviewsTables.reviews;

export type ReviewRow = typeof reviews.$inferSelect;
export type ReviewInsert = typeof reviews.$inferInsert;
