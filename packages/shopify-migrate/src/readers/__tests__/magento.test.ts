import { readFileSync } from "node:fs";
import { allowListFor, parseCsv } from "@adminigloo/intake/pure";
import { describe, expect, it } from "vitest";
import { runReader, type ReaderRun } from "../../__tests__/reader-harness.js";
import { detectPlatform } from "../../detect.js";
import { CATALOG_KEYS } from "../../model.js";
import { productsFromRows } from "../../output/products.js";
import { catalogTarget } from "../../target.js";
import { magento2Reader } from "../magento2.js";

/**
 * The Magento 2 reader, on fixtures shaped like Magento 2.4's product
 * export (its heading order and value formats, from the exporter's source;
 * gate G2 still wants a real export). Every run goes through `runReader`, so
 * each one is also held to the shared contract and checked by the real
 * Shopify target. Invented store only: Sego Ridge, *.segoridge.example.
 */

const fixture = (name: string) => readFileSync(new URL(`./fixtures/magento/${name}`, import.meta.url), "utf8");
const BASIC = fixture("catalog_product_basic.csv");
const BREAKS = fixture("catalog_product_breaks.csv");

const MEDIA = "https://shop.segoridge.example/media/catalog/product";
const SETTINGS = { media_base_url: MEDIA, weight_unit: "lbs" } as const;

/** A small export in Magento's own heading order, for one rule at a time. */
const HEADER = BASIC.split("\n")[0]!.split(",");
const STOCKED = { product_websites: "base", product_online: "1", tax_class_name: "Taxable Goods", visibility: "Catalog, Search", weight: "1.000000", qty: "5.0000", manage_stock: "1", use_config_manage_stock: "1", allow_backorders: "0", use_config_backorders: "1" };
const simple = (over: Record<string, string>) => ({ ...STOCKED, product_type: "simple", ...over });
const child = (over: Record<string, string>) => simple({ visibility: "Not Visible Individually", ...over });
const configurable = (over: Record<string, string>) => ({ ...STOCKED, product_type: "configurable", weight: "", ...over });
function exportOf(...rows: Record<string, string>[]): string {
  const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [HEADER.join(","), ...rows.map((r) => HEADER.map((h) => cell(r[h] ?? "")).join(","))].join("\n");
}

const flagsAt = (run: ReaderRun, line: number) => (run.rowAt(line)?.["reader_flags"] ?? "").split(";").filter(Boolean);
const noteOf = (run: ReaderRun, kind: string) => run.result.notes.find((n) => n.kind === kind);
const checkedAt = (run: ReaderRun, line: number) => run.check.rows.find((r) => r.line === line)!;

describe("the Magento 2 reader: grouping", () => {
  it("knows Magento's own heading row", () => {
    const headers = parseCsv(BASIC).headers;
    expect(magento2Reader.detect(headers)).toEqual({ score: 1, missing: [] });
    expect(detectPlatform(headers)).toMatchObject({ kind: "sure", reader: { platform: "magento2" } });
  });

  it("a configurable and its children become one product, joined by SKU wherever the children sit", async () => {
    const run = await runReader(magento2Reader, BASIC, { settings: SETTINGS });
    // Children (lines 2 to 5) come before their parent (line 6), as Magento orders rows by entity id.
    expect(run.result.catalog.lines).toEqual([2, 3, 4, 5, 8, 9]);
    expect(run.result.catalog.provenance.slice(0, 4)).toEqual([[2, 6], [3, 6], [4, 6], [5, 6]]);
    expect(run.rowAt(3)).toMatchObject({
      product_key: "magento2:SR-FLC",
      variant_key: "SR-FLC-M-SAGE",
      sku: "SR-FLC-M-SAGE",
      // Product fields from the parent, never the child's own name or url key.
      handle: "basin-fleece-pullover",
      title: "Basin Fleece Pullover",
      status: "active",
      // The variation list is the source of option values; the labels name the options.
      option1_name: "Color",
      option1_value: "Sage",
      option2_name: "Size",
      option2_value: "M",
      option3_name: "",
      extra_axes: "",
      // Variant fields from the child.
      price: "64.000000",
      weight: "1.200000",
      weight_unit: "lb",
      inventory_qty: "9.0000",
      variant_image: `${MEDIA}/s/r/sr-flc-sage.jpg`,
    });
    expect(run.rowAt(5)).toMatchObject({ variant_key: "SR-FLC-M-RUST", price: "66.000000", option1_value: "Rust" });
    // Store attributes pass through under their codes; the option attributes and Magento's own flags don't.
    const headers = run.result.catalog.headers.slice(CATALOG_KEYS.length);
    expect(headers).toEqual(["short_description", "material", "temp_rating"]);
    expect(run.rowAt(2)).toMatchObject({ short_description: "<p>Midweight recycled fleece.</p>", material: "Recycled polyester", temp_rating: "30°F" });
    expect(noteOf(run, "internal_attributes")?.lines).toEqual([6]);
  });

  it("a simple or virtual product no configurable lists is a single, keyed by its own SKU", async () => {
    const run = await runReader(magento2Reader, BASIC, { settings: SETTINGS });
    expect(run.rowAt(8)).toMatchObject({ product_key: "magento2:SR-MUG-12", variant_key: "default", sku: "SR-MUG-12", requires_shipping: "true", status: "active" });
    // Virtual: nothing to ship. Tax class "None": not taxable.
    expect(run.rowAt(9)).toMatchObject({ product_key: "magento2:SR-TUNE", requires_shipping: "false", taxable: "false", track_inventory: "false" });
  });

  it("store-view rows and bundles are set aside with their reasons, never dropped", async () => {
    const run = await runReader(magento2Reader, BASIC, { settings: SETTINGS });
    expect(run.result.setAside).toEqual([
      { line: 7, kind: "store_view", reason: 'store view "es_mx": Shopify keeps translations separately' },
      { line: 10, kind: "needs_an_app", reason: "bundle product: needs an app or a rebuild in Shopify" },
      { line: 11, kind: "store_view", reason: 'store view "es_mx": Shopify keeps translations separately' },
    ]);
    expect(noteOf(run, "store_view")).toEqual({ kind: "store_view", count: 2, text: '2 rows of store view "es_mx" set aside: Shopify keeps translations separately', lines: [7, 11] });
    expect(noteOf(run, "set_aside_type")).toMatchObject({ count: 1, lines: [10] });
  });

  it("codes translate; prices, weights and quantities pass through as text and the engine reads the zeros", async () => {
    const run = await runReader(magento2Reader, BASIC, { settings: SETTINGS });
    expect(run.rowAt(8)).toMatchObject({
      price: "14.000000",
      sale_price: "11.200000",
      // The admin's US English dates, as ISO.
      sale_starts: "2026-11-01",
      sale_ends: "2026-11-30",
      // cost is Magento's own attribute, packed in additional_attributes.
      cost: "5.500000",
      // allow_backorders 1 with its own setting (use_config 0): continue selling.
      continue_selling: "true",
      track_inventory: "true",
    });
    // use_config_backorders 1: the store's setting decides, Magento's default unless the question says otherwise.
    expect(run.rowAt(2)).toMatchObject({ continue_selling: "false", track_inventory: "true" });
    expect(checkedAt(run, 2).values).toMatchObject({ price: 6400, inventory_qty: 12, weight: 1.1, weight_unit: "lb" });
    expect(checkedAt(run, 8).values).toMatchObject({ price: 1400, sale_price: 1120, cost: 550, sale_starts: "2026-11-01" });
  });

  it("images: base first, deduped, joined to the media address, labels as alt text by position", async () => {
    const run = await runReader(magento2Reader, BASIC, { settings: SETTINGS });
    expect(run.rowAt(2)).toMatchObject({
      images: `${MEDIA}/s/r/sr-flc-sage.jpg|${MEDIA}/s/r/sr-flc-rust.jpg`,
      image_alts: "Basin Fleece Pullover in Sage|Basin Fleece Pullover in Rust",
    });
    expect(run.rowAt(8)).toMatchObject({ images: `${MEDIA}/s/r/sr-mug-12.jpg|${MEDIA}/s/r/sr-mug-12-side.jpg`, image_alts: "|Mug from the side" });
    expect(noteOf(run, "images_joined")?.text).toBe(`Image paths on 6 rows joined to ${MEDIA}`);
  });

  it("without the media address, images stay paths: a note asks, and the image check warns", async () => {
    const run = await runReader(magento2Reader, BASIC, { settings: { weight_unit: "lbs" } });
    expect(run.rowAt(8)!["images"]).toBe("/s/r/sr-mug-12.jpg|/s/r/sr-mug-12-side.jpg");
    expect(noteOf(run, "images_relative")?.count).toBe(6);
    expect(run.issues("c21_images")[0]).toMatchObject({ severity: "warning" });
    // The address can also be the media folder itself.
    const folder = await runReader(magento2Reader, BASIC, { settings: { media_base_url: "https://shop.segoridge.example/media/" } });
    expect(folder.rowAt(8)!["images"]).toBe(`${MEDIA}/s/r/sr-mug-12.jpg|${MEDIA}/s/r/sr-mug-12-side.jpg`);
  });

  it("categories: the shared root comes off, each path goes to the map, the first leaf is the product type", async () => {
    const run = await runReader(magento2Reader, BASIC, { settings: SETTINGS });
    expect(run.rowAt(2)).toMatchObject({ category_paths: "Apparel / Fleece|Sale", product_type: "Fleece" });
    expect(run.result.categoryMap.rows).toEqual([
      ["Apparel / Fleece", "Fleece", "Fleece", "fleece", "cat:apparel-fleece"],
      ["Sale", "Sale", "Sale", "sale", "cat:sale"],
      ["Camp / Kitchen", "Kitchen", "Kitchen", "kitchen", "cat:camp-kitchen"],
      ["Services", "Services", "Services", "services", "cat:services"],
    ]);
    // Two roots (a second store's tree): nothing is stripped.
    const two = await runReader(magento2Reader, exportOf(simple({ sku: "A", name: "A", url_key: "a", price: "1.000000", categories: "Default Category/Camp" }), simple({ sku: "B", name: "B", url_key: "b", price: "1.000000", categories: "Outlet Root/Camp" })));
    expect(two.result.categoryMap.rows.map((r) => r[0])).toEqual(["Default Category / Camp", "Outlet Root / Camp"]);
  });

  it("every source column has one fate, and the not-needed ones say why", async () => {
    const run = await runReader(magento2Reader, BASIC, { settings: SETTINGS });
    const fate = (column: string) => run.result.columns.find((c) => c.column === column);
    expect(fate("meta_keywords")).toEqual({ column: "meta_keywords", fate: "not_needed", reason: "Search engines ignore meta keywords; Shopify has no field for them" });
    expect(fate("custom_options")).toEqual({ column: "custom_options", fate: "not_needed", reason: "Customizable options need an app in Shopify" });
    expect(fate("msrp_price")).toMatchObject({ fate: "not_needed" });
    expect(fate("short_description")).toEqual({ column: "short_description", fate: "passed_through", as: "short_description" });
    expect(fate("additional_attributes")).toEqual({ column: "additional_attributes", fate: "unpacked", keys: ["cost"], into: ["material", "temp_rating"] });
    expect(fate("configurable_variation_labels")).toEqual({ column: "configurable_variation_labels", fate: "placed", keys: ["option1_name", "option2_name", "option3_name"] });
    // Magento's own settings never become "keep it?" questions; only store columns do.
    expect(run.issues("unknown_column").map((i) => i.column).sort()).toEqual(["material", "short_description", "temp_rating"]);
  });

  it("the clean file is ready, and its ready rows become whole products for the writers", async () => {
    const run = await runReader(magento2Reader, BASIC, { settings: SETTINGS });
    expect(run.check.rows.filter((r) => r.blocked)).toEqual([]);
    expect(run.check.issues.every((i) => i.severity === "warning")).toBe(true);
    const products = productsFromRows(run.check.rows.map((r) => ({ line: r.line, values: r.values, extras: r.extras })));
    expect(products.map((p) => [p.productKey, p.variants.length, p.optionNames])).toEqual([
      ["magento2:SR-FLC", 4, ["Color", "Size"]],
      ["magento2:SR-MUG-12", 1, []],
      ["magento2:SR-TUNE", 1, []],
    ]);
    expect(products[0]!.lines).toEqual([2, 3, 4, 5]);
  });
});

describe("the Magento 2 reader: planted breaks, each caught where the spec says", () => {
  const run = () => runReader(magento2Reader, BREAKS, { settings: { ...SETTINGS, msrp_as_compare_at: "yes" } });

  it("MB1: a listed child missing from the file is a row on the parent's line with no price, and the product waits whole", async () => {
    const r = await run();
    expect(r.rowAt(3)).toMatchObject({ product_key: "magento2:SR-TNT", variant_key: "SR-TNT-OLIVE", sku: "SR-TNT-OLIVE", option1_value: "Olive", title: "Basin 2P Tent", price: "", inventory_qty: "", weight: "" });
    expect(r.result.catalog.provenance[r.result.catalog.lines.indexOf(3)]).toEqual([3]);
    expect(noteOf(r, "missing_variants")).toMatchObject({ count: 1, lines: [3], text: "1 variant listed by 1 product isn't in this file; it comes across with no price, so the product waits" });
    expect(r.issues("missing_required")).toMatchObject([{ field: "price", rowIndexes: [1] }]);
    // The variant that is in the file waits for it.
    expect(checkedAt(r, 2)).toMatchObject({ blocked: true, heldBy: [3] });
  });

  it("MB4: a price past the cents fails in the engine and is never sent to the AI; its sibling waits", async () => {
    const r = await run();
    const [issue] = r.issues("invalid_type").filter((i) => i.field === "price");
    expect(issue).toMatchObject({ rawValue: "34.488500", context: { reasonCode: "too_many_decimals" } });
    expect(allowListFor(catalogTarget({ commit: async () => undefined }), issue!, new Set(r.result.catalog.headers))).toBeNull();
    expect(checkedAt(r, 6)).toMatchObject({ blocked: true, heldBy: [5] });
  });

  it("MB3: a fourth option goes to extra_axes, and C7 holds the product", async () => {
    const r = await run();
    expect(r.rowAt(8)).toMatchObject({ option1_name: "Color", option2_name: "Size", option3_name: "Torso", option3_value: "Regular", extra_axes: "Volume=40 L" });
    expect(r.issues("c7_at_most_3_options")).toMatchObject([{ severity: "batch_blocking", rowIndexes: [4, 5] }]);
  });

  it("MA1: the store's own colour attribute is named by its label; an unlabelled option by its code", async () => {
    const r = await run();
    expect(r.rowAt(11)).toMatchObject({ option1_name: "Shirt Colour", option1_value: "Clay", option2_name: "size", option2_value: "M" });
    expect(r.issues("unknown_enum").map((i) => [i.field, i.rawValue])).toEqual([
      ["option1_name", "Shirt Colour"],
      ["option3_name", "Torso"],
    ]);
    // A disabled variant: Shopify has no per-variant status, so a person is told.
    expect(noteOf(r, "disabled_variants")?.lines).toEqual([12]);
  });

  it("MW1: a hidden simple no configurable lists comes in unlisted, with a warning", async () => {
    const r = await run();
    expect(r.rowAt(14)).toMatchObject({ product_key: "magento2:SR-STAKE-TI", status: "unlisted" });
    expect(flagsAt(r, 14)).toEqual(["orphan_hidden_single"]);
    expect(r.issues("c33_orphan_hidden_single")).toMatchObject([{ severity: "warning" }]);
    expect(checkedAt(r, 14).blocked).toBe(false);
    // A hidden part of a set-aside grouped product is unlisted too, but it isn't an orphan.
    expect(r.rowAt(20)).toMatchObject({ status: "unlisted" });
    expect(flagsAt(r, 20)).toEqual([]);
    expect(noteOf(r, "set_aside_parts")?.lines).toEqual([20]);
  });

  it("MB2: url keys are per website, so two products share one; C4 holds both, or the websites question settles it", async () => {
    const r = await run();
    expect(r.issues("c4_handle_unique")).toMatchObject([{ rowIndexes: [9, 10] }]);
    expect(noteOf(r, "websites")).toMatchObject({ lines: [16] });
    const baseOnly = await runReader(magento2Reader, BREAKS, { settings: { ...SETTINGS, websites: "base" } });
    expect(baseOnly.result.setAside).toContainEqual({ line: 16, kind: "off_website", reason: "not on the chosen websites (base)" });
    expect(baseOnly.issues("c4_handle_unique")).toEqual([]);
    expect(noteOf(baseOnly, "websites")).toBeUndefined();
  });

  it("MT2: broken characters from an old Latin-1 import are repaired only when the repair is clean, and logged", async () => {
    const r = await run();
    expect(r.rowAt(17)!["title"]).toBe("Piñon Camp Chair");
    expect(r.result.cleanups).toContainEqual({ line: 17, column: "name", kind: "mojibake", from: "PiÃ±on Camp Chair", to: "Piñon Camp Chair" });
    // Junk next to a real "é" can't be re-decoded cleanly: left as it is, and flagged.
    const mixed = await runReader(magento2Reader, exportOf(simple({ sku: "A", name: "Café PiÃ±on", url_key: "a", price: "1.000000" })));
    expect(mixed.rowAt(2)!["title"]).toBe("Café PiÃ±on");
    expect(flagsAt(mixed, 2)).toEqual(["mojibake"]);
    expect(mixed.issues("c25_mojibake")).toHaveLength(1);
  });

  it("MT3: Page Builder markup and widget directives come out, {{media}} becomes a link, and the wording stays", async () => {
    const r = await run();
    expect(r.rowAt(17)!["description_html"]).toBe('<div><div><div><p>Folds flat; holds 250 lb.</p><p><img src="https://shop.segoridge.example/media/wysiwyg/chair-sizes.png" alt="Sizes"></p></div></div></div>');
    expect(flagsAt(r, 17)).toEqual(["content_removed"]);
    expect(r.issues("c24_content_removed")).toMatchObject([{ severity: "warning", rowIndexes: [11] }]);
    expect(r.result.cleanups.filter((c) => c.line === 17).map((c) => c.kind)).toEqual(["mojibake", "shortcode", "markup"]);
    expect(noteOf(r, "markup_removed")?.text).toBe("Removed from descriptions: 1 widget directive, 1 style block, 9 Page Builder attributes, 1 inline style. The wording is unchanged");
    // Other rules seen on the same product: the MSRP setting, and customizable options.
    expect(r.rowAt(17)).toMatchObject({ compare_at_price: "79.000000", price: "59.000000" });
    expect(noteOf(r, "custom_options")?.lines).toEqual([17]);
  });

  it("additional_attributes: enclosed values split cleanly; a bare value holding a comma keeps the cell whole", async () => {
    const r = await run();
    expect(r.rowAt(18)).toMatchObject({ care: "Wipe clean, air dry", temp_rating: "15°F", features: "Taped seams|Guy-outs", additional_attributes: "" });
    expect(r.rowAt(19)).toMatchObject({ additional_attributes: "care=Wipe clean, air dry,lumens=300", care: "" });
    expect(flagsAt(r, 19)).toEqual(["unsplittable_attributes"]);
    expect(r.issues("c30_packed_cell")).toMatchObject([{ severity: "warning", rowIndexes: [13] }]);
    expect(r.result.columns.find((c) => c.column === "additional_attributes")).toEqual({ column: "additional_attributes", fate: "passed_through", as: "additional_attributes" });
    expect(noteOf(r, "attributes_whole")?.lines).toEqual([19]);
  });

  it("smaller rules: an escaped slash stays in the name, a blank url key becomes a logged handle, other types are set aside", async () => {
    const r = await run();
    expect(r.rowAt(18)).toMatchObject({ category_paths: "Camp / Tarps/Shelters", product_type: "Tarps/Shelters" });
    expect(r.rowAt(19)!["handle"]).toBe("ridge-lantern");
    expect(r.result.cleanups).toContainEqual({ line: 19, column: "url_key", kind: "handle", from: "", to: "ridge-lantern" });
    expect(r.result.setAside).toEqual([
      { line: 4, kind: "store_view", reason: 'store view "es_mx": Shopify keeps translations separately' },
      { line: 21, kind: "needs_an_app", reason: "grouped product: needs an app or a rebuild in Shopify" },
      { line: 22, kind: "needs_an_app", reason: "downloadable product: needs an app or a rebuild in Shopify" },
    ]);
    // use_config_backorders 1 follows the store's setting.
    expect(r.rowAt(12)!["continue_selling"]).toBe("false");
    const yes = await runReader(magento2Reader, BREAKS, { settings: { ...SETTINGS, backorders: "yes" } });
    expect(yes.rowAt(12)!["continue_selling"]).toBe("true");
    expect(yes.rowAt(11)!["continue_selling"]).toBe("true");
  });

  it("what waits and what's ready", async () => {
    const r = await run();
    const waiting = r.check.rows.filter((row) => row.blocked).map((row) => row.line);
    // MB1 (2, 3), MB4 (5, 6), MB3 (8, 9), MA1 (11, 12), MB2 (15, 16).
    expect(waiting).toEqual([2, 3, 5, 6, 8, 9, 11, 12, 15, 16]);
  });
});

describe("the Magento 2 reader: settings and edge rules", () => {
  const dated = exportOf(simple({ sku: "A", name: "A", url_key: "a", price: "10.000000", special_price: "8.000000", special_price_from_date: "11/1/26", special_price_to_date: "11/30/26" }));

  it("dates follow the admin's format; a date that can't exist in it passes through for the engine to raise", async () => {
    const us = await runReader(magento2Reader, dated);
    expect(us.rowAt(2)).toMatchObject({ sale_starts: "2026-11-01", sale_ends: "2026-11-30" });
    const dayFirst = await runReader(magento2Reader, dated, { settings: { date_format: "d/M/yy" } });
    expect(dayFirst.rowAt(2)).toMatchObject({ sale_starts: "2026-01-11", sale_ends: "11/30/26" });
    expect(dayFirst.issues("invalid_type").map((i) => i.field)).toEqual(["sale_ends"]);
    const iso = await runReader(magento2Reader, exportOf(simple({ sku: "A", name: "A", url_key: "a", price: "1.000000", special_price_from_date: "2026-11-01 00:00:00" })));
    expect(iso.rowAt(2)!["sale_starts"]).toBe("2026-11-01");
  });

  it("a use_config of 1 means the store's stock setting decides; with no weight unit, a note asks", async () => {
    const r = await runReader(magento2Reader, dated, { settings: { manage_stock: "no" } });
    expect(r.rowAt(2)).toMatchObject({ track_inventory: "false", weight_unit: "" });
    expect(noteOf(r, "weight_unit")?.lines).toEqual([2]);
    const own = await runReader(magento2Reader, exportOf(simple({ sku: "A", name: "A", url_key: "a", price: "1.000000", manage_stock: "0", use_config_manage_stock: "0", allow_backorders: "2", use_config_backorders: "0" })));
    expect(own.rowAt(2)).toMatchObject({ track_inventory: "false", continue_selling: "true" });
  });

  it("codes outside Magento's dictionary pass through verbatim, so the engine raises them", async () => {
    const r = await runReader(magento2Reader, exportOf(simple({ sku: "A", name: "A", url_key: "a", price: "1.000000", product_online: "Enabled", use_config_backorders: "0", allow_backorders: "maybe" })));
    expect(r.rowAt(2)).toMatchObject({ status: "Enabled", continue_selling: "maybe" });
    expect(r.issues("unknown_enum").map((i) => i.field)).toEqual(["status"]);
    expect(r.issues("invalid_type").map((i) => i.field)).toEqual(["continue_selling"]);
  });

  it("another multiple-value separator is honoured", async () => {
    const r = await runReader(magento2Reader, exportOf(simple({ sku: "A", name: "A", url_key: "a", price: "1.000000", categories: "Default Category/Camp;Default Category/Sale", additional_attributes: "material=Steel;finish=Matte" })), { settings: { multi_value_separator: ";" } });
    expect(r.rowAt(2)).toMatchObject({ category_paths: "Camp|Sale", material: "Steel", finish: "Matte" });
  });

  it("a comma inside an option value is read as part of it, and the product is flagged for a person", async () => {
    const r = await runReader(
      magento2Reader,
      exportOf(child({ sku: "C-1", name: "C-1", url_key: "c-1", price: "5.000000" }), configurable({ sku: "C", name: "Camp Cup", url_key: "camp-cup", configurable_variations: "sku=C-1,color=Red, Dark", configurable_variation_labels: "color=Color" })),
    );
    expect(r.rowAt(2)).toMatchObject({ option1_value: "Red, Dark" });
    expect(flagsAt(r, 2)).toEqual(["unsplittable_attributes"]);
    expect(noteOf(r, "variations_rejoined")?.lines).toEqual([3]);
  });

  it("a configurable with no variants is set aside, and so are its would-be children", async () => {
    const r = await runReader(
      magento2Reader,
      exportOf(configurable({ sku: "E", name: "Empty", url_key: "empty", configurable_variations: "" }), configurable({ sku: "F", name: "F", url_key: "f", product_websites: "outlet", configurable_variations: "sku=F-1,color=Red" }), child({ sku: "F-1", name: "F-1", url_key: "f-1", price: "1.000000" }), simple({ sku: "G", name: "Gift card", product_type: "giftcard", url_key: "g" })),
      { settings: { websites: "base" } },
    );
    expect(r.result.catalog.rows).toEqual([]);
    expect(r.result.setAside).toEqual([
      { line: 2, kind: "no_variants", reason: "a configurable product with no variants listed" },
      { line: 3, kind: "off_website", reason: "not on the chosen websites (base)" },
      { line: 4, kind: "parent_set_aside", reason: "a variant of F, which was set aside (not on the chosen websites (base))" },
      { line: 5, kind: "unknown_type", reason: 'product type "giftcard" isn\'t one Magento\'s export writes' },
    ]);
  });

  it("a child two configurables list becomes a row of each, on the same line; C14 sees the shared SKU", async () => {
    const r = await runReader(
      magento2Reader,
      exportOf(child({ sku: "S-1", name: "S-1", url_key: "s-1", price: "3.000000" }), configurable({ sku: "P", name: "P", url_key: "p", configurable_variations: "sku=S-1,size=S" }), configurable({ sku: "Q", name: "Q", url_key: "q", configurable_variations: "sku=S-1,size=S" })),
    );
    expect(r.result.catalog.lines).toEqual([2, 2]);
    expect(r.result.catalog.provenance).toEqual([[2, 3], [2, 4]]);
    expect(noteOf(r, "shared_variants")?.lines).toEqual([2]);
    expect(r.issues("c14_sku_unique")).toHaveLength(1);
  });

  it("labels that don't line up with the images aren't used as alt text", async () => {
    const r = await runReader(magento2Reader, exportOf(simple({ sku: "A", name: "A", url_key: "a", price: "1.000000", base_image: "/a/1.jpg", base_image_label: "Front", additional_images: "/a/1.jpg,/a/2.jpg", additional_image_labels: "Front, left,Back" })), { settings: SETTINGS });
    expect(r.rowAt(2)).toMatchObject({ images: `${MEDIA}/a/1.jpg|${MEDIA}/a/2.jpg`, image_alts: "Front|" });
    expect(noteOf(r, "image_labels")?.lines).toEqual([2]);
  });
});
