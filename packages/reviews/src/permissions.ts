/**
 * This package's permission keys (reviews 0.1), for the app to spread into
 * its own `definePermissions("tenant", { ... })` beside the other packages'
 * fragments — or, on a single-business site, to map onto the STAFF catalog
 * the way `create-app`'s single-business glue does for every package (see
 * @adminigloo/aeo's permissions.ts for the identical note).
 *
 *   reviews.view     see every review, any status, with who left it
 *   reviews.manage   approve, reject, hide and feature a review
 *
 * Typed structurally so the package installs with no @adminigloo/permissions
 * dependency.
 */

export interface ReviewsPermissionDefinition {
  readonly label: string;
  readonly description?: string;
  readonly category?: string;
  readonly sealed?: boolean;
  readonly defaultFor?: readonly string[];
}

export const reviewsPermissions = {
  "reviews.view": {
    label: "See reviews",
    description: "See every review — pending, approved, rejected and hidden — and who left it.",
    category: "Website",
    defaultFor: ["owner", "admin", "member", "viewer"],
  },
  "reviews.manage": {
    label: "Manage reviews",
    description: "Approve, reject, hide and feature a review.",
    category: "Website",
    defaultFor: ["owner", "admin"],
  },
} as const satisfies Record<string, ReviewsPermissionDefinition>;

export type ReviewsPermission = keyof typeof reviewsPermissions;
