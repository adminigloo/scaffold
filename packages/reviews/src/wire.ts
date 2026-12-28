import type { ReviewStatus } from "./types.js";

/**
 * What the review routes answer (reviews 0.1): plain JSON, dates as ISO
 * strings.
 */

export interface ReviewWire {
  readonly id: string;
  readonly rating: number;
  readonly title: string | null;
  readonly body: string | null;
  readonly status: ReviewStatus;
  readonly isTest: boolean;
  readonly featured: boolean;
  readonly featuredAt: string | null;
  readonly orderId: string | null;
  readonly userId: string | null;
  readonly reviewerName: string;
  /** Computed, never stored (see ./schema's note on `orderId`). */
  readonly isVerifiedBuyer: boolean;
  readonly moderatedBy: string | null;
  readonly moderatedAt: string | null;
  readonly rejectionReason: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ReviewListWire {
  readonly reviews: readonly ReviewWire[];
  readonly nextCursor: string | null;
}

export interface ReviewErrorWire {
  readonly error: { readonly code: string; readonly message: string };
}
