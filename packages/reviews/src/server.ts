/**
 * @adminigloo/reviews/server — the store and the HTTP handler (reviews 0.1):
 * create a review, the moderation queue (list by status, approve, reject,
 * hide, feature) and the quote query that backs `./ui`.
 */
export * from "./reviews.js";
export * from "./admin-handlers.js";
export * from "./public-handlers.js";
export type * from "./wire.js";

// Delete a company (create-app's "delete a company"): every review it left.
export { forgetTenant } from "./forget.js";
