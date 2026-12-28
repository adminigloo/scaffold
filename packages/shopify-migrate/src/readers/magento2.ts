import { isoDate, parseDateWithFormat, type ParsedTable } from "@adminigloo/intake/pure";
import { slugify, splitList, type ReaderFlag } from "../model.js";
import { removeElements, replaceStopped, replaceTags } from "./markup.js";
import { CatalogBuilder, categoryMapTable, note, passThroughName, hasMojibake, ReaderLog, repairMojibake, scoreHeadings } from "./shared.js";
import type { ReaderNote, ReaderResult, ReaderSetting, SetAsideRow, SourceReader } from "./types.js";
import { plural, verb } from "../words.js";

/**
 * Magento 2 (Adobe Commerce) product export CSV: spec section 3.1.
 *
 * Read 2026-11-24, and the only sources for the rules below:
 *   - the attribute reference (columns, codes, packed formats):
 *     https://experienceleague.adobe.com/en/docs/commerce-admin/systems/data-transfer/data-attributes-product
 *   - export settings ("Fields Enclosure"; "the format of the date is
 *     determined by the locale"):
 *     https://experienceleague.adobe.com/en/docs/commerce-admin/systems/data-transfer/data-export
 *   - import settings (the multiple value separator, default ","):
 *     https://experienceleague.adobe.com/en/docs/commerce-admin/systems/data-transfer/import/data-import
 *   - the exporter itself (heading order, store-view rows, categories,
 *     images, additional_attributes, dates, which codes stay raw):
 *     https://github.com/magento/magento2/blob/2.4-develop/app/code/Magento/CatalogImportExport/Model/Export/Product.php
 *   - how configurable_variations and its labels are written:
 *     https://github.com/magento/magento2/blob/2.4-develop/app/code/Magento/ConfigurableImportExport/Model/Export/RowCustomizer.php
 *   - how bundle_values is written:
 *     https://github.com/magento/magento2/blob/2.4-develop/app/code/Magento/BundleImportExport/Model/Export/RowCustomizer.php
 *   - Magento's own sample file:
 *     https://github.com/magento/magento2/blob/2.4-develop/app/code/Magento/ImportExport/Files/Sample/catalog_product.csv
 *
 * Gate G2 is still open: the fixtures follow those sources, not an export
 * from a local install. Unverified until then: six-decimal prices and
 * weights and four-decimal quantities (the database's decimal columns, read
 * as text), the date format, the heading order after `custom_options`, and
 * whether `country_of_manufacture` is written as a code or a name.
 *
 * THE FORMAT, as the exporter writes it:
 *   - One row per product with a blank `store_view_code` (the defaults),
 *     then one row per store view that overrides something, carrying only
 *     what differs (usually translations).
 *   - A configurable's `configurable_variations` lists its children,
 *     `sku=<sku>,<code>=<option label>,…` joined by `|`, with nothing
 *     escaped; `configurable_variation_labels` is `<code>=<label>,…`. The
 *     children are ordinary simple rows, anywhere in the file.
 *   - `additional_attributes` is `<code>=<value>,…`, a multi-select's values
 *     joined by `|`; with Fields Enclosure ticked each value is in double
 *     quotes. Nothing else is escaped.
 *   - `categories` is full paths from the root category ("Default
 *     Category/Camp/Tents"), joined by `,`; a `/` inside a name is `\/`.
 *   - Images are paths under the store's media/catalog/product folder.
 *   - `product_online` (status) and the stock columns stay raw codes;
 *     visibility and tax class are written as their labels.
 *   - Dates are written in the admin's locale (US English: 11/18/26).
 *
 * WHAT THE READER DOES, in the spec's order (each rule has a fixture test):
 *   - product_key = `magento2:<parent sku>` (a single's own SKU);
 *     variant_key = the child SKU, or "default".
 *   - Store-view rows are set aside; so are bundle, grouped, downloadable and
 *     any type Magento doesn't write. A configurable whose variation list is
 *     empty or unreadable is set aside, and its children with it.
 *   - The variation list is the source of option values; option names come
 *     from the labels, else the attribute code. Past three, options go to
 *     `extra_axes` (check C7). A child listed but missing from the file
 *     still becomes a row on the parent's line, with no price.
 *   - A simple or virtual product no configurable lists is a single. Hidden
 *     ("Not Visible Individually") it is unlisted, and flagged
 *     `orphan_hidden_single` unless a set-aside bundle or grouped product
 *     lists it.
 *   - Codes: product_online 1 active, 2 draft; allow_backorders 0 deny, 1 or
 *     2 continue; manage_stock to track_inventory; a `use_config_*` of 1
 *     means the store's setting decides (asked once); tax class "None" is
 *     not taxable. Anything else passes through verbatim.
 *   - Text: broken characters repaired only when re-decoding is clean;
 *     scripts, Page Builder attributes, inline styles and widget directives
 *     come out of descriptions (flag `content_removed`); `{{media url}}`
 *     becomes a link on the media address. Wording is never changed.
 *   - Prices, weights and quantities pass through as text ("34.000000");
 *     intake 0.2 reads the zeros, and real extra digits fail there.
 *
 * Not used by the reader: `as_of` (the writers' sale rule takes it).
 * Known limits, left visible rather than guessed: a comma inside a category
 * name splits the path (the map shows it); a " / " inside a category name
 * reads as two levels; a `|` inside an image label shifts the alt text.
 */

export const MAGENTO2_SIGNATURE = ["sku", "store_view_code", "attribute_set_code", "product_type", "configurable_variations", "additional_attributes"] as const;

export const MAGENTO2_SETTINGS: readonly ReaderSetting[] = [
  { key: "weight_unit", question: "Which weight unit does the store use?", choices: ["lbs", "kgs"] },
  { key: "media_base_url", question: "What is the store's media address (where product images live)?", choices: null },
  { key: "websites", question: "Which websites should come across, when the export lists more than one?", choices: null },
  { key: "multi_value_separator", question: "Which character separates multiple values in a cell?", choices: null, default: "," },
  { key: "as_of", question: "Which date should sale windows be judged on?", choices: null },
  { key: "msrp_as_compare_at", question: "Use the MSRP column as the compare-at price?", choices: ["yes", "no"], default: "no" },
  // Magento writes dates in the admin's language, so the file alone can't say whether 11/12/26 is November or December.
  { key: "date_format", question: "How does the store's admin write dates? (US English writes 11/18/26.)", choices: ["M/d/yy", "d/M/yy"], default: "M/d/yy" },
  // What a "use config" of 1 means: Magento's own defaults are Manage Stock yes and no backorders.
  { key: "manage_stock", question: "Does the store track stock by default (Magento's Manage Stock setting)?", choices: ["yes", "no"], default: "yes" },
  { key: "backorders", question: "Does the store take backorders by default (Magento's Backorders setting)?", choices: ["no", "yes"], default: "no" },
];

/** Source columns the reader places, and the canonical keys each one feeds. */
const PLACED: Readonly<Record<string, readonly string[]>> = {
  sku: ["product_key", "variant_key", "sku"],
  product_type: ["product_key", "variant_key", "requires_shipping"],
  categories: ["category_paths", "product_type"],
  name: ["title"],
  description: ["description_html"],
  weight: ["weight", "weight_unit"],
  product_online: ["status"],
  visibility: ["status"],
  tax_class_name: ["taxable"],
  price: ["price"],
  special_price: ["sale_price"],
  special_price_from_date: ["sale_starts"],
  special_price_to_date: ["sale_ends"],
  url_key: ["handle"],
  meta_title: ["seo_title"],
  meta_description: ["seo_description"],
  base_image: ["images", "variant_image"],
  base_image_label: ["image_alts"],
  additional_images: ["images"],
  additional_image_labels: ["image_alts"],
  country_of_manufacture: ["country_of_origin"],
  qty: ["inventory_qty"],
  manage_stock: ["track_inventory"],
  use_config_manage_stock: ["track_inventory"],
  allow_backorders: ["continue_selling"],
  use_config_backorders: ["continue_selling"],
  configurable_variations: ["variant_key", "sku", "option1_value", "option2_value", "option3_value", "extra_axes"],
  configurable_variation_labels: ["option1_name", "option2_name", "option3_name"],
};

const LAYOUT = "Magento page layout; the Shopify theme decides how a product page looks";
const STOCK_RULE = "Magento stock rule; Shopify has no equivalent";
const IMAGE_ROLE = "Shopify makes its own image sizes from the product images";
const BUNDLE = "Bundle setting; bundles are set aside (they need an app or a rebuild in Shopify)";

/** Source columns Shopify has no place for, each with the line shown under "Not needed in Shopify". */
const NOT_NEEDED: Readonly<Record<string, string>> = {
  store_view_code: "Used to set store-view rows aside; Shopify keeps translations separately",
  attribute_set_code: "Magento's attribute set; Shopify has no equivalent",
  product_websites: "Used to choose which websites come across",
  meta_keywords: "Search engines ignore meta keywords; Shopify has no field for them",
  small_image: IMAGE_ROLE,
  small_image_label: IMAGE_ROLE,
  thumbnail_image: IMAGE_ROLE,
  thumbnail_image_label: IMAGE_ROLE,
  swatch_image: IMAGE_ROLE,
  swatch_image_label: IMAGE_ROLE,
  created_at: "Shopify sets its own dates when a product is created",
  updated_at: "Shopify sets its own dates when a product is created",
  new_from_date: "Magento's \"new product\" window; Shopify has no equivalent",
  new_to_date: "Magento's \"new product\" window; Shopify has no equivalent",
  display_product_options_in: LAYOUT,
  custom_design: LAYOUT,
  custom_design_from: LAYOUT,
  custom_design_to: LAYOUT,
  custom_layout_update: LAYOUT,
  page_layout: LAYOUT,
  product_options_container: LAYOUT,
  map_price: "Minimum advertised price display is a Magento feature; Shopify has no equivalent",
  map_enabled: "Minimum advertised price display is a Magento feature; Shopify has no equivalent",
  msrp_display_actual_price_type: "Minimum advertised price display is a Magento feature; Shopify has no equivalent",
  gift_message_available: "Gift messages are a checkout setting in Shopify, not a product field",
  out_of_stock_qty: STOCK_RULE,
  use_config_min_qty: STOCK_RULE,
  is_qty_decimal: STOCK_RULE,
  min_cart_qty: STOCK_RULE,
  use_config_min_sale_qty: STOCK_RULE,
  max_cart_qty: STOCK_RULE,
  use_config_max_sale_qty: STOCK_RULE,
  notify_on_stock_below: STOCK_RULE,
  use_config_notify_stock_qty: STOCK_RULE,
  use_config_qty_increments: STOCK_RULE,
  qty_increments: STOCK_RULE,
  use_config_enable_qty_inc: STOCK_RULE,
  enable_qty_increments: STOCK_RULE,
  is_decimal_divided: STOCK_RULE,
  deferred_stock_update: STOCK_RULE,
  use_config_deferred_stock_update: STOCK_RULE,
  website_id: "Magento's stock scope; Shopify keeps stock per location",
  is_in_stock: "Shopify works out stock status from the quantity",
  related_skus: "Related and upsell products are a theme or app feature in Shopify",
  related_position: "Related and upsell products are a theme or app feature in Shopify",
  crosssell_skus: "Related and upsell products are a theme or app feature in Shopify",
  crosssell_position: "Related and upsell products are a theme or app feature in Shopify",
  upsell_skus: "Related and upsell products are a theme or app feature in Shopify",
  upsell_position: "Related and upsell products are a theme or app feature in Shopify",
  hide_from_product_page: "Shopify has no hidden-image setting; every image comes across",
  custom_options: "Customizable options need an app in Shopify",
  bundle_price_type: BUNDLE,
  bundle_sku_type: BUNDLE,
  bundle_price_view: BUNDLE,
  bundle_weight_type: BUNDLE,
  bundle_values: BUNDLE,
  bundle_shipment_type: BUNDLE,
  associated_skus: "Grouped product setting; grouped products are set aside",
  downloadable_links: "Downloadable product setting; downloadable products are set aside",
  downloadable_samples: "Downloadable product setting; downloadable products are set aside",
  save_rewrites_history: "Magento URL rewrite setting; redirects come later",
};

/** Placed or not needed depending on a setting or on what the cells held. */
const DYNAMIC = new Set(["msrp_price", "additional_attributes"]);

/** Product types with no Shopify core equivalent. */
const NEEDS_AN_APP = new Set(["bundle", "grouped", "downloadable"]);

/** Magento's own bookkeeping inside additional_attributes; never a store attribute. */
const INTERNAL_ATTRIBUTES = new Set(["has_options", "required_options", "quantity_and_stock_status"]);

/** An attribute code at the start of a packed piece: letters, digits and underscores, then `=`. */
const CODE = /^([A-Za-z][A-Za-z0-9_]*)=/;

interface Settings {
  readonly weightUnit: string;
  /** Where product images live (…/media/catalog/product), no trailing slash, or null. */
  readonly productMedia: string | null;
  /** The media folder itself (…/media), for `{{media url}}`, or null. */
  readonly mediaRoot: string | null;
  readonly websites: readonly string[];
  readonly separator: string;
  readonly dayFirst: boolean;
  readonly manageStock: string;
  readonly backorders: string;
  readonly msrp: boolean;
}

function settingOf(raw: Readonly<Record<string, string>>, key: string): string {
  const given = (raw[key] ?? "").trim();
  return given !== "" ? given : (MAGENTO2_SETTINGS.find((s) => s.key === key)?.default ?? "");
}

const yesNo = (answer: string): string => (answer.toLowerCase() === "yes" ? "true" : answer.toLowerCase() === "no" ? "false" : answer);

function readSettings(raw: Readonly<Record<string, string>>): Settings {
  const unit = settingOf(raw, "weight_unit");
  const media = settingOf(raw, "media_base_url").replace(/\/+$/, "");
  const productFolder = /\/catalog\/product$/i.test(media);
  return {
    weightUnit: unit === "lbs" ? "lb" : unit === "kgs" ? "kg" : unit,
    productMedia: media === "" ? null : productFolder ? media : `${media}/catalog/product`,
    mediaRoot: media === "" ? null : productFolder ? media.replace(/\/catalog\/product$/i, "") : media,
    websites: splitList(settingOf(raw, "websites"), ","),
    separator: (raw["multi_value_separator"] ?? "") !== "" ? raw["multi_value_separator"]! : ",",
    dayFirst: settingOf(raw, "date_format") === "d/M/yy",
    manageStock: yesNo(settingOf(raw, "manage_stock")),
    backorders: yesNo(settingOf(raw, "backorders")),
    msrp: settingOf(raw, "msrp_as_compare_at").toLowerCase() === "yes",
  };
}

/** One row of the export, with its cells looked up by Magento's (lowercase) heading. */
interface SourceRow {
  readonly line: number;
  readonly cells: readonly string[];
  get(column: string): string;
}

/** A packed `code=value` cell read into pairs, or kept whole when it can't be split. */
interface Attributes {
  readonly pairs: ReadonlyMap<string, string>;
  /** The raw cell, when a value holds the separator or `=` and the split would be a guess. */
  readonly whole: string | null;
}

/** One piece of `configurable_variations`. */
interface Variation {
  readonly sku: string;
  readonly pairs: readonly (readonly [string, string])[];
}

/**
 * The variation list as the exporter writes it. Nothing in it is escaped,
 * so a piece that doesn't start a new entry (`sku=`) or a new pair
 * (`code=`) can only be the rest of the value before it; it is joined back
 * and the product is flagged for a person to check.
 */
function parseVariations(cell: string, separator: string): { variations: Variation[]; rejoined: boolean } | null {
  const entries: string[] = [];
  let rejoined = false;
  for (const part of cell.split("|")) {
    if (/^\s*sku=/.test(part) || entries.length === 0) {
      entries.push(part);
    } else {
      entries[entries.length - 1] += `|${part}`;
      rejoined = true;
    }
  }
  const variations: Variation[] = [];
  for (const entry of entries) {
    if (entry.trim() === "") continue;
    const pairs: [string, string][] = [];
    for (const piece of entry.trim().split(separator)) {
      const code = CODE.exec(piece);
      if (code && (pairs.length > 0 || code[1] === "sku")) {
        pairs.push([code[1]!, piece.slice(code[0].length)]);
      } else if (pairs.length > 0) {
        pairs[pairs.length - 1]![1] += `${separator}${piece}`;
        rejoined = true;
      } else {
        return null;
      }
    }
    const [first, ...options] = pairs;
    variations.push({ sku: first![1].trim(), pairs: options.map(([c, v]) => [c, v.trim()] as const) });
  }
  return { variations, rejoined };
}

/** `code=Label,…`, where a piece starting with one of the product's codes starts a new label. */
function parseLabels(cell: string, codes: ReadonlySet<string>, separator: string): Map<string, string> {
  const labels = new Map<string, string>();
  let last: string | null = null;
  for (const piece of cell.split(separator)) {
    const code = CODE.exec(piece);
    if (code && codes.has(code[1]!)) labels.set((last = code[1]!), piece.slice(code[0].length));
    else if (last !== null) labels.set(last, `${labels.get(last)}${separator}${piece}`);
  }
  return new Map([...labels].map(([c, l]) => [c, l.trim()] as const).filter(([, l]) => l !== ""));
}

/**
 * `additional_attributes`: `code=value` pairs, or `code="value"` with Fields
 * Enclosure (`""` is a quote; a multi-select is `"a"|"b"`). Unquoted, a
 * value holding the separator or `=` makes the split ambiguous, so the cell
 * is kept whole.
 */
function parseAttributes(cell: string, separator: string): Attributes {
  const pairs = new Map<string, string>();
  const whole = { pairs: new Map<string, string>(), whole: cell };
  let i = 0;
  while (i < cell.length) {
    const code = CODE.exec(cell.slice(i));
    if (!code) return whole;
    i += code[0].length;
    let value = "";
    if (cell[i] === '"') {
      for (;;) {
        i += 1;
        let piece = "";
        while (i < cell.length && !(cell[i] === '"' && cell[i + 1] !== '"')) {
          piece += cell[i];
          i += cell[i] === '"' ? 2 : 1;
        }
        if (i >= cell.length) return whole;
        value += piece;
        i += 1;
        if (cell[i] !== "|" || cell[i + 1] !== '"') break;
        value += "|";
        i += 1;
      }
      if (i < cell.length && !cell.startsWith(separator, i)) return whole;
    } else {
      const end = cell.indexOf(separator, i);
      value = cell.slice(i, end < 0 ? cell.length : end);
      if (value.includes("=")) return whole;
      i = end < 0 ? cell.length : end;
    }
    pairs.set(code[1]!, value);
    if (i < cell.length) i += separator.length;
  }
  return { pairs, whole: null };
}

/** A category path's segments: split on `/` but not on `\/` (a slash inside a name). */
function pathSegments(path: string): string[] {
  return path
    .split(/(?<!\\)\//)
    .map((s) => s.replace(/\\\//g, "/").trim())
    .filter(Boolean);
}

/** Magento's locale-written date (or an ISO one) as YYYY-MM-DD; anything else verbatim, so the engine raises it. */
function isoOf(text: string, dayFirst: boolean): string {
  const t = text.trim();
  if (t === "") return "";
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T][\d:.]+)?$/.exec(t);
  if (iso) return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3])) ?? t;
  const formats = dayFirst ? ["D/M/YY", "D/M/YYYY", "D.M.YY", "D.M.YYYY"] : ["M/D/YY", "M/D/YYYY"];
  for (const format of formats) {
    const read = parseDateWithFormat(t, format);
    if (read) return read;
  }
  return t;
}

interface MarkupCount {
  readonly what: string;
  count: number;
}

/**
 * A description's markup, cleaned: shortcode directives first (`{{widget}}`
 * and `{{block}}` removed, `{{media url}}` made a link), then scripts,
 * styles, iframes, Page Builder `data-*` attributes, inline styles and
 * event handlers. Text between tags is never touched.
 */
export function cleanMarkup(html: string, mediaRoot: string | null, counts: Map<string, MarkupCount>): { shortcodes: string; markup: string; removed: boolean } {
  let removed = false;
  const count = (what: string, n: number) => {
    if (n === 0) return;
    removed = true;
    const c = counts.get(what) ?? { what, count: 0 };
    c.count += n;
    counts.set(what, c);
  };
  const strip = (text: string, pattern: RegExp, what: string) => {
    let n = 0;
    const out = text.replace(pattern, () => ((n += 1), ""));
    count(what, n);
    return out;
  };
  const elements = (text: string, name: string, what: string, loneOpen = false) => {
    let n = 0;
    const out = removeElements(text, [name], { loneOpen, onRemove: () => (n += 1) });
    count(what, n);
    return out;
  };
  // Every pass is linear (./markup.ts and the `(?<!\s)` guards): the plain regex forms reread the
  // rest of the cell at every unclosed tag or directive, or every space of a long run, and a
  // description built of them held a CPU for minutes.
  let n = 0;
  let text = replaceStopped(html, /\{\{(?:widget|block)\b/gi, /\{\{(?:widget|block)\b[^}]*\}\}/iy, "}", () => ((n += 1), ""));
  count("widget directive", n);
  if (mediaRoot) {
    text = replaceStopped(text, /\{\{media\s+url=/gi, /\{\{media\s+url=(?:&quot;|"|')?([^"'}&]+?)(?:&quot;|"|')?\s*\}\}/iy, "\"'}&", (_m, path) => `${mediaRoot}/${path.replace(/^\/+/, "")}`);
  }
  const shortcodes = text;
  text = elements(text, "script", "script");
  text = elements(text, "style", "style block");
  text = elements(text, "iframe", "iframe", true);
  text = replaceTags(text, /<([a-z][a-z0-9]*)\b/gi, (_m, [tag], attrs) => {
    let kept = attrs;
    kept = strip(kept, /(?<!\s)\s+data-[\w-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?/gi, "Page Builder attribute");
    kept = strip(kept, /(?<!\s)\s+style\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+)/gi, "inline style");
    kept = strip(kept, /(?<!\s)\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+)/gi, "event handler");
    return `<${tag}${kept}>`;
  });
  return { shortcodes, markup: text, removed };
}

/** The canonical rows of one product, built before they are added in file order. */
interface Draft {
  readonly values: Record<string, string>;
  readonly passThrough: Record<string, string>;
  readonly line: number;
  readonly provenance: readonly number[];
}

export const magento2Reader: SourceReader = {
  platform: "magento2",
  label: "Magento 2 (Adobe Commerce)",
  settings: MAGENTO2_SETTINGS,
  detect: (headers) => scoreHeadings(headers, MAGENTO2_SIGNATURE),
  read(table: ParsedTable, rawSettings: Readonly<Record<string, string>>): ReaderResult {
    const s = readSettings(rawSettings);
    const log = new ReaderLog();
    const notes: ReaderNote[] = [];
    const setAside: SetAsideRow[] = [];
    const aside = (line: number, kind: string, reason: string) => setAside.push({ line, kind, reason });

    // Headings: Magento writes them lowercase; matched ignoring case and spaces.
    const at = new Map<string, number>();
    table.headers.forEach((h, i) => {
      if (!at.has(h.trim().toLowerCase())) at.set(h.trim().toLowerCase(), i);
    });
    const passColumns = table.headers.map((h, i) => [h, i] as const).filter(([h]) => {
      const key = h.trim().toLowerCase();
      return !Object.hasOwn(PLACED, key) && !Object.hasOwn(NOT_NEEDED, key) && !DYNAMIC.has(key);
    });
    const rows: SourceRow[] = table.rows.map((cells, i) => ({
      line: table.lines[i]!,
      cells,
      get: (column) => {
        const index = at.get(column);
        return index === undefined ? "" : (cells[index] ?? "");
      },
    }));
    const sep = s.separator;

    // 1. Store-view rows hold one store view's overrides: set aside.
    const views = new Map<string, number[]>();
    const defaults: SourceRow[] = [];
    for (const r of rows) {
      const view = r.get("store_view_code").trim();
      if (view === "") {
        defaults.push(r);
        continue;
      }
      aside(r.line, "store_view", `store view "${view}": Shopify keeps translations separately`);
      views.set(view, [...(views.get(view) ?? []), r.line]);
    }
    for (const [view, lines] of views) notes.push(note("store_view", `${plural(lines.length, "row")} of store view "${view}" set aside: Shopify keeps translations separately`, lines));

    // 2. Sort the default rows by type; anything Shopify can't hold as a product is set aside.
    const typeOf = (r: SourceRow) => r.get("product_type").trim().toLowerCase();
    const configurables: SourceRow[] = [];
    const simples = new Map<string, SourceRow>();
    const partsOfAsideProducts = new Set<string>();
    const asideTypes = new Map<string, number[]>();
    for (const r of defaults) {
      const type = typeOf(r);
      const sku = r.get("sku").trim();
      if (type === "configurable") configurables.push(r);
      else if (type === "simple" || type === "virtual") {
        if (!simples.has(sku)) simples.set(sku, r);
      } else if (NEEDS_AN_APP.has(type)) {
        aside(r.line, "needs_an_app", `${type} product: needs an app or a rebuild in Shopify`);
        asideTypes.set(type, [...(asideTypes.get(type) ?? []), r.line]);
        for (const m of r.get("bundle_values").matchAll(/(?:^|[,|])sku=([^,|]+)/g)) partsOfAsideProducts.add(m[1]!.trim());
        for (const item of splitList(r.get("associated_skus"), sep)) partsOfAsideProducts.add(item.replace(/=[\d.]*$/, "").trim());
      } else {
        aside(r.line, "unknown_type", `product type "${r.get("product_type").trim()}" isn't one Magento's export writes`);
        asideTypes.set(type || "(blank)", [...(asideTypes.get(type || "(blank)") ?? []), r.line]);
      }
    }
    for (const [type, lines] of asideTypes) {
      const why = NEEDS_AN_APP.has(type) ? "needs an app or a rebuild in Shopify" : "isn't a type the reader knows";
      notes.push(note("set_aside_type", `${plural(lines.length, `${type} product`)} set aside: ${why}`, lines));
    }

    // 3. Websites: with a choice made, products on none of them are set aside.
    const websitesOf = (r: SourceRow) => splitList(r.get("product_websites"), sep);
    const offSite = (r: SourceRow) => s.websites.length > 0 && !websitesOf(r).some((w) => s.websites.includes(w));
    const seenSites = new Map<string, number[]>();
    const noteSites = (r: SourceRow) => websitesOf(r).forEach((w) => seenSites.set(w, [...(seenSites.get(w) ?? []), r.line]));

    // 4. Parents: read each variation list. Children are claimed by SKU.
    const parents: { row: SourceRow; variations: Variation[]; rejoined: boolean }[] = [];
    const claimedBy = new Map<string, string[]>();
    const asideChildrenOf = new Map<string, string>();
    const unreadable: number[] = [];
    for (const r of configurables) {
      const parsed = parseVariations(r.get("configurable_variations"), sep);
      const sku = r.get("sku").trim();
      const listed = parsed?.variations.map((v) => v.sku) ?? [];
      let reason: string | null = null;
      let kind = "";
      if (offSite(r)) [kind, reason] = ["off_website", `not on the chosen websites (${s.websites.join(", ")})`];
      else if (parsed === null) [kind, reason] = ["variations_unreadable", "its configurable_variations can't be read"];
      else if (parsed.variations.length === 0) [kind, reason] = ["no_variants", "a configurable product with no variants listed"];
      if (reason !== null) {
        aside(r.line, kind, reason);
        if (parsed === null || parsed.variations.length === 0) unreadable.push(r.line);
        for (const child of listed) asideChildrenOf.set(child, `a variant of ${sku}, which was set aside (${reason})`);
        continue;
      }
      noteSites(r);
      parents.push({ row: r, variations: parsed!.variations, rejoined: parsed!.rejoined });
      for (const child of listed) claimedBy.set(child, [...(claimedBy.get(child) ?? []), sku]);
    }
    if (unreadable.length) notes.push(note("variations_unreadable", `${plural(unreadable.length, "configurable product")} set aside: the variant list is empty or can't be read`, unreadable));

    // Product-level values from a parent or single row, shared by every variant.
    const paths = new Map<string, number[]>();
    const productPaths = new Map<number, string[][]>();
    const markupCounts = new Map<string, MarkupCount>();
    const repaired: number[] = [];
    const joinedImages: number[] = [];
    const relativeImages: number[] = [];
    const unmatchedLabels: number[] = [];

    const logged = new Set<string>();
    const text = (r: SourceRow, column: string, value: string, flags: Set<ReaderFlag>): string => {
      if (!hasMojibake(value)) return value;
      const fixed = repairMojibake(value);
      if (fixed === null) {
        flags.add("mojibake");
        return value;
      }
      // An option value repeats on every variant; its cell is repaired (and logged) once.
      const once = `${r.line}\u001f${column}\u001f${value}`;
      if (!logged.has(once)) {
        logged.add(once);
        log.cleanup({ line: r.line, column, kind: "mojibake", from: value, to: fixed });
        repaired.push(r.line);
      }
      return fixed;
    };
    const imageUrl = (r: SourceRow, path: string): string => {
      const p = path.trim();
      if (p === "" || p === "no_selection") return "";
      if (/^https?:\/\//i.test(p)) return p;
      if (s.productMedia === null) {
        relativeImages.push(r.line);
        return p;
      }
      joinedImages.push(r.line);
      return `${s.productMedia}/${p.replace(/^\/+/, "")}`;
    };

    const productValues = (r: SourceRow, flags: Set<ReaderFlag>): Record<string, string> => {
      const title = text(r, "name", r.get("name"), flags);
      let handle = r.get("url_key").trim();
      if (handle === "") {
        handle = slugify(title);
        log.cleanup({ line: r.line, column: "url_key", kind: "handle", from: "", to: handle });
      }
      // Description: broken characters, then directives, then markup, each logged on its own.
      const original = r.get("description");
      const readable = text(r, "description", original, flags);
      const cleaned = cleanMarkup(readable, s.mediaRoot, markupCounts);
      log.cleanup({ line: r.line, column: "description", kind: "shortcode", from: readable, to: cleaned.shortcodes });
      log.cleanup({ line: r.line, column: "description", kind: "markup", from: cleaned.shortcodes, to: cleaned.markup });
      if (cleaned.removed) flags.add("content_removed");
      // Images: base first, then the gallery, deduped; labels pair with the gallery by position.
      const gallery = splitList(r.get("additional_images"), sep);
      const labelCell = r.get("additional_image_labels");
      const labels = labelCell.trim() === "" ? gallery.map(() => "") : labelCell.split(sep).map((l) => l.trim());
      if (labels.length !== gallery.length) unmatchedLabels.push(r.line);
      const images = new Map<string, string>();
      const addImage = (path: string, alt: string) => {
        const url = imageUrl(r, path);
        if (url === "") return;
        if (!images.has(url) || (images.get(url) === "" && alt !== "")) images.set(url, alt);
      };
      addImage(r.get("base_image"), r.get("base_image_label").trim());
      gallery.forEach((path, i) => addImage(path, labels.length === gallery.length ? (labels[i] ?? "") : ""));
      const alts = [...images.values()];
      return {
        handle,
        title,
        description_html: cleaned.markup,
        vendor: "",
        tags: "",
        status: statusOf(r),
        seo_title: text(r, "meta_title", r.get("meta_title"), flags),
        seo_description: text(r, "meta_description", r.get("meta_description"), flags),
        images: [...images.keys()].join("|"),
        image_alts: alts.some((a) => a !== "") ? alts.join("|") : "",
        source_url: "",
      };
    };

    // Variant-level values from a child or single row.
    const variantValues = (r: SourceRow, attrs: Attributes): Record<string, string> => ({
      price: r.get("price"),
      compare_at_price: s.msrp ? r.get("msrp_price") : "",
      sale_price: r.get("special_price"),
      sale_starts: isoOf(r.get("special_price_from_date"), s.dayFirst),
      sale_ends: isoOf(r.get("special_price_to_date"), s.dayFirst),
      cost: attrs.pairs.get("cost") ?? "",
      taxable: taxableOf(r.get("tax_class_name")),
      requires_shipping: typeOf(r) === "virtual" ? "false" : "true",
      weight: r.get("weight"),
      weight_unit: s.weightUnit,
      track_inventory: r.get("use_config_manage_stock").trim() === "1" ? s.manageStock : code01(r.get("manage_stock"), { "0": "false", "1": "true" }),
      continue_selling: r.get("use_config_backorders").trim() === "1" ? s.backorders : code01(r.get("allow_backorders"), { "0": "false", "1": "true", "2": "true" }),
      inventory_qty: r.get("qty"),
      country_of_origin: r.get("country_of_manufacture"),
    });

    // Pass-through: store-specific columns (the child's value, else the parent's) and the unpacked attributes.
    const unpacked = new Set<string>();
    const unpackedLines: number[] = [];
    const internalSeen: number[] = [];
    const wholeAttributes: number[] = [];
    const attributesOf = new Map<number, Attributes>();
    const attrs = (r: SourceRow): Attributes => {
      let a = attributesOf.get(r.line);
      if (!a) {
        a = parseAttributes(r.get("additional_attributes"), sep);
        if (a.whole !== null) wholeAttributes.push(r.line);
        if ([...a.pairs.keys()].some((c) => INTERNAL_ATTRIBUTES.has(c))) internalSeen.push(r.line);
        attributesOf.set(r.line, a);
      }
      return a;
    };
    const passThroughOf = (own: SourceRow | null, parent: SourceRow | null, skip: ReadonlySet<string>, flags: Set<ReaderFlag>): Record<string, string> => {
      const out: Record<string, string> = {};
      for (const [heading, i] of passColumns) {
        const mine = own?.cells[i] ?? "";
        out[heading] = mine !== "" ? mine : (parent?.cells[i] ?? "");
      }
      for (const source of [parent, own]) {
        if (!source) continue;
        const a = attrs(source);
        if (a.whole !== null) {
          out["additional_attributes"] = a.whole;
          flags.add("unsplittable_attributes");
        }
        for (const [code, value] of a.pairs) {
          if (INTERNAL_ATTRIBUTES.has(code) || code === "cost" || skip.has(code)) continue;
          unpacked.add(code);
          unpackedLines.push(source.line);
          out[code] = value;
        }
      }
      return out;
    };

    // 5. Categories first, across the file: the root is stripped only when every path shares it.
    const productRows = [...parents.map((p) => p.row), ...defaults.filter((r) => (typeOf(r) === "simple" || typeOf(r) === "virtual") && !claimedBy.has(r.get("sku").trim()))];
    for (const r of productRows) productPaths.set(r.line, splitList(r.get("categories"), sep).map(pathSegments).filter((p) => p.length > 0));
    const roots = new Set([...productPaths.values()].flat().map((p) => p[0]!));
    const stripRoot = roots.size === 1;
    const categoriesOf = (r: SourceRow): { joined: string[]; leaf: string } => {
      const joined = [...new Set((productPaths.get(r.line) ?? []).map((p) => (stripRoot ? p.slice(1) : p)).filter((p) => p.length > 0).map((p) => p.join(" / ")))];
      for (const path of joined) paths.set(path, [...(paths.get(path) ?? []), r.line]);
      return { joined, leaf: joined[0]?.split(" / ").pop() ?? "" };
    };

    // 6. Build the products in file order: a parent with its variants, or a single.
    const drafts = new Map<number, Draft[]>();
    const usedChildren = new Set<string>();
    const missing: number[] = [];
    let missingCount = 0;
    const disabledVariants: number[] = [];
    const customOptions: number[] = [];
    const rejoinedLines: number[] = [];

    const finish = (r: SourceRow, flags: Set<ReaderFlag>): Record<string, string> => {
      const values = productValues(r, flags);
      const { joined, leaf } = categoriesOf(r);
      if (r.get("custom_options").trim() !== "") customOptions.push(r.line);
      return { ...values, category_paths: joined.join("|"), product_type: leaf };
    };

    for (const { row: parent, variations, rejoined } of parents) {
      const flags = new Set<ReaderFlag>();
      if (rejoined) {
        flags.add("unsplittable_attributes");
        rejoinedLines.push(parent.line);
      }
      const product = finish(parent, flags);
      const productKey = `magento2:${parent.get("sku").trim()}`;
      // Option order: the codes as the list first names them; names from the labels, else the code.
      const codes = [...new Set(variations.flatMap((v) => v.pairs.map(([c]) => c)))];
      const labels = parseLabels(parent.get("configurable_variation_labels"), new Set(codes), sep);
      const names = codes.map((c) => text(parent, "configurable_variation_labels", labels.get(c) ?? c, flags));
      const superCodes = new Set(codes);
      const out: Draft[] = [];
      for (const v of variations) {
        const optionValue = (code: string) => text(parent, "configurable_variations", v.pairs.find(([c]) => c === code)?.[1] ?? "", flags);
        const options: Record<string, string> = {};
        codes.slice(0, 3).forEach((code, i) => {
          options[`option${i + 1}_name`] = names[i]!;
          options[`option${i + 1}_value`] = optionValue(code);
        });
        options["extra_axes"] = codes
          .slice(3)
          .map((code, i) => `${names[i + 3]}=${optionValue(code)}`)
          .join("|");
        const rowFlags = new Set(flags);
        const child = simples.get(v.sku);
        if (child) {
          usedChildren.add(v.sku);
          if (child.get("product_online").trim() === "2") disabledVariants.push(child.line);
          // Unpacking the child's own cells can add a flag, so the pass-through comes first.
          const passThrough = passThroughOf(child, parent, superCodes, rowFlags);
          const variant = { ...variantValues(child, attrs(child)), variant_image: imageUrl(child, child.get("base_image")) };
          out.push({ values: CatalogBuilder.withFlags({ product_key: productKey, variant_key: v.sku, sku: v.sku, ...product, ...options, ...variant }, [...rowFlags]), passThrough, line: child.line, provenance: [child.line, parent.line] });
        } else {
          // Listed but not in the file: product fields from the parent; no price, so the engine holds the product.
          missingCount += 1;
          missing.push(parent.line);
          const passThrough = passThroughOf(null, parent, superCodes, rowFlags);
          out.push({ values: CatalogBuilder.withFlags({ product_key: productKey, variant_key: v.sku, sku: v.sku, ...product, ...options }, [...rowFlags]), passThrough, line: parent.line, provenance: [parent.line] });
        }
      }
      drafts.set(parent.line, out);
    }

    // Singles: a simple or virtual product no kept configurable lists.
    const orphans: number[] = [];
    const parts: number[] = [];
    for (const r of defaults) {
      const type = typeOf(r);
      if (type !== "simple" && type !== "virtual") continue;
      const sku = r.get("sku").trim();
      if (usedChildren.has(sku) && simples.get(sku) === r) continue;
      const parentGone = asideChildrenOf.get(sku);
      if (parentGone !== undefined && !claimedBy.has(sku)) {
        aside(r.line, "parent_set_aside", parentGone);
        continue;
      }
      if (offSite(r)) {
        aside(r.line, "off_website", `not on the chosen websites (${s.websites.join(", ")})`);
        continue;
      }
      noteSites(r);
      const flags = new Set<ReaderFlag>();
      const product = finish(r, flags);
      if (product["status"] === "unlisted") {
        if (partsOfAsideProducts.has(sku)) {
          parts.push(r.line);
        } else {
          flags.add("orphan_hidden_single");
          orphans.push(r.line);
        }
      }
      const variant = variantValues(r, attrs(r));
      const passThrough = passThroughOf(r, null, new Set(), flags);
      drafts.set(r.line, [
        {
          values: CatalogBuilder.withFlags({ product_key: `magento2:${sku}`, variant_key: "default", sku, ...product, ...variant }, [...flags]),
          passThrough,
          line: r.line,
          provenance: [r.line],
        },
      ]);
    }

    const builder = new CatalogBuilder();
    for (const r of defaults) for (const d of drafts.get(r.line) ?? []) builder.add(d);
    // A passed-through column keeps its heading even when no row carries it (every row set aside).
    const built = builder.table();
    const unseen = passColumns.map(([h]) => passThroughName(h)).filter((h) => !built.headers.includes(h));
    const catalog = unseen.length === 0 ? built : { ...built, headers: [...built.headers, ...unseen], rows: built.rows.map((row) => [...row, ...unseen.map(() => "")]) };

    // 7. Column fates, in the export's order.
    const fedByAttributes = [...attributesOf.values()].some((a) => a.pairs.has("cost")) ? ["cost"] : [];
    for (const heading of table.headers) {
      const key = heading.trim().toLowerCase();
      if (Object.hasOwn(PLACED, key)) log.placed(heading, PLACED[key]!);
      else if (Object.hasOwn(NOT_NEEDED, key)) log.notNeeded(heading, NOT_NEEDED[key]!);
      else if (key === "msrp_price" && s.msrp) log.placed(heading, ["compare_at_price"]);
      else if (key === "msrp_price") log.notNeeded(heading, "Not used as the compare-at price (the MSRP question says no)");
      // Unpacked into its own columns; kept whole (and passed through) when a cell couldn't be split.
      else if (key === "additional_attributes" && wholeAttributes.length === 0) log.unpacked(heading, fedByAttributes, [...unpacked].map(passThroughName));
      else log.passedThrough(heading);
    }

    // 8. Notes, for the screens.
    const add = (kind: string, lines: readonly number[], words: (n: number) => string) => {
      if (lines.length > 0) notes.push(note(kind, words(new Set(lines).size), lines));
    };
    if (missingCount > 0) {
      const listers = new Set(missing).size;
      notes.push(note("missing_variants", `${plural(missingCount, "variant")} listed by ${plural(listers, "product")} ${verb(missingCount, "isn't", "aren't")} in this file; ${verb(missingCount, "it comes", "they come")} across with no price, so ${verb(listers, "the product waits", "each product waits")}`, missing));
    }
    const shared = [...claimedBy].filter(([, by]) => by.length > 1);
    add("shared_variants", shared.map(([sku]) => simples.get(sku)?.line).filter((l): l is number => l !== undefined), (n) => `${plural(n, "variant")} ${verb(n, "is", "are")} listed by more than one product; each product gets its own copy with the same SKU`);
    add("orphan_hidden", orphans, (n) => `${plural(n, "hidden product")} ${verb(n, "belongs", "belong")} to no parent in this file; ${verb(n, "it comes", "they come")} across as unlisted`);
    add("set_aside_parts", parts, (n) => `${plural(n, "hidden product")} ${verb(n, "is part", "are parts")} of a bundle or grouped product that was set aside; ${verb(n, "it comes", "they come")} across as unlisted`);
    add("disabled_variants", disabledVariants, (n) => `${plural(n, "variant")} ${verb(n, "is", "are")} disabled in Magento; Shopify has no per-variant status, so ${verb(n, "it comes", "they come")} across as sellable`);
    add("custom_options", customOptions, (n) => `${plural(n, "product")} ${verb(n, "has", "have")} customizable options, which need an app in Shopify`);
    add("variations_rejoined", rejoinedLines, (n) => `${plural(n, "product")} ${verb(n, "has", "have")} a comma or | inside an option value; it was read as part of the value. Check ${verb(n, "its", "their")} options`);
    add("attributes_whole", wholeAttributes, (n) => `${plural(n, "row")} ${verb(n, "has", "have")} additional_attributes that can't be split (a value holds a comma or =); kept whole. Re-export with Fields Enclosure ticked`);
    add("internal_attributes", internalSeen, () => "Magento's own flags in additional_attributes (has_options, required_options, quantity_and_stock_status) aren't needed in Shopify");
    if (unpacked.size > 0) notes.push(note("attributes_unpacked", `additional_attributes unpacked into ${plural(unpacked.size, "column")}: ${[...unpacked].join(", ")}`, unpackedLines));
    add("images_joined", joinedImages, (n) => `Image paths on ${plural(n, "row")} joined to ${s.productMedia}`);
    add("images_relative", relativeImages, (n) => `Images on ${plural(n, "row")} are paths inside the old store; answer "What is the store's media address?" to turn them into links`);
    add("image_labels", unmatchedLabels, (n) => `${plural(n, "row")} ${verb(n, "has", "have")} a different number of image labels than images (a comma inside a label?); those labels weren't used as alt text`);
    add("mojibake_repaired", repaired, (n) => `Broken characters repaired on ${plural(n, "row")} (logged per cell)`);
    if (markupCounts.size > 0) {
      const what = [...markupCounts.values()].map((c) => `${c.count} ${c.what}${c.count === 1 ? "" : "s"}`).join(", ");
      notes.push(note("markup_removed", `Removed from descriptions: ${what}. The wording is unchanged`, log.cleanups.filter((c) => c.kind === "markup" || c.kind === "shortcode").map((c) => c.line)));
    }
    if (s.websites.length === 0 && seenSites.size > 1) {
      // The example lines are the products on the websites after the first.
      const [, ...others] = [...seenSites.values()];
      notes.push(note("websites", `This file covers ${seenSites.size} websites (${[...seenSites.keys()].join(", ")}); all of them come across. Answer the websites question to bring only some`, others.flat()));
    }
    const weighed = defaults.filter((r) => r.get("weight").trim() !== "").map((r) => r.line);
    if (s.weightUnit === "" && weighed.length > 0) notes.push(note("weight_unit", `Weights come across with no unit; answer "Which weight unit does the store use?"`, weighed));

    return {
      platform: "magento2",
      catalog,
      categoryMap: categoryMapTable(paths),
      notes,
      cleanups: log.cleanups,
      setAside: setAside.sort((a, b) => a.line - b.line),
      columns: log.columns(table.headers),
    };
  },
};

/** product_online and visibility: 2 is draft; hidden on its own is unlisted; 1 is active; other codes verbatim. */
function statusOf(r: SourceRow): string {
  const online = r.get("product_online").trim();
  if (online === "2") return "draft";
  const hidden = r.get("visibility").trim().toLowerCase() === "not visible individually";
  if (online === "1") return hidden ? "unlisted" : "active";
  return online === "" && hidden ? "unlisted" : online;
}

/** Tax class "None" is not taxable; any other class is. */
function taxableOf(taxClass: string): string {
  const t = taxClass.trim();
  return t === "" ? "" : t.toLowerCase() === "none" ? "false" : "true";
}

/** A stock code through its dictionary; anything else verbatim. */
function code01(raw: string, dictionary: Readonly<Record<string, string>>): string {
  const t = raw.trim();
  return dictionary[t] ?? t;
}
