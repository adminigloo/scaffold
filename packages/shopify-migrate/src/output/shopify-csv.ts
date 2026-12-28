import { toCsv } from "@adminigloo/intake/pure";
import { slugify } from "../model.js";
import { decimalPrice, wholeGrams, type CatalogProduct, type CatalogVariant } from "./products.js";
import { applySaleRule } from "./sale-rule.js";

/**
 * THE SHOPIFY PRODUCT CSV (spec 7.1): ready products as the file Shopify's
 * admin imports. Pure; nothing is sent anywhere.
 *
 * GATE G4, checked 2026-11-26 against Shopify's current help centre article
 * ("Using CSV files to import and export products") and its downloadable
 * product_template.csv: the boolean words (`TRUE`/`FALSE`), `Inventory
 * tracker` (`shopify`), `Continue selling when out of stock` (`DENY`/
 * `CONTINUE`) and `Published on online store` all match the sample file
 * verbatim. One spelling was wrong and is now fixed: multiple barcodes in
 * one cell are semicolon-separated in Shopify's own sample
 * ("gtin:...; upc:..."), not comma-separated.
 *
 * Two headings still don't match the live template exactly, but neither
 * blocks an import (Shopify's CSV importer reads by header name, offering a
 * column-mapping step for anything it doesn't recognize, not by position):
 * the template leads with `Title` then `URL handle` (reversed here), and its
 * barcode column is `Variant Barcodes`, not `Barcodes`. Left as-is pending
 * an owner decision, since renaming the column ripples into the committed
 * adminigloo-studio walkthrough fixtures.
 *
 * What the CSV path loses (the screen says so): smart collections, more than
 * one collection per product, `unlisted`, stock at more than one location,
 * upserts by source id (the CSV matches by handle, blank cells overwrite and
 * blank option columns delete variants), and the read-back proof.
 */

export const SHOPIFY_CSV_HEADINGS = [
  "URL handle",
  "Title",
  "Description",
  "Vendor",
  "Product category",
  "Type",
  "Tags",
  "Published on online store",
  "Status",
  "SKU",
  "Barcodes",
  "Option1 name",
  "Option1 value",
  "Option2 name",
  "Option2 value",
  "Option3 name",
  "Option3 value",
  "Price",
  "Compare-at price",
  "Cost per item",
  "Charge tax",
  "Inventory tracker",
  "Inventory quantity",
  "Continue selling when out of stock",
  "Weight value (grams)",
  "Weight unit for display",
  "Requires shipping",
  "Product image URL",
  "Image position",
  "Image alt text",
  "Variant image URL",
  "SEO title",
  "SEO description",
] as const;

/** The value spellings the writer uses, checked against Shopify's sample CSV 2026-11-26 (gate G4). */
export const SHOPIFY_CSV_VALUES = { yes: "TRUE", no: "FALSE", tracker: "shopify", continue: "CONTINUE", deny: "DENY", barcodeSeparator: ";" } as const;

/** A field kept as a product metafield (an accepted `new_field`): the value is the product's kept column under `key`. */
export interface MetafieldColumn {
  readonly key: string;
  readonly name: string;
  readonly type: string;
}

export interface ShopifyCsvOptions {
  /** The run's date for the sale rule ("YYYY-MM-DD"). */
  readonly asOf: string;
  /** "Published on online store" for active products. Default true. */
  readonly publish?: boolean;
  /** The Shopify category for a source path (what the category map settled), or null for none. */
  readonly categoryOf?: (path: string) => string | null;
  readonly metafields?: readonly MetafieldColumn[];
  /** Split into several files (never inside a product) past this many bytes. Default 15,000,000 (unverified limit). */
  readonly maxBytes?: number;
}

export interface ShopifyCsvResult {
  /** One or more CSV files, each with the heading row. */
  readonly files: readonly string[];
  readonly products: number;
  readonly variants: number;
  /** What the writer decided that a person should see (future sales left out, a sale replacing a compare-at price). */
  readonly notes: readonly string[];
}

type Cell = string | number | null;

const yesNo = (v: boolean | null): string => (v === null ? "" : v ? SHOPIFY_CSV_VALUES.yes : SHOPIFY_CSV_VALUES.no);

/** A product's tags as Shopify gets them: its own, one `cat:` tag per source path, and `was-unlisted` when the CSV can't say unlisted. */
export function productTags(product: CatalogProduct, csv: boolean): string[] {
  const tags = [...product.tags, ...product.categoryPaths.map((p) => `cat:${slugify(p)}`), ...(csv && product.status === "unlisted" ? ["was-unlisted"] : [])];
  return [...new Set(tags)];
}

function variantCells(v: CatalogVariant, asOf: string, notes: string[], productKey: string): Record<string, Cell> {
  const priced = applySaleRule(v, asOf);
  if (priced.sale === "future") notes.push(`${productKey} / ${v.variantKey}: a sale that hasn't started isn't carried (Shopify has no scheduled prices without an app).`);
  if (priced.replacedCompareAt) notes.push(`${productKey} / ${v.variantKey}: the current sale takes the place of the file's compare-at price.`);
  const grams = wholeGrams(v.weight, v.weightUnit);
  return {
    SKU: v.sku,
    Barcodes: v.barcodes.join(SHOPIFY_CSV_VALUES.barcodeSeparator),
    "Option1 value": v.optionValues[0] ?? null,
    "Option2 value": v.optionValues[1] ?? null,
    "Option3 value": v.optionValues[2] ?? null,
    Price: decimalPrice(priced.price),
    "Compare-at price": priced.compareAtPrice === null ? null : decimalPrice(priced.compareAtPrice),
    "Cost per item": v.cost === null ? null : decimalPrice(v.cost),
    "Charge tax": yesNo(v.taxable),
    "Inventory tracker": v.trackInventory ? SHOPIFY_CSV_VALUES.tracker : null,
    "Inventory quantity": v.trackInventory !== false && v.inventoryQty !== null ? v.inventoryQty : null,
    "Continue selling when out of stock": v.continueSelling === null ? null : v.continueSelling ? SHOPIFY_CSV_VALUES.continue : SHOPIFY_CSV_VALUES.deny,
    "Weight value (grams)": grams,
    "Weight unit for display": v.weightUnit,
    "Requires shipping": yesNo(v.requiresShipping),
    "Variant image URL": v.variantImage,
  };
}

/** One product as its block of CSV rows: the first carries the product and its first variant, then each variant, then each extra image. */
export function productCsvRows(product: CatalogProduct, options: ShopifyCsvOptions, notes: string[] = []): Cell[][] {
  const metafields = options.metafields ?? [];
  const headings = [...SHOPIFY_CSV_HEADINGS, ...metafields.map((m) => `${m.name} (product.metafields.custom.${m.key})`)];
  const line = (cells: Record<string, Cell>): Cell[] => headings.map((h) => cells[h] ?? null);
  const category = product.categoryPaths.map((p) => options.categoryOf?.(p) ?? null).find((c) => c !== null && c !== "none") ?? null;
  const image = product.images[0];
  const first: Record<string, Cell> = {
    "URL handle": product.handle,
    Title: product.title,
    Description: product.descriptionHtml,
    Vendor: product.vendor,
    "Product category": category,
    Type: product.productType,
    Tags: productTags(product, true).join(", "),
    "Published on online store": yesNo((options.publish ?? true) && product.status === "active"),
    // The CSV has no unlisted: it is written as draft, with the tag was-unlisted.
    Status: product.status === "unlisted" ? "draft" : product.status,
    "Option1 name": product.optionNames[0] ?? null,
    "Option2 name": product.optionNames[1] ?? null,
    "Option3 name": product.optionNames[2] ?? null,
    "Product image URL": image?.url ?? null,
    "Image position": image ? 1 : null,
    "Image alt text": image?.alt ?? null,
    "SEO title": product.seoTitle,
    "SEO description": product.seoDescription,
    ...Object.fromEntries(metafields.map((m) => [`${m.name} (product.metafields.custom.${m.key})`, product.extras[m.key] ?? null])),
  };
  const [head, ...rest] = product.variants;
  const rows: Cell[][] = [line({ ...first, ...(head ? variantCells(head, options.asOf, notes, product.productKey) : {}) })];
  for (const v of rest) rows.push(line({ "URL handle": product.handle, ...variantCells(v, options.asOf, notes, product.productKey) }));
  product.images.slice(1).forEach((img, i) => {
    rows.push(line({ "URL handle": product.handle, "Product image URL": img.url, "Image position": i + 2, "Image alt text": img.alt }));
  });
  return rows;
}

/** Ready products as one or more Shopify product CSV files. */
export function buildShopifyCsv(products: readonly CatalogProduct[], options: ShopifyCsvOptions): ShopifyCsvResult {
  const metafields = options.metafields ?? [];
  const heading = [...SHOPIFY_CSV_HEADINGS, ...metafields.map((m) => `${m.name} (product.metafields.custom.${m.key})`)];
  const headingText = toCsv([heading]);
  const maxBytes = options.maxBytes ?? 15_000_000;
  const notes: string[] = [];
  const files: string[] = [];
  let current = headingText;
  let inCurrent = 0;
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  for (const product of products) {
    const block = toCsv(productCsvRows(product, options, notes));
    if (inCurrent > 0 && bytes(current) + bytes(block) > maxBytes) {
      files.push(current);
      current = headingText;
      inCurrent = 0;
    }
    current += block;
    inCurrent += 1;
  }
  if (inCurrent > 0 || files.length === 0) files.push(current);
  return { files, products: products.length, variants: products.reduce((n, p) => n + p.variants.length, 0), notes };
}
