import { formatMinor, type RowValues } from "@adminigloo/intake/pure";
import { GRAMS_PER, splitList, type ProductStatus, type WeightUnit } from "../model.js";

/**
 * Ready catalog rows (what the target's writer receives) gathered into
 * products: the one shape both writers read. Product fields come from a
 * product's first row (check C6 has already warned when the rows differ).
 */

/** A ready catalog row: the checked values (money in cents) and the columns kept beyond the fields. */
export interface CatalogRow {
  readonly line: number;
  readonly values: RowValues;
  readonly extras?: Readonly<Record<string, string>>;
}

export interface CatalogVariant {
  readonly variantKey: string;
  readonly line: number;
  /** One per option the product declares, in order. */
  readonly optionValues: readonly string[];
  readonly sku: string | null;
  readonly barcodes: readonly string[];
  /** Cents. */
  readonly price: number;
  readonly compareAtPrice: number | null;
  readonly salePrice: number | null;
  readonly saleStarts: string | null;
  readonly saleEnds: string | null;
  readonly cost: number | null;
  readonly taxable: boolean | null;
  readonly requiresShipping: boolean | null;
  readonly weight: number | null;
  readonly weightUnit: WeightUnit | null;
  readonly trackInventory: boolean | null;
  readonly continueSelling: boolean | null;
  readonly inventoryQty: number | null;
  readonly variantImage: string | null;
  readonly countryOfOrigin: string | null;
  readonly hsCode: string | null;
}

export interface CatalogProduct {
  readonly productKey: string;
  readonly handle: string;
  readonly title: string;
  readonly descriptionHtml: string | null;
  readonly vendor: string | null;
  readonly productType: string | null;
  readonly categoryPaths: readonly string[];
  readonly tags: readonly string[];
  readonly status: ProductStatus;
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
  readonly images: readonly { readonly url: string; readonly alt: string | null }[];
  readonly optionNames: readonly string[];
  readonly variants: readonly CatalogVariant[];
  /** Kept columns (accepted new fields become metafields), from the first row. */
  readonly extras: Readonly<Record<string, string>>;
  /** Every source line its rows came from, sorted. */
  readonly lines: readonly number[];
}

const str = (v: RowValues[string] | undefined): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
};
const num = (v: RowValues[string] | undefined): number | null => (typeof v === "number" ? v : null);
const bool = (v: RowValues[string] | undefined): boolean | null => (typeof v === "boolean" ? v : null);

const STATUSES: readonly string[] = ["active", "draft", "archived", "unlisted"];
const UNITS: readonly string[] = ["g", "kg", "lb", "oz"];

/** Group rows by `product_key`, in the order products first appear. */
export function productsFromRows(rows: readonly CatalogRow[]): CatalogProduct[] {
  const groups = new Map<string, CatalogRow[]>();
  for (const r of rows) {
    const key = str(r.values["product_key"]);
    if (key === null) continue;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups].map(([productKey, members]) => {
    const first = members[0]!.values;
    const optionNames = [1, 2, 3].map((n) => str(first[`option${n}_name`])).filter((n): n is string => n !== null);
    const urls = splitList(first["images"], "|");
    const alts = String(first["image_alts"] ?? "").split("|");
    const status = str(first["status"]) ?? "active";
    return {
      productKey,
      handle: str(first["handle"]) ?? "",
      title: str(first["title"]) ?? "",
      descriptionHtml: str(first["description_html"]),
      vendor: str(first["vendor"]),
      productType: str(first["product_type"]),
      categoryPaths: splitList(first["category_paths"], "|"),
      tags: splitList(first["tags"], ","),
      status: (STATUSES.includes(status) ? status : "draft") as ProductStatus,
      seoTitle: str(first["seo_title"]),
      seoDescription: str(first["seo_description"]),
      images: urls.map((url, i) => ({ url, alt: str(alts[i]) })),
      optionNames,
      variants: members.map((r) => variantOf(r, optionNames.length)),
      extras: members[0]!.extras ?? {},
      lines: [...new Set(members.map((r) => r.line))].sort((a, b) => a - b),
    };
  });
}

function variantOf(r: CatalogRow, options: number): CatalogVariant {
  const v = r.values;
  const unit = str(v["weight_unit"]);
  return {
    variantKey: str(v["variant_key"]) ?? "default",
    line: r.line,
    optionValues: [1, 2, 3].slice(0, options).map((n) => str(v[`option${n}_value`]) ?? ""),
    sku: str(v["sku"]),
    barcodes: splitList(v["barcodes"], "|"),
    price: num(v["price"]) ?? 0,
    compareAtPrice: num(v["compare_at_price"]),
    salePrice: num(v["sale_price"]),
    saleStarts: str(v["sale_starts"]),
    saleEnds: str(v["sale_ends"]),
    cost: num(v["cost"]),
    taxable: bool(v["taxable"]),
    requiresShipping: bool(v["requires_shipping"]),
    weight: num(v["weight"]),
    weightUnit: unit !== null && UNITS.includes(unit) ? (unit as WeightUnit) : null,
    trackInventory: bool(v["track_inventory"]),
    continueSelling: bool(v["continue_selling"]),
    inventoryQty: num(v["inventory_qty"]),
    variantImage: str(v["variant_image"]),
    countryOfOrigin: str(v["country_of_origin"]),
    hsCode: str(v["hs_code"]),
  };
}

/** A weight in whole grams (Shopify's CSV column), or null. */
export function wholeGrams(weight: number | null, unit: WeightUnit | null): number | null {
  if (weight === null) return null;
  return Math.round(weight * GRAMS_PER[unit ?? "g"]);
}

/** Cents as Shopify's decimal string ("289.00"). */
export function decimalPrice(cents: number): string {
  return formatMinor(cents);
}
