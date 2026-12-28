import type { ReviewsPermission } from "./permissions.js";

/**
 * One route of the review handlers, as data (the Tenancy 2a route-table
 * shape — see @adminigloo/aeo's routes.ts for the identical pattern). The
 * package's own tests read it back; a generated project's isolation proof
 * drives every row as ANOTHER tenant. Declared here, never imported from a
 * shared package.
 */
export interface ReviewsRoute<K extends string = string> {
  readonly kind: K;
  readonly method: "GET" | "POST";
  /** Relative to the handler's mount, e.g. "v1/reviews/{review}/approve". */
  readonly path: string;
  readonly permission: string;
  readonly query?: Readonly<Record<string, string>>;
  /** The smallest body its schema accepts. */
  readonly body?: unknown;
}

export type ReviewsAdminRouteKind = "list" | "get" | "approve" | "reject" | "hide" | "feature";

export const REVIEWS_ADMIN_ROUTE_PERMISSIONS: Readonly<Record<ReviewsAdminRouteKind, ReviewsPermission>> = {
  list: "reviews.view",
  get: "reviews.view",
  approve: "reviews.manage",
  reject: "reviews.manage",
  hide: "reviews.manage",
  feature: "reviews.manage",
};

function freeze<T extends readonly ReviewsRoute[]>(routes: T): T {
  for (const route of routes) Object.freeze(route);
  return Object.freeze(routes) as T;
}

/**
 * Every private route, under `{mount}/` (a project mounts it at
 * /api/app/{company id}/reviews/ or /api/admin/reviews/). The one entity is
 * `{review}`, one of this tenant's own reviews: another tenant's is "not
 * found".
 */
export const REVIEWS_ADMIN_ROUTES: readonly ReviewsRoute<ReviewsAdminRouteKind>[] = freeze([
  { kind: "list", method: "GET", path: "v1/reviews", permission: "reviews.view" },
  { kind: "get", method: "GET", path: "v1/reviews/{review}", permission: "reviews.view" },
  { kind: "approve", method: "POST", path: "v1/reviews/{review}/approve", permission: "reviews.manage", body: {} },
  { kind: "reject", method: "POST", path: "v1/reviews/{review}/reject", permission: "reviews.manage", body: { reason: "isolation probe reason" } },
  { kind: "hide", method: "POST", path: "v1/reviews/{review}/hide", permission: "reviews.manage", body: {} },
  { kind: "feature", method: "POST", path: "v1/reviews/{review}/feature", permission: "reviews.manage", body: { featured: true } },
] as const);
