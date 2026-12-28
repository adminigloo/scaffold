/**
 * @adminigloo/reviews — customer review proof: real, approved reviews only,
 * surfaced as short quotes, or nothing at all below a threshold. Never a
 * placeholder, never a made-up quote.
 *
 *   const { handle } = createReviewsAdminHandlers({ db, resolveTenant, authorize }); // ./server
 *   const quotes = await listReviewQuotes(db, tenantId);                             // ./server
 *   <HomeReviewQuotes quotes={quotes} />                                             // ./ui
 *
 * The root is pure (no query builder, safe in a browser): the review-quote
 * primitives (`toReviewQuotes`, `shortQuote`, `shortName`,
 * `hasEnoughQuotes`, `MIN_REVIEW_QUOTES`), the Product JSON-LD helper, the
 * route table and the permission keys. The tables are `@adminigloo/reviews/schema`,
 * the store and the HTTP handler `@adminigloo/reviews/server`, the two
 * display components `@adminigloo/reviews/ui`.
 */
export { hasEnoughQuotes, MIN_REVIEW_QUOTES, QUOTE_MAX_CHARS, shortName, shortQuote, toReviewQuotes, type ReviewQuote, type ReviewQuoteSourceRow } from "./quotes.js";

export { productReviewJsonLd, type AggregateRatingJsonLd, type ProductReviewJsonLd, type ProductReviewJsonLdOptions, type ReviewInputJsonLd, type ReviewJsonLdRow } from "./jsonld.js";

export { isReviewStatus, REVIEW_STATUSES, type ReviewStatus } from "./types.js";

export { reviewsPermissions, type ReviewsPermission, type ReviewsPermissionDefinition } from "./permissions.js";

export { REVIEWS_ADMIN_ROUTE_PERMISSIONS, REVIEWS_ADMIN_ROUTES, type ReviewsAdminRouteKind, type ReviewsRoute } from "./routes.js";

export type { ReviewErrorWire, ReviewListWire, ReviewWire } from "./wire.js";
