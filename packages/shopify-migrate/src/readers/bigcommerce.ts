import type { ParsedTable } from "@adminigloo/intake/pure";
import { slugify, type ReaderFlag } from "../model.js";
import { CatalogBuilder, categoryMapTable, cleanDescription, note, passThroughName, ReaderLog, scoreHeadings } from "./shared.js";

// Kept importable from here, where the BigCommerce reader first needed it.
export { cleanDescription } from "./shared.js";
import type { ReaderNote, ReaderResult, ReaderSetting, SetAsideRow, SourceReader } from "./types.js";
import { plural } from "../words.js";

/**
 * BigCommerce product export, modern Import/Export experience: spec section 3.3.
 *
 * Read 2026-11-24 (BigCommerce's help centre, rendered in a browser), and the
 * only sources for the rules below:
 *   - every heading, its codes and its list separators ("Table of Supported Fields"):
 *     https://support.bigcommerce.com/s/article/Supported-Product-Fields
 *   - Variant rows (blank Price or Weight = the product's), the Options formats
 *     (Radio, Dropdown, Rectangle, Swatch `Value[#hex]`, `Value[#a;#b]` or
 *     `Value[pattern url]`, Picklist `Value=Name[ProductID=#]`; options written
 *     one after another, on separate lines or with a space), Image rows, Video
 *     rows, custom fields as JSON:
 *     https://support.bigcommerce.com/s/article/Importing-Complex-Attributes
 *   - Item is Product, Variant, Image or Video; Inventory Tracking blank or none
 *     means not tracked; category ids from the control panel:
 *     https://support.bigcommerce.com/s/article/Importing-Your-Catalog-from-Scratch
 *   - modifiers and customizations aren't imported or exported; categories by id:
 *     https://support.bigcommerce.com/s/article/Modern-Import-Export-Overview
 *   - one Variant row per variant (no Rule rows), brands by id, Video rows,
 *     images as rows: https://support.bigcommerce.com/s/article/Legacy-Import-Export-Overview
 *   - (secondary) a modern export of BigCommerce's own sample catalog, committed
 *     2023-07-27 in fusionary/Fusionary.BigCommerceApi on GitHub
 *     (Fusionary.BigCommerce.Tests/v3-product-import-template.csv): the heading
 *     order, `physical` in lower case, `0.00` written for prices never set,
 *     options with nothing between them, and an older custom-field form
 *     (`id=2|Key=Value;id=3|Key 2=Value 2`).
 *
 * GATE G1 IS STILL OPEN: none of this has been checked against an export
 * from a trial store in the owner's account. When one arrives, only the
 * dictionary below should need to change, not the logic.
 *
 * What the reader does, and nothing more (it never parses a price, rounds
 * or guesses):
 *   - Rows come in blocks under their Product row. Each Variant row is one
 *     canonical row; a product with no Variant rows is one row keyed
 *     "default". Image rows feed every row of their product; Video rows are
 *     set aside (Shopify's product import has no place for them).
 *   - Identity: product_key `bigcommerce:<Product ID>` (the product's SKU
 *     when the ID is blank); variant_key the Variant ID, else its SKU, else
 *     its option values.
 *   - A blank Price, Weight, Retail Price or Sale Price on a Variant row
 *     takes the product's (the guide says so for Price and Weight; the same
 *     for the two others is the Catalog API's rule, NOT re-read today). A
 *     pass-through column does the same. Barcodes, SKU, stock, cost and the
 *     variant image are the row's own.
 *   - `0.00` in Retail, Sale or Cost Price is BigCommerce's "not set", so it
 *     stays blank; a Price of 0.00 is kept (it's a real price).
 *   - Codes: TRUE / FALSE (any case); Is Visible to active or draft; Type
 *     physical / digital to requires_shipping; Inventory Tracking none,
 *     product or variant. Any other code passes through as written, so the
 *     engine raises it.
 */

export const BIGCOMMERCE_SIGNATURE = ["Item", "ID", "Name", "Type", "SKU", "Options"] as const;

export const BIGCOMMERCE_SETTINGS: readonly ReaderSetting[] = [
  { key: "weight_unit", question: "Which weight unit does the store use?", choices: ["g", "kg", "lb", "oz"] },
  { key: "category_names", question: 'Paste the category list from the control panel: one category per line, its id then its name or path ("24, Shop All/Camp/Tents").', choices: null },
  { key: "brand_names", question: 'Paste the brand list: one brand per line, its id then its name ("7, Sego Ridge").', choices: null },
  { key: "retail_as_compare_at", question: "Use Retail Price (MSRP) as the compare-at price?", choices: ["yes", "no"] },
  { key: "as_of", question: "Which date should sale windows be judged on?", choices: null },
];

/** The headings the reader reads, as BigCommerce spells them. */
const COL = {
  item: "Item",
  id: "ID",
  name: "Name",
  type: "Type",
  sku: "SKU",
  options: "Options",
  tracking: "Inventory Tracking",
  stock: "Current Stock",
  price: "Price",
  cost: "Cost Price",
  retail: "Retail Price",
  sale: "Sale Price",
  brand: "Brand ID",
  categories: "Categories",
  description: "Description",
  customFields: "Custom Fields",
  pageTitle: "Page Title",
  url: "Product URL",
  metaDescription: "Meta Description",
  upc: "UPC/EAN",
  gtin: "Global Trade Number",
  weight: "Weight",
  visible: "Is Visible",
  variantImage: "Variant Image URL",
  imageExport: "Internal Image URL (Export)",
  imageImport: "Image URL (Import)",
  imageAlt: "Image Description",
  thumbnail: "Image is Thumbnail",
  imageSort: "Image Sort Order",
  youtube: "YouTube ID",
} as const;

const OPTION_KEYS = ["option1_name", "option1_value", "option2_name", "option2_value", "option3_name", "option3_value", "extra_axes"];

/** Columns placed on canonical keys (Retail Price, Custom Fields and Options are settled while reading). */
const PLACED: readonly (readonly [string, readonly string[]])[] = [
  [COL.item, ["product_key", "variant_key"]],
  [COL.id, ["product_key", "variant_key"]],
  [COL.name, ["title"]],
  [COL.type, ["requires_shipping"]],
  [COL.sku, ["sku", "variant_key"]],
  [COL.tracking, ["track_inventory"]],
  [COL.stock, ["inventory_qty"]],
  [COL.price, ["price"]],
  [COL.cost, ["cost"]],
  [COL.sale, ["sale_price"]],
  [COL.brand, ["vendor"]],
  [COL.categories, ["category_paths"]],
  [COL.description, ["description_html"]],
  [COL.pageTitle, ["seo_title"]],
  [COL.url, ["source_url", "handle"]],
  [COL.metaDescription, ["seo_description"]],
  [COL.upc, ["barcodes"]],
  [COL.gtin, ["barcodes"]],
  [COL.weight, ["weight", "weight_unit"]],
  [COL.visible, ["status"]],
  [COL.variantImage, ["variant_image"]],
  [COL.imageExport, ["images"]],
  [COL.imageImport, ["images"]],
  [COL.imageAlt, ["image_alts"]],
  [COL.thumbnail, ["images"]],
  [COL.imageSort, ["images"]],
];

const VIDEO_REASON = "YouTube videos are set aside: Shopify's product import has no place for them";
const SHIPPERHQ_REASON = "a ShipperHQ shipping setting; shipping is set up again in Shopify";

/** Columns with nothing to bring across, each with the line the "Not needed in Shopify" list shows. */
const NOT_NEEDED: Readonly<Record<string, string>> = {
  Channels: "storefront channel ids; sales channels are chosen when products are published in Shopify",
  "Low Stock": "a restock alert level; Shopify has no field for it",
  "Bin Picking Number": "a warehouse bin location; Shopify has no field for it",
  "Free Shipping": "shipping is set up again in Shopify's shipping settings",
  "Fixed Shipping Cost": "shipping is set up again in Shopify's shipping settings",
  "Is Featured": "a BigCommerce storefront setting",
  Warranty: "warranty text isn't brought in; add it to the description if you need it",
  "Sort Order": "the order on BigCommerce category pages; Shopify collections sort on their own",
  "Show Product Condition": "a BigCommerce storefront setting",
  // As in the WooCommerce reader: a per-product tax class has no Shopify home.
  "Tax Class": "Shopify sets tax by region and collection, not per product",
  "Meta Keywords": "search engines no longer read meta keywords",
  "Search Keywords": "tag candidates; not brought in automatically",
  "Shipping Groups": SHIPPERHQ_REASON,
  "Origin Locations": SHIPPERHQ_REASON,
  "Dimensional Rules": SHIPPERHQ_REASON,
  [COL.youtube]: VIDEO_REASON,
  "Video Title": VIDEO_REASON,
  "Video Description": VIDEO_REASON,
  "Video Sort Order": VIDEO_REASON,
};

const key = (heading: string) => heading.trim().toLowerCase();
const KNOWN = new Set([...PLACED.map(([h]) => key(h)), ...Object.keys(NOT_NEEDED).map(key), key(COL.retail), key(COL.customFields), key(COL.options)]);

/** Option types that make variants (the guide's list) and the modifier types that can't. */
const PLAIN_TYPES = new Set(["radio", "dropdown", "rectangle"]);
const PICK_LIST_TYPES = new Set(["picklist", "picklistwithimages"]);
const MODIFIER_TYPES = new Set(["text", "multilinetext", "checkbox", "file", "date", "number", "numbers"]);

const NOT_SET = /^0+(?:\.0+)?$/;
/** Pass-through dimensions, where BigCommerce writes 0.00 for "not set". */
const DIMENSIONS = new Set(["width", "height", "depth"]);
const HANDLE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

interface SourceRow {
  readonly line: number;
  readonly cells: readonly string[];
}

interface Block {
  readonly product: SourceRow;
  readonly variants: SourceRow[];
  readonly images: SourceRow[];
}

interface ParsedOption {
  readonly type: string;
  readonly name: string;
  readonly value: string;
  /** A swatch's colours or pattern link, from `Value[...]`. */
  readonly swatch: string;
}

/** One option in a product's shape: its name, and which repeat of that name it is on a row. */
interface Axis {
  readonly name: string;
  readonly nth: number;
}

export const bigcommerceReader: SourceReader = {
  platform: "bigcommerce",
  label: "BigCommerce",
  settings: BIGCOMMERCE_SETTINGS,
  detect: (headers) => scoreHeadings(headers, BIGCOMMERCE_SIGNATURE),
  read: readBigCommerce,
};

/**
 * The Options cell of a Variant row as options. Each option starts at a
 * `Type=` token, so whatever sits between options (nothing, a space, a line
 * break) doesn't matter. Null when the cell doesn't follow the format.
 */
export function parseBigCommerceOptions(cell: string): ParsedOption[] | null {
  if (cell.trim() === "") return [];
  const pieces = cell.split(/(?=Type=)/).filter((piece) => piece.trim() !== "");
  const out: ParsedOption[] = [];
  for (const piece of pieces) {
    const m = /^Type=([^|]*)\|Name=([^|]*)\|(?:Config=\[[^\]]*\]\|)?Value=([\s\S]*)$/.exec(piece.trim());
    if (!m) return null;
    const type = m[1]!.trim().toLowerCase();
    let value = m[3]!.trim();
    let swatch = "";
    const bracket = /^([\s\S]*?)\s*\[([^\[\]]*)\]$/.exec(value);
    if (bracket && (type === "swatch" || PICK_LIST_TYPES.has(type))) {
      value = bracket[1]!.trim();
      if (type === "swatch") swatch = bracket[2]!.trim();
    }
    out.push({ type, name: m[2]!.trim(), value, swatch });
  }
  return out;
}

/**
 * The Custom Fields cell as name/value pairs. Two forms: the JSON array the
 * help centre documents (`[{"id":3,"name":"Fill Power","value":"800"}]`)
 * and the older export form (`id=3|Fill Power=800;id=4|Feature=Hood`, or
 * without ids). `&quot;` in a value is the guide's own escape for a quote.
 * Null when the cell can't be read.
 */
export function parseBigCommerceCustomFields(cell: string): { name: string; value: string }[] | null {
  const text = cell.trim();
  if (text === "") return [];
  if (text.startsWith("[")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return null;
    }
    if (!Array.isArray(parsed)) return null;
    const out: { name: string; value: string }[] = [];
    for (const entry of parsed) {
      if (typeof entry !== "object" || entry === null) return null;
      const { name, value } = entry as { name?: unknown; value?: unknown };
      if (typeof name !== "string" || name.trim() === "" || (typeof value !== "string" && typeof value !== "number")) return null;
      out.push({ name: name.trim(), value: String(value).trim() });
    }
    return out;
  }
  const entries = /^id=\d+\|/.test(text) ? text.split(/;(?=\s*id=\d+\|)/) : text.split(";");
  const out: { name: string; value: string }[] = [];
  for (const raw of entries) {
    const entry = raw.trim().replace(/^id=\d+\|/, "");
    if (entry === "") continue;
    const eq = entry.indexOf("=");
    if (eq <= 0) return null;
    out.push({ name: entry.slice(0, eq).trim(), value: entry.slice(eq + 1).trim() });
  }
  return out;
}

/** A pasted "id, name" list (one per line; tab, comma, colon, equals, pipe or a space after the id). */
export function parseIdList(text: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of (text ?? "").split(/\r?\n/)) {
    const m = /^\s*#?(\d+)\s*(?:[\t,:=|]|\s)\s*(.*?)\s*$/.exec(line);
    if (m && m[2] !== "") out.set(m[1]!, m[2]!);
  }
  return out;
}

/** A category name or path as the map keys it: segments split at `/` or `>`, joined with " / ". */
function categoryPath(name: string): string {
  return name.split(/\s*[\/>]\s*/).map((s) => s.trim()).filter(Boolean).join(" / ");
}

const yesNo = (cell: string) => (/^true$/i.test(cell) ? "true" : /^false$/i.test(cell) ? "false" : cell);
const unique = <T>(items: readonly T[]) => [...new Set(items)];

function readBigCommerce(table: ParsedTable, settings: Readonly<Record<string, string>>): ReaderResult {
  const at = new Map<string, number>();
  table.headers.forEach((h, i) => {
    if (!at.has(key(h))) at.set(key(h), i);
  });
  const heading = (name: string) => table.headers[at.get(key(name)) ?? -1];
  const raw = (row: SourceRow, name: string) => {
    const i = at.get(key(name));
    return i === undefined ? "" : (row.cells[i] ?? "");
  };
  const cell = (row: SourceRow, name: string) => raw(row, name).trim();
  const sourceNames = new Set(table.headers.map(key));
  const passColumns = table.headers.filter((h) => !KNOWN.has(key(h)));

  const log = new ReaderLog();
  const catalog = new CatalogBuilder();
  const paths = new Map<string, number[]>();
  const setAside: SetAsideRow[] = [];
  const noteLines = new Map<string, number[]>();
  const noted = (kind: string, line: number) => noteLines.set(kind, [...(noteLines.get(kind) ?? []), line]);
  const extraNames = new Map<string, Set<string>>(); // note kind -> the names it mentions
  let catalogRows = 0;

  for (const [h, keys] of PLACED) if (heading(h)) log.placed(heading(h)!, keys);
  for (const [h, reason] of Object.entries(NOT_NEEDED)) if (heading(h)) log.notNeeded(heading(h)!, reason);

  const categoryNames = parseIdList(settings["category_names"]);
  const brandNames = parseIdList(settings["brand_names"]);
  const weightUnit = (settings["weight_unit"] ?? "").trim();
  const retailAnswer = (settings["retail_as_compare_at"] ?? "").trim().toLowerCase();
  const retailYes = retailAnswer === "yes" || retailAnswer === "true";
  if (heading(COL.retail)) {
    if (retailYes) log.placed(heading(COL.retail)!, ["compare_at_price"]);
    else log.notNeeded(heading(COL.retail)!, retailAnswer === "" ? "not used as the compare-at price until you answer that question" : "not used as the compare-at price (the setting says no)");
  }

  // Without an Item column this isn't the modern format (the legacy Bulk Edit file has `Item Type`).
  const rows: SourceRow[] = table.rows.map((cells, i) => ({ line: table.lines[i]!, cells }));
  if (!heading(COL.item)) {
    const legacy = at.has(key("Item Type"));
    const reason = legacy ? "a legacy Bulk Edit export (Item Type), which comes in v1.1" : "no Item column, so this isn't a modern BigCommerce export";
    for (const r of rows) setAside.push({ line: r.line, kind: "not_modern", reason });
    for (const h of table.headers) log.notNeeded(h, "nothing was read from this file");
    return {
      platform: "bigcommerce",
      catalog: catalog.table(),
      categoryMap: categoryMapTable(paths),
      notes: rows.length ? [note("not_modern", `${plural(rows.length, "row")} set aside: ${reason}.`, rows.map((r) => r.line))] : [],
      cleanups: log.cleanups,
      setAside,
      columns: log.columns(table.headers),
    };
  }

  // Rows into blocks, each under its Product row.
  const blocks: Block[] = [];
  for (const r of rows) {
    const item = cell(r, COL.item);
    const current = blocks[blocks.length - 1];
    switch (item.toLowerCase()) {
      case "product":
        blocks.push({ product: r, variants: [], images: [] });
        break;
      case "variant":
      case "image":
        if (!current) setAside.push({ line: r.line, kind: "no_product", reason: `a ${item} row above every Product row, so it belongs to no product` });
        else if (item.toLowerCase() === "variant") current.variants.push(r);
        else if (cell(r, COL.imageImport) || cell(r, COL.imageExport)) current.images.push(r);
        else setAside.push({ line: r.line, kind: "image_without_link", reason: "an Image row with no image link" });
        break;
      case "video":
        setAside.push({ line: r.line, kind: "video", reason: `a YouTube video${cell(r, COL.youtube) ? ` (${cell(r, COL.youtube)})` : ""}; Shopify's product import has no place for it, so add it in Shopify` });
        noted("video", r.line);
        break;
      default:
        setAside.push({ line: r.line, kind: "unknown_item", reason: item === "" ? "the Item column is blank" : `the Item column says "${item}", not Product, Variant, Image or Video` });
    }
  }

  const customFieldColumns: string[] = [];
  const optionColumns: string[] = [];
  let anyCustomFields = false;

  for (const block of blocks) {
    const p = block.product;
    const id = cell(p, COL.id);
    const productKey = id ? `bigcommerce:${id}` : cell(p, COL.sku) ? `bigcommerce:sku:${cell(p, COL.sku)}` : "";
    if (!id) noted("product_id_missing", p.line);
    const hasVariants = block.variants.length > 0;
    const flags: ReaderFlag[] = [];
    const productPass: Record<string, string> = {};

    // Handle: the Product URL's last segment; slugged (and logged) only when it isn't a handle already.
    const url = cell(p, COL.url);
    const segment = url.split(/[?#]/)[0]!.split("/").filter(Boolean).pop() ?? "";
    let handle = segment;
    if (!HANDLE.test(segment)) {
      handle = slugify(segment || raw(p, COL.name));
      log.cleanup({ line: p.line, column: segment ? heading(COL.url)! : heading(COL.name) ?? COL.name, kind: "handle", from: segment || raw(p, COL.name), to: handle });
    }

    const description = raw(p, COL.description);
    const cleaned = cleanDescription(description);
    if (cleaned !== description) {
      log.cleanup({ line: p.line, column: heading(COL.description)!, kind: "markup", from: description, to: cleaned });
      flags.push("content_removed");
    }

    // Categories: ids through the pasted list; an id not in it stands in as `#<id>`.
    const ids = unique(cell(p, COL.categories).split(";").map((s) => s.trim()).filter(Boolean));
    const productPaths = unique(
      ids.map((cid) => {
        const named = categoryNames.get(cid);
        if (named !== undefined && categoryPath(named) !== "") return categoryPath(named);
        const kind = categoryNames.size ? "unknown_category_id" : "category_list_missing";
        noted(kind, p.line);
        addName(extraNames, kind, cid);
        if (!flags.includes("unknown_category_id")) flags.push("unknown_category_id");
        return `#${cid}`;
      }),
    );
    for (const path of productPaths) paths.set(path, [...(paths.get(path) ?? []), p.line]);

    const brandId = cell(p, COL.brand);
    const vendor = brandId ? (brandNames.get(brandId) ?? "") : "";
    if (brandId && vendor === "") {
      noted(brandNames.size ? "unknown_brand_id" : "brand_list_missing", p.line);
      addName(extraNames, "unknown_brand_id", brandId);
    }

    // Custom fields: one column per name, repeats on a product joined with " | ".
    const fields = parseBigCommerceCustomFields(raw(p, COL.customFields));
    if (fields === null) {
      productPass[COL.customFields] = raw(p, COL.customFields);
      customFieldColumns.push(COL.customFields);
      flags.push("unsplittable_attributes");
    } else {
      const byName = new Map<string, string[]>();
      for (const f of fields) byName.set(f.name, [...(byName.get(f.name) ?? []), f.value]);
      for (const [name, values] of byName) {
        anyCustomFields = true;
        const column = sourceNames.has(key(name)) ? `${name} (custom field)` : name;
        let value = values.join(" | ");
        if (/&quot;/.test(value)) {
          const decoded = value.replace(/&quot;/g, '"');
          log.cleanup({ line: p.line, column, kind: "entities", from: value, to: decoded });
          value = decoded;
        }
        if (values.length > 1) log.cleanup({ line: p.line, column, kind: "joined", from: values.join("\n"), to: value });
        productPass[column] = value;
        customFieldColumns.push(column);
      }
    }

    // Images: the thumbnail first (Shopify's first image is the featured one), then by sort order, then file order.
    const images = block.images
      .map((r, order) => ({
        url: cell(r, COL.imageImport) || cell(r, COL.imageExport),
        fromStore: !cell(r, COL.imageImport),
        alt: cell(r, COL.imageAlt),
        thumb: /^true$/i.test(cell(r, COL.thumbnail)),
        sort: Number(cell(r, COL.imageSort)) || 0,
        order,
      }))
      .sort((a, b) => Number(b.thumb) - Number(a.thumb) || a.sort - b.sort || a.order - b.order);
    const imageLines = block.images.map((r) => r.line);
    const storeImages = images.some((i) => i.fromStore) || block.variants.some((v) => cell(v, COL.variantImage) !== "");
    if (storeImages) noted("store_images", p.line);

    // The product's options: names in the order first seen, a repeated name on one row being its own option.
    const parsed = block.variants.map((v) => {
      const options = parseBigCommerceOptions(raw(v, COL.options));
      if (options === null) return null;
      for (const o of options) {
        const kind = MODIFIER_TYPES.has(o.type) ? "modifier" : PICK_LIST_TYPES.has(o.type) ? "pick_list" : o.type === "swatch" || PLAIN_TYPES.has(o.type) ? null : "unknown_option_type";
        if (kind === null) continue;
        noted(kind, kind === "pick_list" ? p.line : v.line);
        addName(extraNames, kind, kind === "unknown_option_type" ? o.type : o.name);
      }
      return options.filter((o) => !MODIFIER_TYPES.has(o.type));
    });
    const axes: Axis[] = [];
    const placedOptions = parsed.map((options) => {
      const seen = new Map<string, number>();
      return (options ?? []).map((o) => {
        const nth = seen.get(o.name) ?? 0;
        seen.set(o.name, nth + 1);
        if (!axes.some((a) => a.name === o.name && a.nth === nth)) axes.push({ name: o.name, nth });
        return { ...o, nth };
      });
    });
    const valueOf = (i: number, axis: Axis) => placedOptions[i]!.find((o) => o.name === axis.name && o.nth === axis.nth);
    // More than 3 options: one with the same value on every variant is moved to its own column, last first (C7).
    const demoted: { axis: Axis; value: string; column: string }[] = [];
    for (let a = axes.length - 1; a >= 0 && axes.length - demoted.length > 3; a -= 1) {
      const axis = axes[a]!;
      const values = unique(block.variants.map((_, i) => valueOf(i, axis)?.value ?? ""));
      if (values.length === 1 && values[0] !== "") {
        const column = sourceNames.has(key(axis.name)) ? `${axis.name} (option)` : axis.name;
        demoted.push({ axis, value: values[0]!, column });
        productPass[column] = values[0]!;
        optionColumns.push(column);
        noted("option_demoted", p.line);
        addName(extraNames, "option_demoted", axis.name);
      }
    }
    const shape = axes.filter((a) => !demoted.some((d) => d.axis === a));

    const tracking = cell(p, COL.tracking).toLowerCase();
    const tracked = tracking === "" || tracking === "none" ? "false" : tracking === "product" || tracking === "variant" ? "true" : cell(p, COL.tracking);
    if (tracking === "product" && hasVariants) noted("stock_on_product", p.line);
    if (hasVariants && cell(p, COL.sku)) noted("product_sku_unused", p.line);
    const barcodesOf = (r: SourceRow) => unique([cell(r, COL.upc), cell(r, COL.gtin)].filter(Boolean)).join("|");
    if (hasVariants && barcodesOf(p)) noted("product_barcode_unused", p.line);
    const shipping = cell(p, COL.type).toLowerCase();
    const requiresShipping = shipping === "physical" ? "true" : shipping === "digital" ? "false" : cell(p, COL.type);
    const visible = cell(p, COL.visible);
    const status = /^true$/i.test(visible) ? "active" : /^false$/i.test(visible) ? "draft" : visible;

    const own = hasVariants ? block.variants : [p];
    own.forEach((r, i) => {
      const isVariant = r !== p;
      const inherit = (name: string) => (isVariant && cell(r, name) !== "" ? cell(r, name) : cell(p, name));
      const setOrBlank = (value: string) => (NOT_SET.test(value) ? "" : value);
      const rowFlags = [...flags];
      const pass: Record<string, string> = {};
      for (const h of passColumns) {
        const value = isVariant && raw(r, h).trim() !== "" ? raw(r, h) : raw(p, h);
        // A dimension of 0.00 is "not set", as with the prices: blank, so an unused column raises nothing.
        pass[h] = DIMENSIONS.has(key(h)) ? setOrBlank(value.trim()) : value;
      }
      Object.assign(pass, productPass);

      const optionValues: Record<string, string> = {};
      let variantKey = "default";
      if (isVariant) {
        const options = parsed[i];
        if (options === null) {
          rowFlags.push("unsplittable_attributes");
          pass[COL.options] = raw(r, COL.options);
          if (!optionColumns.includes(COL.options)) optionColumns.push(COL.options);
        }
        shape.forEach((axis, n) => {
          const value = valueOf(i, axis)?.value ?? "";
          if (n < 3) {
            optionValues[`option${n + 1}_name`] = axis.name;
            optionValues[`option${n + 1}_value`] = value;
          }
        });
        optionValues["extra_axes"] = shape.slice(3).map((axis) => `${axis.name}=${valueOf(i, axis)?.value ?? ""}`).join("|");
        for (const o of placedOptions[i]!) {
          if (o.swatch === "") continue;
          const column = `${o.name} swatch`;
          pass[column] = o.swatch;
          if (!optionColumns.includes(column)) optionColumns.push(column);
        }
        variantKey = cell(r, COL.id) || cell(r, COL.sku) || (placedOptions[i] ?? []).map((o) => `${o.name}=${o.value}`).join(";");
      }

      const weight = inherit(COL.weight);
      if (weight !== "" && weightUnit === "") noted("weight_unit_missing", r.line);
      const retail = setOrBlank(inherit(COL.retail));
      if (retail !== "" && retailAnswer === "") noted("retail_unanswered", r.line);
      let qty = "";
      if (tracking === "variant" || (tracking === "product" && !hasVariants)) qty = cell(r, COL.stock);
      else if (tracked !== "true" && tracked !== "false") qty = cell(r, COL.stock);

      catalog.add({
        values: CatalogBuilder.withFlags(
          {
            product_key: productKey,
            variant_key: variantKey,
            handle,
            title: raw(p, COL.name),
            description_html: cleaned,
            vendor,
            category_paths: productPaths.join("|"),
            status,
            seo_title: cell(p, COL.pageTitle),
            seo_description: cell(p, COL.metaDescription),
            images: images.map((img) => img.url).join("|"),
            image_alts: images.some((img) => img.alt) ? images.map((img) => img.alt).join("|") : "",
            source_url: url,
            ...optionValues,
            sku: cell(r, COL.sku),
            barcodes: barcodesOf(r),
            price: inherit(COL.price),
            compare_at_price: retailYes ? retail : "",
            sale_price: setOrBlank(inherit(COL.sale)),
            cost: setOrBlank(cell(r, COL.cost)),
            requires_shipping: requiresShipping,
            weight,
            weight_unit: weight === "" ? "" : weightUnit,
            track_inventory: tracked,
            inventory_qty: qty,
            variant_image: isVariant ? cell(r, COL.variantImage) : "",
          },
          rowFlags,
        ),
        passThrough: pass,
        line: r.line,
        provenance: unique([r.line, p.line, ...imageLines]),
      });
      catalogRows += 1;
    });
  }

  // A pass-through column needs a row to travel on; with none, it's honestly not needed.
  if (catalogRows === 0) for (const h of passColumns) log.notNeeded(h, "no product row in this file to carry it");

  if (heading(COL.customFields)) {
    if (anyCustomFields || customFieldColumns.length) log.unpacked(heading(COL.customFields)!, [], unique(customFieldColumns).map(passThroughName));
    else log.notNeeded(heading(COL.customFields)!, "no product in this file has custom fields");
  }
  if (heading(COL.options)) log.placed(heading(COL.options)!, [...OPTION_KEYS, ...unique(optionColumns)]);

  return {
    platform: "bigcommerce",
    catalog: catalog.table(),
    categoryMap: categoryMapTable(paths),
    notes: buildNotes(noteLines, extraNames, setAside),
    cleanups: log.cleanups,
    setAside,
    columns: log.columns(table.headers),
  };
}

function addName(names: Map<string, Set<string>>, kind: string, name: string): void {
  names.set(kind, new Set([...(names.get(kind) ?? []), name]));
}

/** The file-level notes the Upload stage shows, in a fixed order. */
function buildNotes(lines: ReadonlyMap<string, readonly number[]>, names: ReadonlyMap<string, ReadonlySet<string>>, setAside: readonly SetAsideRow[]): ReaderNote[] {
  const listed = (kind: string) => [...(names.get(kind) ?? [])].join(", ");
  const first = (kind: string) => [...(names.get(kind) ?? [])][0] ?? "";
  // Each text takes the count and picks its own words for one or many.
  const words: [string, (n: number, one: boolean) => string][] = [
    ["store_images", (n, one) => `${plural(n, "product")} ${one ? "has" : "have"} images hosted by the BigCommerce store, and those links stay public only while the store is open. Move before you close your BigCommerce store.`],
    ["video", (n, one) => `${plural(n, "YouTube video")} set aside: Shopify's product import has no place for ${one ? "it" : "them"}, so add ${one ? "it" : "them"} to the product in Shopify.`],
    ["category_list_missing", (n, one) => `${plural(n, "product")} ${one ? "lists" : "list"} category ids, but no category list was pasted, so each id stands in as its own path ("#${first("category_list_missing")}"). Paste the list to name them.`],
    ["unknown_category_id", (n, one) => `${plural(n, "product")} ${one ? "uses" : "use"} a category id that isn't in the pasted list (${listed("unknown_category_id")}); the id stands in as the path ("#${first("unknown_category_id")}").`],
    ["brand_list_missing", (n, one) => `${plural(n, "product")} ${one ? "has" : "have"} a brand id, but no brand list was pasted, so Vendor is left blank. Paste the list to fill it.`],
    ["unknown_brand_id", (n, one) => `${plural(n, "product")} ${one ? "uses" : "use"} a brand id that isn't in the pasted list (${listed("unknown_brand_id")}), so Vendor is left blank.`],
    ["weight_unit_missing", (n, one) => `${plural(n, "row")} ${one ? "has" : "have"} a weight, but the store's weight unit isn't set. Answer that question so weights can be converted.`],
    ["retail_unanswered", (n, one) => `${plural(n, "row")} ${one ? "has" : "have"} a Retail Price (MSRP). It isn't used as the compare-at price until you answer that question.`],
    ["stock_on_product", (n, one) => `${plural(n, "product")} with variants ${one ? "tracks" : "track"} stock for the product as a whole. Shopify counts stock per variant, so set each variant's quantity after the import.`],
    ["option_demoted", (n) => `${plural(n, "product")} had more than 3 options. An option with one value on every variant (${listed("option_demoted")}) was moved to its own column.`],
    ["pick_list", (n, one) => `${plural(n, "product")} ${one ? "has" : "have"} a pick list (${listed("pick_list")}). In Shopify each choice is a plain option value; the picked product's stock and price aren't linked.`],
    ["modifier", (n, one) => `${plural(n, "row")} ${one ? "has" : "have"} a personalization option (${listed("modifier")}). It can't be a Shopify option; in Shopify that needs line-item properties or an app.`],
    ["unknown_option_type", (n, one) => `${plural(n, "row")} ${one ? "has" : "have"} an option type the reader doesn't know (${listed("unknown_option_type")}); it was read as a plain option.`],
    ["product_sku_unused", (n, one) => `${plural(n, "product")} with variants also ${one ? "has" : "have"} a SKU of ${one ? "its" : "their"} own. Shopify keeps SKUs on variants only, so the product's SKU is left out.`],
    ["product_barcode_unused", (n, one) => `${plural(n, "product")} with variants also ${one ? "has" : "have"} a barcode of ${one ? "its" : "their"} own. Shopify keeps barcodes on variants only, so the product's is left out.`],
    ["product_id_missing", (n, one) => `${plural(n, "product")} ${one ? "has" : "have"} no ID (a file made for import, not an export), so ${one ? "it's" : "they're"} keyed by SKU.`],
  ];
  const notes: ReaderNote[] = [];
  for (const [kind, text] of words) {
    const n = new Set(lines.get(kind) ?? []).size;
    if (n > 0) notes.push(note(kind, text(n, n === 1), lines.get(kind) ?? []));
  }
  const videos = new Set(lines.get("video") ?? []);
  const other = setAside.filter((s) => !videos.has(s.line));
  if (other.length) notes.push(note("set_aside", `${plural(other.length, "row")} set aside: ${unique(other.map((s) => s.reason)).join("; ")}.`, other.map((s) => s.line)));
  return notes;
}
