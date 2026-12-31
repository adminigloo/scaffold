import { Issues } from "./errors.js";
import { asArray, oneLine } from "./util.js";

/**
 * A product catalog feed: one CSV row per item, in the columns a Meta
 * Commerce Manager scheduled feed, an Instagram Shop (the same Meta feed,
 * no separate code) and a Google Merchant Center scheduled feed all accept.
 * Ported from an earlier app's `src/lib/metaCatalog.ts` and its
 * `/feeds/meta-catalog.csv` route, generalized off that app's own
 * deck/product schema.
 *
 * Pure: no database, no React, no Next — `toCatalogRow` and `toCatalogCsv`
 * only turn data the caller already has into strings. The caller's own
 * product query decides WHICH items are listable (active, has a live page)
 * and maps each into a `CatalogFeedItem`; this module decides only how that
 * item becomes a row, dropping an item with no link or no photo (both
 * platforms refuse such a row, or reject the whole feed for it).
 *
 * EVERY BUSINESS VALUE IS THE CALLER'S: `brand`, `currency`, `condition`
 * and shipping figures all come from `item` or `opts`, read by the caller
 * from ITS OWN admin settings or product data. Nothing here is a brand
 * name, a currency, a price or a policy text — a kit package that hardcoded
 * one client's $ would be wrong for the next one.
 */

export const CATALOG_FEED_COLUMNS = [
  "id",
  "title",
  "description",
  "availability",
  "condition",
  "price",
  "sale_price",
  "link",
  "image_link",
  "additional_image_link",
  "brand",
  "gtin",
  "mpn",
  "product_type",
  "google_product_category",
  "item_group_id",
  "shipping",
] as const;

export type CatalogFeedColumn = (typeof CATALOG_FEED_COLUMNS)[number];
export type CatalogFeedRow = Record<CatalogFeedColumn, string>;

/** Google's and Meta's shared vocabulary; "backorder" is Google-only, ignored by Meta. */
export type CatalogAvailability = "in stock" | "out of stock" | "preorder" | "backorder";

export type CatalogCondition = "new" | "refurbished" | "used";

export interface CatalogFeedImage {
  readonly url: string;
  /** The main photo. With none marked, the first in `images` order is used. */
  readonly isPrimary?: boolean;
}

/**
 * One line of the `shipping` attribute: `country:region:service:price`
 * (Google's and Meta's shared format; an empty `region`/`service` still
 * keeps its colon). Several lines — one per destination or service — join
 * with a comma in the one `shipping` cell.
 */
export interface CatalogFeedShipping {
  /** ISO 3166-1 alpha-2, e.g. "US". */
  readonly country: string;
  /** State/province code, or a blank for "everywhere in `country`". */
  readonly region?: string;
  readonly service?: string;
  /** Cents. 0 is a valid, explicit "free shipping" value. */
  readonly price: number;
}

/**
 * What the feed reads from one item. The caller's own product/content query
 * already decided this item is active and has a live page; a missing `link`
 * or no usable photo still drops the row here, since both platforms would
 * otherwise reject it (or the whole feed).
 */
export interface CatalogFeedItem {
  /**
   * The id the browser pixel/tag already sends as `content_ids` for this
   * item. Meta and Google Ads tie a feed row to a pixel event by this id, so
   * a SKU here (when it differs from the id the pixel uses) would match
   * nothing — put the SKU in `mpn` instead.
   */
  readonly id: string;
  readonly title: string;
  readonly description?: string | null;
  /** The item's live page. No row without one. */
  readonly link: string;
  /** Cents. */
  readonly price: number;
  /**
   * Cents. Higher than `price`, it becomes the listed `price` and `price`
   * becomes `sale_price` — the storefront's own "was $X, now $Y" shown as a
   * sale rather than two unrelated numbers.
   */
  readonly compareAtPrice?: number | null;
  readonly availability: CatalogAvailability;
  /** Default `"new"` (`opts.condition`, then this). */
  readonly condition?: CatalogCondition;
  /** No row without at least one image (`url` resolved by `opts.absoluteUrl`). */
  readonly images: ReadonlyArray<string | CatalogFeedImage>;
  /** Default `opts.brand`. */
  readonly brand?: string;
  /** A GTIN/UPC/EAN/ISBN digit string; validated, not trusted (see `validGtin`). */
  readonly gtin?: string | null;
  /** The SKU, or any other manufacturer part number. */
  readonly mpn?: string | null;
  readonly productType?: string | null;
  /** Google's taxonomy id or path ("Apparel & Accessories > Shoes"), read by Google only. */
  readonly googleProductCategory?: string | null;
  /** Groups color/size variants of the same item for Google and Meta. */
  readonly itemGroupId?: string | null;
  readonly shipping?: CatalogFeedShipping | ReadonlyArray<CatalogFeedShipping> | null;
}

export interface CatalogFeedOptions {
  /** ISO 4217, e.g. "USD" — the admin's own currency setting, never guessed. */
  readonly currency: string;
  /** Resolves a path to the item's own absolute URL. Default: already-absolute input, used as-is. */
  readonly absoluteUrl?: (pathOrUrl: string) => string;
  /** Used when an item carries no `brand` of its own. */
  readonly brand?: string;
  /** Used when an item carries no `condition` of its own. Default `"new"`. */
  readonly condition?: CatalogCondition;
  /** Extra photos kept beyond the primary one. Default 5. */
  readonly maxAdditionalImages?: number;
}

const CURRENCY_CODE = /^[A-Z]{3}$/;
// Google's hard limit is 150 characters; Meta's is 200. 150 is safe for both.
const MAX_TITLE = 150;
// Google's hard limit is 5,000 characters; Meta's is 9,999. 5,000 is safe for both.
const MAX_DESCRIPTION = 5000;

function checkOptions(opts: CatalogFeedOptions): void {
  const issues = new Issues("toCatalogRow", "invalid_input");
  issues.check(typeof opts.currency === "string" && CURRENCY_CODE.test(opts.currency), `currency must be a 3-letter ISO 4217 code such as "USD", got ${JSON.stringify(opts.currency)}`);
  issues.throwIfAny();
}

/** "60.00 USD" from 6000 cents and "USD". */
export function formatCatalogPrice(cents: number, currency: string): string {
  return `${(Math.round(cents) / 100).toFixed(2)} ${currency}`;
}

/**
 * price + sale_price. A `compareAtPrice` above `price` becomes the regular
 * price (struck through on the platform), `price` becomes the sale price;
 * otherwise there is no sale, and `sale_price` is blank.
 */
export function catalogPrices(
  priceCents: number,
  compareAtCents: number | null | undefined,
  currency: string,
): { price: string; sale_price: string } {
  if (compareAtCents != null && compareAtCents > priceCents) {
    return { price: formatCatalogPrice(compareAtCents, currency), sale_price: formatCatalogPrice(priceCents, currency) };
  }
  return { price: formatCatalogPrice(priceCents, currency), sale_price: "" };
}

/**
 * The barcode as a GTIN when it is a real one: 8, 12, 13 or 14 digits with a
 * correct GS1 check digit (UPC-A, EAN-13 and the rest). Anything else is
 * null, so neither platform gets an identifier it would flag as invalid.
 */
export function validGtin(code: string | null | undefined): string | null {
  const digits = (code ?? "").replace(/[\s-]/g, "");
  if (!/^(\d{8}|\d{12,14})$/.test(digits)) return null;
  let sum = 0;
  let weight = 3;
  for (let i = digits.length - 2; i >= 0; i--) {
    sum += Number(digits[i]) * weight;
    weight = weight === 3 ? 1 : 3;
  }
  const check = (10 - (sum % 10)) % 10;
  return check === Number(digits[digits.length - 1]) ? digits : null;
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  mdash: "—",
  ndash: "–",
  hellip: "…",
};

/**
 * Plain text for the `description` column: HTML tags and Markdown marks
 * dropped (a link keeps its words), entities decoded, all whitespace one
 * space. Both platforms show descriptions as plain text.
 */
export function toPlainText(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .replace(/<\s*(?:br|\/?(?:p|div|li|ul|ol|h[1-6]|tr|table|blockquote))\b[^>]*>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*>[ \t]?/gm, "")
    .replace(/^[ \t]*(?:[-*+]|\d+\.)[ \t]+/gm, "")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/\*(\S(?:[^*]*\S)?)\*/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
      if (name[0] === "#") {
        const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
      }
      return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, " ")
    .trim();
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/**
 * `additional_image_link` is one comma-separated field, so a comma inside a
 * URL would split it; percent-encoding it keeps the URL the same.
 */
function feedUrl(pathOrUrl: string, absoluteUrl: (pathOrUrl: string) => string): string {
  return absoluteUrl(pathOrUrl).replace(/,/g, "%2C");
}

/**
 * The primary photo (the one marked `isPrimary`, else the first in
 * `images` order) and up to `maxAdditionalImages` more. An item with no
 * images returns null — the row is then dropped, since `image_link` is
 * required by both platforms.
 */
export function catalogImages(
  images: ReadonlyArray<string | CatalogFeedImage>,
  absoluteUrl: (pathOrUrl: string) => string,
  maxAdditionalImages: number,
): { image_link: string; additional_image_link: string } | null {
  const normalized = images.map((img) => (typeof img === "string" ? { url: img, isPrimary: false } : img)).filter((img) => img.url);
  if (normalized.length === 0) return null;
  const primary = normalized.find((img) => img.isPrimary) ?? normalized[0]!;
  const others = normalized
    .filter((img) => img !== primary && img.url !== primary.url)
    .slice(0, maxAdditionalImages)
    .map((img) => feedUrl(img.url, absoluteUrl));
  return {
    image_link: feedUrl(primary.url, absoluteUrl),
    additional_image_link: others.join(","),
  };
}

/** One `shipping` line: `country:region:service:price`. */
function shippingLine(spec: CatalogFeedShipping, currency: string): string {
  return `${spec.country}:${spec.region ?? ""}:${spec.service ?? ""}:${formatCatalogPrice(spec.price, currency)}`;
}

/**
 * One feed row, or null when the item can't be listed: no link, or no
 * usable photo. The caller's own query is what decided this item is active
 * and worth offering — this only guards the two things that make a row
 * invalid on the platforms themselves.
 */
export function toCatalogRow(item: CatalogFeedItem, opts: CatalogFeedOptions): CatalogFeedRow | null {
  checkOptions(opts);
  if (!item.link) return null;
  const absoluteUrl = opts.absoluteUrl ?? ((value: string) => value);
  const images = catalogImages(item.images, absoluteUrl, opts.maxAdditionalImages ?? 5);
  if (!images) return null;

  const title = clip(toPlainText(item.title), MAX_TITLE);
  const description = clip(toPlainText(item.description) || title, MAX_DESCRIPTION);
  const shipping = item.shipping
    ? asArray(item.shipping)
        .map((spec) => shippingLine(spec, opts.currency))
        .join(",")
    : "";

  return {
    id: item.id,
    title,
    description,
    availability: item.availability,
    condition: item.condition ?? opts.condition ?? "new",
    ...catalogPrices(item.price, item.compareAtPrice, opts.currency),
    link: feedUrl(item.link, absoluteUrl),
    ...images,
    brand: oneLine(item.brand ?? opts.brand ?? ""),
    gtin: validGtin(item.gtin) ?? "",
    mpn: item.mpn?.trim() ?? "",
    product_type: item.productType?.trim() ?? "",
    google_product_category: item.googleProductCategory?.trim() ?? "",
    item_group_id: item.itemGroupId?.trim() ?? "",
    shipping,
  };
}

/**
 * One CSV cell: quoted, and neutralized against formula injection — a title
 * or description can be anything a customer typed, and `=HYPERLINK(...)`
 * opening in Excel or Sheets when the owner checks the feed is the attack.
 * A leading `= + - @` tab or CR gets a `'`. The same rule
 * `@adminigloo/analytics`'s `csvCell` uses for its exports, kept local so
 * this zero-React subpath pulls in no React-oriented package for one
 * function.
 */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * The whole feed: a header row, then one row per item `toCatalogRow` did
 * not drop. CRLF line endings, per RFC 4180 and both platforms' own sample
 * feeds.
 */
export function toCatalogCsv(rows: ReadonlyArray<CatalogFeedRow | null>): string {
  const lines = [
    CATALOG_FEED_COLUMNS.join(","),
    ...rows
      .filter((row): row is CatalogFeedRow => row !== null)
      .map((row) => CATALOG_FEED_COLUMNS.map((c) => csvCell(row[c])).join(",")),
  ];
  return `${lines.join("\r\n")}\r\n`;
}
