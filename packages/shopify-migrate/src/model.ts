import type { FieldType } from "@adminigloo/intake/pure";

/**
 * THE CANONICAL CATALOG: one row per variant, whatever store the export came
 * from. A reader turns a Magento, WooCommerce or BigCommerce export into
 * these rows (headed by the keys below, so every column a reader places
 * matches exactly); the engine checks them; the writers turn ready products
 * into Shopify's files. A product with no options is one row with
 * `variant_key = "default"`, and product-level fields repeat on every row of
 * the product (the reader fills them down from the parent).
 *
 * Each field says where it lands in Shopify, so the model doubles as the
 * mapping table a person can read. Spellings marked `verified: false` come
 * from documentation that hasn't been checked against Shopify's own sample
 * file yet (gate G4); nothing that depends on them is final.
 */

export type CatalogLevel = "product" | "variant" | "row";

export interface CatalogFieldSpec {
  readonly key: string;
  readonly label: string;
  readonly type: FieldType;
  readonly level: CatalogLevel;
  /** Where it goes in a productSet input, in words ("variants[].sku"), or null. */
  readonly productSet: string | null;
  /** The Shopify product CSV heading, or null when the CSV has no place for it. */
  readonly csv: string | null;
  /** The check that guards it, in words, for the mapping screen. */
  readonly rule?: string;
  readonly required?: boolean;
  /** A list packed in one cell: `|` for most lists, `,` for tags, `;` for reader flags. */
  readonly separator?: "|" | "," | ";";
}

const f = (spec: CatalogFieldSpec): CatalogFieldSpec => spec;

export const CATALOG_FIELDS: readonly CatalogFieldSpec[] = [
  f({ key: "product_key", label: "Source product", type: "string", level: "product", productSet: "identifier.customId (migration.source_id)", csv: null, required: true, rule: "<platform>:<source id>, stable across uploads" }),
  f({ key: "variant_key", label: "Source variant", type: "string", level: "variant", productSet: "variant metafield migration.source_variant_id", csv: null, required: true, rule: "unique within the product" }),
  f({ key: "handle", label: "URL handle", type: "string", level: "product", productSet: "handle", csv: "URL handle", required: true, rule: "letters, digits and hyphens, at most 255; unique across products" }),
  f({ key: "title", label: "Title", type: "string", level: "product", productSet: "title", csv: "Title", required: true, rule: "at most 255" }),
  f({ key: "description_html", label: "Description", type: "string", level: "product", productSet: "descriptionHtml", csv: "Description" }),
  f({ key: "vendor", label: "Vendor", type: "string", level: "product", productSet: "vendor", csv: "Vendor" }),
  f({ key: "product_type", label: "Product type", type: "string", level: "product", productSet: "productType", csv: "Type" }),
  f({ key: "category_paths", label: "Category paths", type: "string", level: "product", productSet: "tags cat:<slug> and category, through the category map", csv: "Tags, Product category", separator: "|", rule: "every path settled in the category map" }),
  f({ key: "tags", label: "Tags", type: "string", level: "product", productSet: "tags", csv: "Tags", separator: ",", rule: "at most 250 tags, each at most 255" }),
  f({ key: "status", label: "Status", type: "enum", level: "product", productSet: "status", csv: "Status", rule: "active, draft, archived or unlisted" }),
  f({ key: "seo_title", label: "SEO title", type: "string", level: "product", productSet: "seo.title", csv: "SEO title", rule: "at most 70 (a warning)" }),
  f({ key: "seo_description", label: "SEO description", type: "string", level: "product", productSet: "seo.description", csv: "SEO description", rule: "at most 320 (a warning)" }),
  f({ key: "images", label: "Images", type: "string", level: "product", productSet: "files[].originalSource", csv: "Product image URL", separator: "|", rule: "absolute https, at most 250, no expiring signatures" }),
  f({ key: "image_alts", label: "Image alt text", type: "string", level: "product", productSet: "files[].alt", csv: "Image alt text", separator: "|" }),
  f({ key: "source_url", label: "Source URL", type: "string", level: "product", productSet: null, csv: null, rule: "kept for redirects (later)" }),
  f({ key: "option1_name", label: "Option 1 name", type: "enum", level: "product", productSet: "productOptions[0].name", csv: "Option1 name", rule: "at most 3 options, names unique within the product" }),
  f({ key: "option2_name", label: "Option 2 name", type: "enum", level: "product", productSet: "productOptions[1].name", csv: "Option2 name" }),
  f({ key: "option3_name", label: "Option 3 name", type: "enum", level: "product", productSet: "productOptions[2].name", csv: "Option3 name" }),
  f({ key: "option1_value", label: "Option 1 value", type: "string", level: "variant", productSet: "variants[].optionValues[0]", csv: "Option1 value", rule: "a value for every option; combinations unique" }),
  f({ key: "option2_value", label: "Option 2 value", type: "string", level: "variant", productSet: "variants[].optionValues[1]", csv: "Option2 value" }),
  f({ key: "option3_value", label: "Option 3 value", type: "string", level: "variant", productSet: "variants[].optionValues[2]", csv: "Option3 value" }),
  f({ key: "extra_axes", label: "Options past the third", type: "string", level: "variant", productSet: null, csv: null, separator: "|", rule: "must be empty: Shopify takes at most 3 options" }),
  f({ key: "sku", label: "SKU", type: "string", level: "variant", productSet: "variants[].sku", csv: "SKU", rule: "unique across the file when present" }),
  f({ key: "barcodes", label: "Barcodes", type: "string", level: "variant", productSet: "variants[].barcodes (at most 20)", csv: "Barcodes", separator: "|", rule: "no digits lost; check digit (a warning)" }),
  f({ key: "price", label: "Price", type: "money", level: "variant", productSet: "variants[].price", csv: "Price", required: true, rule: "0 or more; 0 is a warning" }),
  f({ key: "compare_at_price", label: "Compare-at price", type: "money", level: "variant", productSet: "variants[].compareAtPrice", csv: "Compare-at price", rule: "above the price (a warning)" }),
  f({ key: "sale_price", label: "Sale price", type: "money", level: "variant", productSet: "the writers' sale rule", csv: "the writers' sale rule", rule: "below the price (a warning)" }),
  f({ key: "sale_starts", label: "Sale starts", type: "date", level: "variant", productSet: "the writers' sale rule", csv: "the writers' sale rule" }),
  f({ key: "sale_ends", label: "Sale ends", type: "date", level: "variant", productSet: "the writers' sale rule", csv: "the writers' sale rule" }),
  f({ key: "cost", label: "Cost per item", type: "money", level: "variant", productSet: "variants[].inventoryItem.cost", csv: "Cost per item" }),
  f({ key: "taxable", label: "Charge tax", type: "boolean", level: "variant", productSet: "variants[].taxable", csv: "Charge tax" }),
  f({ key: "requires_shipping", label: "Requires shipping", type: "boolean", level: "variant", productSet: "variants[].inventoryItem.requiresShipping", csv: "Requires shipping" }),
  f({ key: "weight", label: "Weight", type: "number", level: "variant", productSet: "variants[].inventoryItem.measurement.weight.value", csv: "Weight value (grams)", rule: "0 or more; a physical product with none is a warning" }),
  f({ key: "weight_unit", label: "Weight unit", type: "enum", level: "variant", productSet: "variants[].inventoryItem.measurement.weight.unit", csv: "Weight unit for display" }),
  f({ key: "track_inventory", label: "Track inventory", type: "boolean", level: "variant", productSet: "variants[].inventoryItem.tracked", csv: "Inventory tracker" }),
  f({ key: "continue_selling", label: "Continue selling when out of stock", type: "boolean", level: "variant", productSet: "variants[].inventoryPolicy", csv: "Continue selling when out of stock" }),
  f({ key: "inventory_qty", label: "Inventory quantity", type: "number", level: "variant", productSet: "variants[].inventoryQuantities (default location)", csv: "Inventory quantity", rule: "a whole number" }),
  f({ key: "variant_image", label: "Variant image", type: "string", level: "variant", productSet: "variants[].file", csv: "Variant image URL" }),
  f({ key: "country_of_origin", label: "Country of origin", type: "string", level: "variant", productSet: "variants[].inventoryItem.countryCodeOfOrigin", csv: null }),
  f({ key: "hs_code", label: "HS code", type: "string", level: "variant", productSet: "variants[].inventoryItem.harmonizedSystemCode", csv: null }),
  f({ key: "reader_flags", label: "Reader findings", type: "string", level: "row", productSet: null, csv: null, separator: ";", rule: "each finding is shown as a warning" }),
];

export const CATALOG_KEYS: readonly string[] = CATALOG_FIELDS.map((field) => field.key);

/** The option names Shopify stores take as-is; a client adds its own. */
export const OPTION_VOCABULARY: readonly { readonly value: string; readonly aliases?: readonly string[] }[] = [
  { value: "Color", aliases: ["Colour", "Colours", "Colors"] },
  { value: "Size", aliases: ["Sizes"] },
  { value: "Material" },
  { value: "Style" },
  { value: "Fit" },
  { value: "Length" },
  { value: "Inseam" },
  { value: "Waist" },
  { value: "Width" },
  { value: "Volume" },
  { value: "Capacity" },
  { value: "Pattern" },
  { value: "Finish" },
  { value: "Flavor" },
  { value: "Scent" },
  { value: "Pack size" },
];

export const PRODUCT_STATUSES = ["active", "draft", "archived", "unlisted"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const WEIGHT_UNITS = ["g", "kg", "lb", "oz"] as const;
export type WeightUnit = (typeof WEIGHT_UNITS)[number];

/** Grams in one of each unit (exact by definition). */
export const GRAMS_PER: Readonly<Record<WeightUnit, number>> = { g: 1, kg: 1000, lb: 453.59237, oz: 28.349523125 };

/** The findings a reader can set in `reader_flags`, each shown as a warning (checks C24, C25, C30, C31, C33). */
export const READER_FLAGS = [
  "content_removed",
  "mojibake",
  "unsplittable_attributes",
  "unknown_category_id",
  "any_expanded",
  "orphan_hidden_single",
] as const;
export type ReaderFlag = (typeof READER_FLAGS)[number];

/** The category-map table's columns: one row per distinct source path. */
export const CATEGORY_MAP_KEYS = ["source_path", "leaf", "taxonomy_category", "collection_handle", "tag"] as const;

/** The candidate that is always offered for a path: a merchandising path ("Sale") honestly has no category. */
export const NO_CATEGORY = { id: "none", label: "No Shopify category (collection only)" } as const;

/** A lowercase handle: letters, digits and single hyphens. Empty when nothing usable is left. */
export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 255)
    .replace(/-+$/g, "");
}

/** A packed list cell as its items: split, trimmed, blanks dropped, repeats dropped (first kept). */
export function splitList(cell: string | number | boolean | null | undefined, separator: string): string[] {
  if (cell === null || cell === undefined) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of String(cell).split(separator)) {
    const item = part.trim();
    if (item === "" || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}
