import type { ParsedTable } from "@adminigloo/intake/pure";
import { slugify, type ReaderFlag } from "../model.js";
import { removeElements, replaceTags } from "./markup.js";
import { CatalogBuilder, categoryMapTable, decodeEntities, note, ReaderLog, scoreHeadings } from "./shared.js";
import type { ReaderNote, ReaderResult, ReaderSetting, SetAsideRow, SourceReader } from "./types.js";
import { plural as count } from "../words.js";

/**
 * WooCommerce product CSV (the built-in exporter): spec section 3.2.
 *
 * Read 2026-11-24, and the only sources for the rules below:
 *   - https://woocommerce.com/document/product-csv-importer-exporter/
 *   - https://github.com/woocommerce/woocommerce/wiki/Product-CSV-Import-Schema
 *   - the exporter itself (headings, codes, list and date formats):
 *     https://github.com/woocommerce/woocommerce/blob/trunk/plugins/woocommerce/includes/export/class-wc-product-csv-exporter.php
 *     https://github.com/woocommerce/woocommerce/blob/trunk/plugins/woocommerce/includes/export/abstract-wc-csv-exporter.php
 *   - what a variation takes from its parent:
 *     https://github.com/woocommerce/woocommerce/blob/trunk/plugins/woocommerce/includes/class-wc-product-variation.php
 *     https://github.com/woocommerce/woocommerce/blob/trunk/plugins/woocommerce/includes/data-stores/class-wc-product-variation-data-store-cpt.php
 *   - "a blank variation value is an 'any' variation", and the ' guard coming off:
 *     https://github.com/woocommerce/woocommerce/blob/trunk/plugins/woocommerce/includes/import/abstract-wc-product-importer.php
 *   - the bundled sample: https://github.com/woocommerce/woocommerce/blob/trunk/plugins/woocommerce/sample-data/sample_products.csv
 *
 * Gate G3 is still open: the fixtures follow those sources, not an export
 * from a local install, so the decimal separator, `Meta:` casing and the
 * file name are unverified.
 *
 * THE FORMAT, as the exporter writes it:
 *   - One row per product and one per variation. Variations come after the
 *     products (ordered by ID), and each names its parent in `Parent`: the
 *     parent's SKU, else `id:<ID>`.
 *   - `Type` is a comma list: the type, then `downloadable` and `virtual`.
 *   - Lists (Categories, Tags, Images, attribute values) are joined with
 *     ", ", a comma inside a value written "\,". Categories use " > " for depth.
 *   - A cell starting with = + - @ gets a ' in front (spreadsheet safety).
 *   - Descriptions have their newlines written as the two characters \n.
 *   - Dates are written "2026-11-18 0:00:00"; booleans are 1 / 0.
 *   - Attributes are numbered sets: `Attribute n name`, `value(s)`,
 *     `visible`, `global`, and `default` (on a variable product with a
 *     default). A variation's set holds its one value; a blank value means
 *     "any value". The file has no "used for variations" column: an
 *     attribute is a variation axis when the product's variations name it.
 *
 * WHAT THE READER DOES, and nothing else (it never parses a price, never
 * rounds, never guesses; a code outside the lists below passes through as
 * written, so the engine raises it):
 *   - product_key `woocommerce:<parent ID>` (a simple product's own ID);
 *     variant_key the variation's ID; an expanded "any" row adds
 *     `:<option>=<value>`; a simple product is one `default` row.
 *   - Product fields (name, description, categories, tags, images, status,
 *     SEO, tax status) come from the parent, on every row of the product.
 *   - WooCommerce's own inheritance, translated: a variation's blank (or 0)
 *     weight is the parent's, a blank HS code or country of origin is the
 *     parent's, its tax status is always the parent's, and a variation with
 *     no stock of its own shares the parent's stock and backorder setting.
 *   - Codes: `Published` 1 active, 0 draft + tag was-private, -1 and 2 draft;
 *     `Visibility in catalog` hidden makes an active product unlisted;
 *     `Backorders allowed?` 1 / notify continue, 0 deny; `Tax status`
 *     taxable yes, shipping / none no; `virtual` needs no shipping.
 *   - Set aside (listed, never dropped): grouped and external products, a
 *     type the reader doesn't know, a variation turned off in WooCommerce
 *     (Published 0; a Shopify variant can't be off), and a variation that
 *     names no parent.
 *   - The variation's own Description, a SKU on a parent and a variation's
 *     Name are not brought in (a note says so for descriptions).
 */

export const WOOCOMMERCE_SIGNATURE = ["ID", "Type", "SKU", "Name", "Published", "Parent", "Regular price"] as const;

export const WOOCOMMERCE_SETTINGS: readonly ReaderSetting[] = [
  { key: "source_site_url", question: "What is the store's web address (for redirects later)?", choices: null },
  { key: "vendor", question: "WooCommerce has no vendor field. Which vendor should every product get?", choices: null },
  { key: "as_of", question: "Which date should sale windows be judged on?", choices: null },
];

// ---------------------------------------------------------------------------
// The headings the reader knows (the exporter's own spellings).

const COL = {
  id: "ID",
  type: "Type",
  sku: "SKU",
  gtin: "GTIN, UPC, EAN, or ISBN",
  name: "Name",
  published: "Published",
  visibility: "Visibility in catalog",
  description: "Description",
  saleStarts: "Date sale price starts",
  saleEnds: "Date sale price ends",
  taxStatus: "Tax status",
  inStock: "In stock?",
  stock: "Stock",
  backorders: "Backorders allowed?",
  hsCode: "Commodity code (HS code)",
  origin: "Country of origin",
  salePrice: "Sale price",
  regularPrice: "Regular price",
  categories: "Categories",
  tags: "Tags",
  images: "Images",
  parent: "Parent",
  position: "Position",
  cost: "Cost of goods",
} as const;

const PLACED: readonly (readonly [string, readonly string[]])[] = [
  [COL.id, ["product_key", "variant_key"]],
  [COL.type, ["requires_shipping"]],
  [COL.sku, ["sku"]],
  [COL.gtin, ["barcodes"]],
  [COL.name, ["title", "handle"]],
  [COL.published, ["status", "tags"]],
  [COL.visibility, ["status"]],
  [COL.description, ["description_html"]],
  [COL.saleStarts, ["sale_starts"]],
  [COL.saleEnds, ["sale_ends"]],
  [COL.taxStatus, ["taxable"]],
  [COL.inStock, ["track_inventory", "inventory_qty", "continue_selling"]],
  [COL.stock, ["track_inventory", "inventory_qty"]],
  [COL.backorders, ["continue_selling"]],
  [COL.hsCode, ["hs_code"]],
  [COL.origin, ["country_of_origin"]],
  [COL.salePrice, ["sale_price"]],
  [COL.regularPrice, ["price"]],
  [COL.categories, ["category_paths", "product_type"]],
  [COL.tags, ["tags"]],
  [COL.images, ["images", "variant_image"]],
  [COL.parent, ["product_key"]],
  [COL.cost, ["cost"]],
];

const NOT_NEEDED: readonly (readonly [RegExp, string])[] = [
  [/^is featured\?$/, "Shopify has no featured flag; feature products with a collection"],
  [/^tax class$/, "Shopify sets tax by region and collection, not per product"],
  [/^low stock amount$/, "Shopify has no per-product low-stock level"],
  [/^sold individually\?$/, "Shopify has no one-per-order setting without an app"],
  [/^customs description$/, "Shopify keeps the HS code and country of origin, not a customs description"],
  [/^(?:length|width|height)(?: \(.*\))?$/, "Shopify has no product dimensions; package sizes are set in its shipping settings"],
  [/^allow customer reviews\?$/, "reviews need a Shopify app"],
  [/^purchase note$/, "Shopify has no purchase note"],
  [/^shipping class$/, "set up as Shopify shipping profiles"],
  [/^download (?:limit|expiry days)$|^download \d+ (?:id|name|url)$/, "digital downloads need a Shopify app"],
  [/^grouped products$/, "grouped products are set aside; their products come in on their own"],
  [/^(?:upsells|cross-sells)$/, "linked products don't come across; Shopify suggests related products on its own"],
  [/^(?:external url|button text)$/, "external products are set aside"],
  [/^position$/, "used only to keep WooCommerce's variation order"],
  [/^attribute \d+ visible$/, "Shopify shows every option on the product page"],
  [/^attribute \d+ global$/, "Shopify keeps option names per product"],
  [/^attribute \d+ default$/, "Shopify shows the first variant first"],
];

/** SEO plugins' `Meta:` columns, the shipped alias pack: Yoast first, then Rank Math. */
const SEO_META: Readonly<Record<string, "seo_title" | "seo_description">> = {
  _yoast_wpseo_title: "seo_title",
  rank_math_title: "seo_title",
  _yoast_wpseo_metadesc: "seo_description",
  rank_math_description: "seo_description",
};

/** The weight units WooCommerce offers, as its heading labels them ("Weight (lbs)"). */
const WEIGHT_UNIT: Readonly<Record<string, string>> = { kg: "kg", g: "g", lbs: "lb", oz: "oz" };

const ATTRIBUTE = /^attribute (\d+) (name|value\(s\)|visible|global|default)$/i;
const WEIGHT = /^weight(?: \((.*)\))?$/i;
const META = /^meta:\s*(.+)$/i;

// ---------------------------------------------------------------------------
// The exporter's encodings, undone.

/** The exporter's spreadsheet guard comes off: a ' before = + - @ (or a tab or carriage return). */
function unguard(cell: string): string {
  return /^'[=+\-@\t\r]/.test(cell) ? cell.slice(1) : cell;
}

/** A list cell as its items: split on commas not written "\,", each trimmed, blanks dropped. */
function splitWooList(cell: string): string[] {
  return cell
    .split(/(?<!\\),/)
    .map((item) => item.replace(/\\,/g, ",").trim())
    .filter((item) => item !== "");
}

/** Newlines back from the exporter's "\n" (and its "\\n" for a backslash-n that was really there). */
function decodeNewlines(text: string): string {
  return text.replace(/\\\\n|\\n/g, (m) => (m === "\\n" ? "\n" : "\\n"));
}

/** The exporter's date ("2026-11-18 0:00:00" or "2026-11-18") as the day; anything else as written. */
function wooDate(cell: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(cell.trim());
  return match ? match[1]! : cell;
}

// ---------------------------------------------------------------------------
// Clean-ups (spec 2.4 / rule 5): entities are decoded by the shared helper;
// shortcodes and unsafe elements are WooCommerce's own.

/** Page-builder and embed shortcodes; only the bracket tags go, the words between them stay. */
const SHORTCODE = /\[\/?(?:vc_\w+|et_pb_\w+|fusion_\w+|gallery|caption|embed|video|audio|playlist|contact-form-7|products?|product_page|add_to_cart)\b[^\]]*\]/gi;
// `(?<!\s)`: a try starting inside a run of spaces ends where one from the run's start does, so only that one is made.
const HANDLER_ATTRIBUTE = /(?<!\s)\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;

/**
 * Script, style and iframe elements (or an opening tag with no closing one)
 * removed, then `on…` handlers from every tag. Linear passes (./markup.ts)
 * for /<(script|style|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>|<(?:script|style|iframe)\b[^>]*\/?>/gi
 * and /<[a-z][^>]*>/gi, which reread the rest of the cell at every unclosed tag.
 */
export function stripUnsafeMarkup(html: string): string {
  return replaceTags(removeElements(html, ["script", "style", "iframe"], { loneOpen: true }), /<[a-z]/gi, (tag) => tag.replace(HANDLER_ATTRIBUTE, ""));
}

/**
 * The shortcodes' bracket tags removed. None can end after the last `]`, so
 * only the text up to it is searched: past it, every `[vc_…` would read to
 * the end of the cell for nothing.
 */
export function stripShortcodes(text: string): string {
  const end = text.lastIndexOf("]") + 1;
  return text.slice(0, end).replace(SHORTCODE, "") + text.slice(end);
}

// ---------------------------------------------------------------------------
// Rows and products.

interface WooType {
  readonly raw: string;
  readonly base: string;
  readonly virtual: boolean;
  readonly downloadable: boolean;
}

function parseType(cell: string): WooType {
  const parts = splitWooList(cell).map((p) => p.toLowerCase());
  return {
    raw: cell.trim(),
    base: parts.find((p) => p !== "virtual" && p !== "downloadable") ?? "",
    virtual: parts.includes("virtual"),
    downloadable: parts.includes("downloadable"),
  };
}

interface Source {
  readonly line: number;
  readonly cells: readonly string[];
  readonly type: WooType;
}

interface Attribute {
  readonly name: string;
  /** The value cell with "\," read as a comma, not trimmed (a variation's one value). */
  readonly raw: string;
  /** The value cell as a list (a parent's values). */
  readonly values: readonly string[];
}

interface Product {
  readonly key: string;
  /** The simple or variable row; null when the variations' parent isn't in the file. */
  readonly parent: Source | null;
  readonly variations: Source[];
  /** How the variations named a parent that isn't in the file ("id:2290"). */
  readonly missingParent: string | null;
  readonly firstLine: number;
}

/** One variant about to become a canonical row: its source row and a value per variation axis. */
interface Draft {
  readonly source: Source;
  readonly values: string[];
  /** `<option>=<value>` for each "any" axis filled in, empty for an explicit variation. */
  readonly expanded: readonly string[];
  /** True when the variation's "any" became more than one variant. */
  readonly split: boolean;
}

const key = (name: string) => name.trim().toLowerCase();

/** Every variant of a product may have at most this many rows before C11 says so; expansion stops one past it. */
const VARIANT_LIMIT = 2048;

export const woocommerceReader: SourceReader = {
  platform: "woocommerce",
  label: "WooCommerce",
  settings: WOOCOMMERCE_SETTINGS,
  detect: (headers) => scoreHeadings(headers, WOOCOMMERCE_SIGNATURE),
  read(table: ParsedTable, settings: Readonly<Record<string, string>>): ReaderResult {
    return readWooCommerce(table, settings);
  },
};

function readWooCommerce(table: ParsedTable, settings: Readonly<Record<string, string>>): ReaderResult {
  const { headers } = table;
  const log = new ReaderLog();
  const index = new Map<string, number>();
  headers.forEach((h, i) => {
    if (!index.has(key(h))) index.set(key(h), i);
  });
  const has = (heading: string) => index.has(key(heading));
  const get = (row: { readonly cells: readonly string[] }, heading: string): string => {
    const i = index.get(key(heading));
    return i === undefined ? "" : unguard(row.cells[i] ?? "");
  };
  const rawCell = (row: Source, i: number): string => unguard(row.cells[i] ?? "");

  // Every column's fate, decided once from the heading row.
  for (const [heading, keys] of PLACED) {
    const i = index.get(key(heading));
    if (i !== undefined) log.placed(headers[i]!, keys);
  }
  const attributeSets = new Map<number, { name?: number; values?: number }>();
  const seoColumns: { column: number; field: "seo_title" | "seo_description" }[] = [];
  let weightColumn: number | undefined;
  let weightUnit = "";
  headers.forEach((h, i) => {
    const lower = key(h);
    const attribute = ATTRIBUTE.exec(lower);
    if (attribute && (attribute[2] === "name" || attribute[2] === "value(s)")) {
      const set = attributeSets.get(Number(attribute[1])) ?? {};
      if (attribute[2] === "name") set.name = i;
      else set.values = i;
      attributeSets.set(Number(attribute[1]), set);
      log.placed(h, ["option1_name", "option1_value", "option2_name", "option2_value", "option3_name", "option3_value", "extra_axes"]);
      return;
    }
    const weight = WEIGHT.exec(h.trim());
    if (weight && weightColumn === undefined) {
      weightColumn = i;
      const label = (weight[1] ?? "").trim();
      weightUnit = WEIGHT_UNIT[label.toLowerCase()] ?? label;
      log.placed(h, ["weight", "weight_unit"]);
      return;
    }
    const meta = META.exec(h.trim());
    const seo = meta ? SEO_META[meta[1]!.trim().toLowerCase()] : undefined;
    if (seo) {
      seoColumns.push({ column: i, field: seo });
      log.placed(h, [seo]);
      return;
    }
    const reason = NOT_NEEDED.find(([pattern]) => pattern.test(lower))?.[1];
    if (reason) log.notNeeded(h, reason);
  });
  const columns = log.columns(headers);
  const passThroughColumns = columns.flatMap((c, i) => (c.fate === "passed_through" ? [i] : []));
  // Yoast before Rank Math when a product has both.
  seoColumns.sort((a, b) => Number(headers[a.column]!.toLowerCase().includes("rank_math")) - Number(headers[b.column]!.toLowerCase().includes("rank_math")));
  const sets = [...attributeSets.entries()].sort(([a], [b]) => a - b).map(([, set]) => set);

  const attributesOf = (row: Source): Attribute[] =>
    sets.flatMap((set) => {
      const name = set.name === undefined ? "" : rawCell(row, set.name);
      if (name.trim() === "") return [];
      const cell = set.values === undefined ? "" : rawCell(row, set.values);
      return [{ name, raw: cell.replace(/\\,/g, ","), values: splitWooList(cell) }];
    });

  // 1. Sort the rows: products, variations, and what's set aside.
  const setAside: SetAsideRow[] = [];
  const products: Product[] = [];
  const variableById = new Map<string, Product>();
  const variableBySku = new Map<string, Product>();
  const variations: Source[] = [];
  table.rows.forEach((cells, i) => {
    const line = table.lines[i]!;
    const source: Source = { line, cells, type: parseType(get({ cells }, COL.type)) };
    const { base, raw } = source.type;
    if (base === "variation") return void variations.push(source);
    if (base === "grouped") return void setAside.push({ line, kind: "grouped", reason: "grouped product: Shopify has no grouped type; its products come in on their own" });
    if (base === "external") return void setAside.push({ line, kind: "external", reason: "external (affiliate) product: Shopify has no external product type" });
    if (base !== "simple" && base !== "variable") {
      return void setAside.push({ line, kind: "unknown_type", reason: raw === "" ? "no product type" : `product type "${raw}" isn't a WooCommerce type the reader knows (a plugin's?)` });
    }
    const id = get(source, COL.id).trim();
    const sku = get(source, COL.sku).trim();
    const product: Product = { key: productKey(id, sku, line), parent: source, variations: [], missingParent: null, firstLine: line };
    products.push(product);
    if (base === "variable") {
      if (id !== "") variableById.set(id, product);
      if (sku !== "") variableBySku.set(sku, product);
    }
  });

  // 2. Each variation joins its parent, or a product for a parent that isn't in the file.
  const orphans = new Map<string, Product>();
  for (const variation of variations) {
    if (get(variation, COL.published).trim() === "0") {
      setAside.push({ line: variation.line, kind: "variation_off", reason: "variation turned off in WooCommerce (Published 0); a Shopify variant can't be off" });
      continue;
    }
    const ref = get(variation, COL.parent).trim();
    if (ref === "") {
      setAside.push({ line: variation.line, kind: "no_parent", reason: "variation names no parent product" });
      continue;
    }
    const byId = /^id:\s*(\d+)$/i.exec(ref);
    const parent = byId ? variableById.get(byId[1]!) : variableBySku.get(ref);
    if (parent) {
      parent.variations.push(variation);
      continue;
    }
    let orphan = orphans.get(ref);
    if (!orphan) {
      orphan = { key: byId ? `woocommerce:${byId[1]}` : `woocommerce:sku:${ref}`, parent: null, variations: [], missingParent: ref, firstLine: variation.line };
      orphans.set(ref, orphan);
      products.push(orphan);
    }
    orphan.variations.push(variation);
  }
  products.sort((a, b) => a.firstLine - b.firstLine);

  // 3. Products into canonical rows.
  const catalog = new CatalogBuilder();
  const paths = new Map<string, number[]>();
  const noted = {
    handles: [] as number[],
    notify: [] as number[],
    shared: [] as number[],
    outOfStock: [] as number[],
    downloadable: [] as number[],
    expanded: [] as number[],
    expandedRows: 0,
    split: [] as number[],
    variationDescriptions: [] as number[],
    noVariations: [] as number[],
    partialVisibility: [] as number[],
    placeholders: [] as number[],
    demoted: [] as number[],
    capped: [] as number[],
  };
  const vendor = (settings["vendor"] ?? "").trim();

  /** The product fields, from the parent (or a simple product's own row), the same on every row. */
  function productFields(parent: Source): { values: Record<string, string>; flags: ReaderFlag[] } {
    const flags: ReaderFlag[] = [];
    const name = get(parent, COL.name);
    const title = decodeEntities(name);
    log.cleanup({ line: parent.line, column: COL.name, kind: "entities", from: name, to: title });
    const handle = slugify(title);
    log.cleanup({ line: parent.line, column: COL.name, kind: "handle", from: title, to: handle });
    noted.handles.push(parent.line);

    let description = decodeNewlines(get(parent, COL.description));
    const safe = stripUnsafeMarkup(description);
    if (safe !== description) {
      log.cleanup({ line: parent.line, column: COL.description, kind: "markup", from: description, to: safe });
      flags.push("content_removed");
      description = safe;
    }
    const plain = stripShortcodes(description);
    if (plain !== description) {
      log.cleanup({ line: parent.line, column: COL.description, kind: "shortcode", from: description, to: plain });
      flags.push("content_removed");
      description = plain;
    }

    const published = get(parent, COL.published).trim();
    const tags = splitWooList(get(parent, COL.tags));
    let status = ({ "1": "active", "0": "draft", "-1": "draft", "2": "draft" } as Record<string, string>)[published] ?? published;
    if (published === "0") tags.push("was-private");
    const visibility = get(parent, COL.visibility).trim();
    const shown = visibility.toLowerCase();
    if (status === "active" && shown === "hidden") status = "unlisted";
    else if (shown === "catalog" || shown === "search") noted.partialVisibility.push(parent.line);
    else if (status === "active" && shown !== "" && shown !== "visible" && shown !== "hidden") status = visibility;

    const productPaths = [
      ...new Set(
        splitWooList(get(parent, COL.categories))
          .map((path) => path.split(">").map((s) => s.trim()).filter(Boolean).join(" / "))
          .filter(Boolean),
      ),
    ];
    for (const path of productPaths) paths.set(path, [...(paths.get(path) ?? []), parent.line]);

    const seo: Record<string, string> = {};
    for (const { column, field } of seoColumns) {
      const value = rawCell(parent, column);
      if (value.trim() !== "" && !seo[field]) seo[field] = value;
    }
    if (Object.values(seo).some((v) => /%%[a-z_]+%%|%[a-z_]+%/i.test(v))) noted.placeholders.push(parent.line);
    if (parent.type.downloadable) noted.downloadable.push(parent.line);

    return {
      values: {
        handle,
        title,
        description_html: description,
        vendor,
        product_type: productPaths[0]?.split(" / ").pop() ?? "",
        category_paths: productPaths.join("|"),
        tags: [...new Set(tags)].join(", "),
        status,
        seo_title: seo["seo_title"] ?? "",
        seo_description: seo["seo_description"] ?? "",
        images: splitWooList(get(parent, COL.images)).join("|"),
        taxable: taxable(get(parent, COL.taxStatus)),
      },
      flags,
    };
  }

  /** A variant's own fields, with WooCommerce's inheritance from `parent` where it has one. */
  function variantFields(row: Source, parent: Source | null, isVariation: boolean): Record<string, string> {
    const fromParent = (heading: string) => (parent ? get(parent, heading) : "");
    let weight = weightColumn === undefined ? "" : rawCell(row, weightColumn);
    if (parent && weightColumn !== undefined && (weight.trim() === "" || weight.trim() === "0") && rawCell(parent, weightColumn).trim() !== "") weight = rawCell(parent, weightColumn);

    const stock = get(row, COL.stock).trim();
    const parentStock = fromParent(COL.stock).trim();
    const sharesParent = isVariation && parent !== null && (stock.toLowerCase() === "parent" || (stock === "" && parentStock !== "" && parentStock.toLowerCase() !== "parent"));
    let track = "";
    let quantity = "";
    let backorders = continueSelling(get(row, COL.backorders));
    if (sharesParent) {
      track = "true";
      backorders = continueSelling(fromParent(COL.backorders));
      noted.shared.push(row.line);
    } else if (stock !== "") {
      track = "true";
      quantity = stock;
    } else {
      const inStock = get(row, COL.inStock).trim();
      if (inStock === "0") {
        // Out of stock with no count: tracked at 0, so Shopify won't sell it either.
        track = "true";
        quantity = "0";
        backorders = { value: "false", notify: false };
        noted.outOfStock.push(row.line);
      } else if (has(COL.stock) || has(COL.inStock)) {
        track = inStock === "" || inStock === "1" || inStock.toLowerCase() === "backorder" ? "false" : inStock;
      }
    }
    if (backorders.notify) noted.notify.push(row.line);

    return {
      sku: get(row, COL.sku).trim(),
      barcodes: get(row, COL.gtin).trim(),
      price: get(row, COL.regularPrice),
      sale_price: get(row, COL.salePrice),
      sale_starts: wooDate(get(row, COL.saleStarts)),
      sale_ends: wooDate(get(row, COL.saleEnds)),
      cost: get(row, COL.cost),
      requires_shipping: row.type.virtual ? "false" : "true",
      weight,
      weight_unit: weight.trim() === "" ? "" : weightUnit,
      track_inventory: track,
      continue_selling: backorders.value,
      inventory_qty: quantity,
      variant_image: isVariation ? (splitWooList(get(row, COL.images))[0] ?? "") : "",
      country_of_origin: get(row, COL.origin).trim() || fromParent(COL.origin).trim(),
      hs_code: get(row, COL.hsCode).trim() || fromParent(COL.hsCode).trim(),
      // WooCommerce gives a variation its parent's tax status.
      taxable: taxable(get(isVariation && parent ? parent : row, COL.taxStatus)),
    };
  }

  /** Store-specific columns under their source names: the row's own value, else its parent's. */
  function passThroughOf(row: Source, parent: Source | null): Record<string, string> {
    const out: Record<string, string> = {};
    for (const i of passThroughColumns) {
      const own = rawCell(row, i);
      out[headers[i]!] = own.trim() === "" && parent ? rawCell(parent, i) : own;
    }
    return out;
  }

  for (const product of products) {
    const { parent } = product;
    const product_key = product.key;
    const head = parent ? productFields(parent) : { values: {}, flags: [] as ReaderFlag[] };
    const attributes = parent ? attributesOf(parent) : [];

    // A simple product, or a variable one with no variations here: one `default` row.
    if (product.variations.length === 0 && parent) {
      if (parent.type.base === "variable") noted.noVariations.push(parent.line);
      const passThrough = passThroughOf(parent, null);
      for (const a of attributes) passThrough[a.name] = a.values.join("|");
      catalog.add({
        values: CatalogBuilder.withFlags({ ...head.values, ...variantFields(parent, null, false), product_key, variant_key: "default" }, head.flags),
        passThrough,
        line: parent.line,
      });
      continue;
    }

    // Variation axes: the parent's attributes its variations name, in the parent's order, then any only a variation names.
    const named = new Map<string, string>();
    for (const v of product.variations) for (const a of attributesOf(v)) if (!named.has(key(a.name))) named.set(key(a.name), a.name);
    const axes: { name: string; values: readonly string[] }[] = [];
    for (const a of attributes) if (named.has(key(a.name)) && !axes.some((x) => key(x.name) === key(a.name))) axes.push({ name: a.name, values: a.values });
    for (const [k, name] of named) if (!axes.some((x) => key(x.name) === k)) axes.push({ name, values: [] });
    const productPass: Record<string, string> = {};
    for (const a of attributes) if (!axes.some((x) => key(x.name) === key(a.name))) productPass[a.name] = a.values.join("|");

    // WooCommerce's own variation order (Position), when every variation has one.
    const ordered = product.variations.every((v) => /^-?\d+$/.test(get(v, COL.position).trim()))
      ? [...product.variations].sort((a, b) => Number(get(a, COL.position)) - Number(get(b, COL.position)))
      : product.variations;

    // A blank value means "any": one variant per value the parent lists. An
    // expansion stops one past the variant limit (C11 then says so); every
    // variation still gets at least its own row, so no line goes unused.
    const drafts: Draft[] = [];
    for (const v of ordered) {
      const own = new Map(attributesOf(v).map((a) => [key(a.name), a.raw]));
      const explicit = axes.map((axis) => own.get(key(axis.name)) ?? "");
      const open = axes.flatMap((axis, i) => (explicit[i]!.trim() === "" && axis.values.length > 0 ? [i] : []));
      if (get(v, COL.description).trim() !== "") noted.variationDescriptions.push(v.line);
      if (open.length === 0) {
        drafts.push({ source: v, values: explicit, expanded: [], split: false });
        continue;
      }
      const sizes = open.map((i) => axes[i]!.values.length);
      const total = sizes.reduce((a, b) => a * b, 1);
      const room = Math.max(1, VARIANT_LIMIT + 1 - drafts.length);
      if (total > room) noted.capped.push(v.line);
      const take = Math.min(total, room);
      noted.expanded.push(v.line);
      noted.expandedRows += take;
      if (take > 1) noted.split.push(v.line);
      for (let k = 0; k < take; k += 1) {
        // The k-th combination, the first open axis changing slowest.
        const picks: number[] = [];
        let rest = k;
        for (let j = open.length - 1; j >= 0; j -= 1) {
          picks[j] = rest % sizes[j]!;
          rest = Math.floor(rest / sizes[j]!);
        }
        const values = [...explicit];
        const expanded = open.map((axis, j) => {
          values[axis] = axes[axis]!.values[picks[j]!]!;
          return `${axes[axis]!.name.trim()}=${values[axis]}`;
        });
        drafts.push({ source: v, values, expanded, split: take > 1 });
      }
    }

    // More than 3 axes: an axis with one value across the whole product is kept as a column, not an option (C7 then sees the rest).
    let active = axes.map((_, i) => i);
    if (axes.length > 3) {
      for (const i of axes.map((_, j) => j)) {
        if (active.length <= 3) break;
        const values = new Set(drafts.map((d) => d.values[i]!.trim()));
        const only = [...values][0];
        if (values.size === 1 && only !== undefined && only !== "") {
          productPass[axes[i]!.name] = only;
          active = active.filter((j) => j !== i);
          noted.demoted.push(product.firstLine);
        }
      }
    }

    for (const d of drafts) {
      const v = d.source;
      const id = get(v, COL.id).trim();
      const base = id !== "" ? id : get(v, COL.sku).trim() || `line:${v.line}`;
      const options: Record<string, string> = {};
      active.slice(0, 3).forEach((axis, n) => {
        options[`option${n + 1}_name`] = axes[axis]!.name;
        options[`option${n + 1}_value`] = d.values[axis]!;
      });
      options["extra_axes"] = active
        .slice(3)
        .map((axis) => `${axes[axis]!.name.trim()}=${d.values[axis]!.trim()}`)
        .join("|");
      const own = variantFields(v, parent, true);
      // One WooCommerce variation became several variants: its SKU, barcode and count can't belong to each.
      const split: Record<string, string> = d.split ? { sku: "", barcodes: "", inventory_qty: "" } : {};
      const flags: ReaderFlag[] = [...head.flags, ...(d.expanded.length > 0 ? (["any_expanded"] as const) : [])];
      catalog.add({
        values: CatalogBuilder.withFlags(
          { ...head.values, ...own, ...split, ...options, product_key, variant_key: d.expanded.length > 0 ? `${base}:${d.expanded.join(";")}` : base },
          flags,
        ),
        passThrough: { ...passThroughOf(v, parent), ...productPass },
        line: v.line,
        provenance: parent ? [v.line, parent.line] : [v.line],
      });
    }
  }

  // 4. Notes: what a person should know about the file as a whole.
  const notes: ReaderNote[] = [];
  const add = (kind: string, lines: readonly number[], text: (n: number) => string) => {
    const n = new Set(lines).size;
    if (n > 0) notes.push(note(kind, text(n), lines));
  };
  add("handles_from_names", noted.handles, (n) => `${count(n, "handle was", "handles were")} made from product names: WooCommerce's export has no URL slug. Old URLs come from the store's sitemap later.`);
  for (const orphan of products.filter((p) => p.missingParent !== null)) {
    const ref = orphan.missingParent!;
    const which = /^id:/i.test(ref) ? `product ${ref.replace(/^id:\s*/i, "")}` : `the product with SKU ${ref}`;
    add("missing_parent", orphan.variations.map((v) => v.line), (n) => `${count(n, "variation belongs", "variations belong")} to ${which}, which isn't in this file. Leave them out, or restore that product and export again.`);
  }
  add("any_expanded", noted.expanded, (n) => {
    const words = `${count(n, "variation meant", "variations meant")} "any value" and became ${count(noted.expandedRows, "variant")}.`;
    return noted.split.length > 0 ? `${words} Where one became several, its SKU, barcode and stock count were left blank: one WooCommerce variation can't give each variant its own.` : words;
  });
  add("variant_limit", noted.capped, (n) => `${count(n, "variation")} meaning "any value" would make more than ${VARIANT_LIMIT.toLocaleString("en-US")} variants; the expansion stopped one past the limit.`);
  add("backorder_notify", noted.notify, (n) => `${count(n, "variant allows", "variants allow")} backorders with a notice to the customer. Shopify keeps selling but shows no backorder notice.`);
  add("shared_stock", noted.shared, (n) => `${count(n, "variation shares", "variations share")} one stock count with ${n === 1 ? "its" : "their"} product. Shopify counts stock per variant, so set each one's quantity there.`);
  add("out_of_stock_untracked", noted.outOfStock, (n) => `${count(n, "variant was", "variants were")} marked out of stock with no stock count. ${n === 1 ? "It comes" : "They come"} in tracked at 0, so ${n === 1 ? "it" : "they"} can't be bought.`);
  add("no_variations", noted.noVariations, (n) => `${count(n, "variable product has", "variable products have")} no variations in this file, so there's no price to bring in.`);
  add("variation_descriptions", noted.variationDescriptions, (n) => `${count(n, "variation has its", "variations have their")} own description. Shopify variants have none, so ${n === 1 ? "it isn't" : "they aren't"} brought in.`);
  add("downloadable", noted.downloadable, (n) => `${count(n, "product is", "products are")} downloadable. Shopify needs a digital-downloads app for the files.`);
  add("partial_visibility", noted.partialVisibility, (n) => `${count(n, "product shows", "products show")} only in the shop or only in search in WooCommerce. Shopify lists ${n === 1 ? "it" : "them"} in both.`);
  add("seo_placeholders", noted.placeholders, (n) => `${count(n, "product's", "products'")} SEO text uses plugin placeholders like %%title%%. Shopify doesn't fill them in.`);
  add("options_demoted", noted.demoted, (n) => `${count(n, "product has", "products have")} more than 3 options; an option with one value across the product is kept as a column instead.`);
  const asideByReason = new Map<string, number[]>();
  for (const s of setAside) asideByReason.set(s.reason, [...(asideByReason.get(s.reason) ?? []), s.line]);
  for (const [reason, lines] of asideByReason) add("set_aside", lines, (n) => `${count(n, "row")} set aside: ${reason}.`);

  return {
    platform: "woocommerce",
    catalog: catalog.table(),
    categoryMap: categoryMapTable(paths),
    notes,
    cleanups: log.cleanups,
    setAside,
    columns,
  };
}

function productKey(id: string, sku: string, line: number): string {
  if (id !== "") return `woocommerce:${id}`;
  return sku !== "" ? `woocommerce:sku:${sku}` : `woocommerce:line:${line}`;
}

/** `Tax status`: taxable is yes, shipping (only shipping taxed) and none are no; anything else as written. */
function taxable(cell: string): string {
  const value = cell.trim().toLowerCase();
  if (value === "taxable") return "true";
  if (value === "shipping" || value === "none") return "false";
  return cell.trim();
}

/** `Backorders allowed?`: 1 and notify keep selling, 0 doesn't; anything else as written. */
function continueSelling(cell: string): { value: string; notify: boolean } {
  const value = cell.trim().toLowerCase();
  if (value === "1") return { value: "true", notify: false };
  if (value === "notify") return { value: "true", notify: true };
  if (value === "0") return { value: "false", notify: false };
  return { value: cell.trim(), notify: false };
}
