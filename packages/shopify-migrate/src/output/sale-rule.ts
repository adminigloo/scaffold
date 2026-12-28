import type { CatalogVariant } from "./products.js";

/**
 * THE SALE RULE (spec 7.3), in the writers, judged on the run's `asOf` date
 * ("YYYY-MM-DD"). Shopify has no scheduled prices without an app, so a sale
 * is either on now or not carried:
 *
 *   current  sale_price below price, started (or no start), not ended (or
 *            no end): Shopify gets price = sale_price, compare-at = price.
 *            It takes the place of any compare_at_price, with a warning.
 *   ended    the regular price and compare-at stay.
 *   future   not carried, with a note.
 *   none     no sale price, or one that isn't below the price (C13b warns).
 */

export type SaleState = "current" | "ended" | "future" | "none";

export interface PricedVariant {
  /** Cents. */
  readonly price: number;
  readonly compareAtPrice: number | null;
  readonly sale: SaleState;
  /** Set when a current sale replaced a compare-at price the file had. */
  readonly replacedCompareAt: boolean;
}

export function applySaleRule(variant: Pick<CatalogVariant, "price" | "compareAtPrice" | "salePrice" | "saleStarts" | "saleEnds">, asOf: string): PricedVariant {
  const regular = { price: variant.price, compareAtPrice: variant.compareAtPrice, replacedCompareAt: false };
  if (variant.salePrice === null || variant.salePrice >= variant.price) return { ...regular, sale: "none" };
  if (variant.saleStarts !== null && variant.saleStarts > asOf) return { ...regular, sale: "future" };
  if (variant.saleEnds !== null && variant.saleEnds < asOf) return { ...regular, sale: "ended" };
  return { price: variant.salePrice, compareAtPrice: variant.price, sale: "current", replacedCompareAt: variant.compareAtPrice !== null };
}
