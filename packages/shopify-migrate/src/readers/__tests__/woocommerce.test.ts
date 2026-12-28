import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runReader } from "../../__tests__/reader-harness.js";
import { detectPlatform } from "../../detect.js";
import { woocommerceReader } from "../woocommerce.js";

/**
 * The WooCommerce reader, one test per grouping rule and per planted break
 * (spec 3.2 and 10.3). Two fixtures, both the invented Sego Ridge store:
 *
 *   sample-store.csv       every default heading, in the exporter's order,
 *                          written the way the exporter writes it
 *   spreadsheet-saved.csv  a column-picked export a person then edited in
 *                          a spreadsheet: the breaks only a file fix can mend
 *
 * Every run goes through `runReader`, so the shared contract (real lines,
 * every line used or set aside, one fate per column) is checked each time.
 */

const fixture = (name: string) => readFileSync(new URL(`./fixtures/woocommerce/${name}`, import.meta.url), "utf8");
const settings = { vendor: "Sego Ridge Outfitters" };
const store = () => runReader(woocommerceReader, fixture("sample-store.csv"), { settings });
const saved = () => runReader(woocommerceReader, fixture("spreadsheet-saved.csv"), { settings });

/** The catalog rows of one product, as values by key, in table order. */
function productRows(run: Awaited<ReturnType<typeof store>>, productKey: string): Record<string, string>[] {
  const { headers, rows } = run.result.catalog;
  return rows.map((cells) => Object.fromEntries(headers.map((h, i) => [h, cells[i] ?? ""]))).filter((r) => r["product_key"] === productKey);
}

const noteOf = (run: Awaited<ReturnType<typeof store>>, kind: string) => run.result.notes.filter((n) => n.kind === kind);

describe("the WooCommerce reader, on the store's own export", () => {
  it("knows the heading row and accounts for every line", async () => {
    const run = await store();
    expect(detectPlatform(run.table.headers)).toMatchObject({ kind: "sure", reader: { platform: "woocommerce" }, score: 1 });
    expect(run.result.setAside).toEqual([
      { line: 7, kind: "grouped", reason: "grouped product: Shopify has no grouped type; its products come in on their own" },
      { line: 8, kind: "external", reason: "external (affiliate) product: Shopify has no external product type" },
      { line: 17, kind: "variation_off", reason: "variation turned off in WooCommerce (Published 0); a Shopify variant can't be off" },
    ]);
    expect(run.result.catalog.rows).toHaveLength(14);
  });

  it("a variable product is one product: variations join by Parent, in WooCommerce's order, with the parent's fields", async () => {
    const run = await store();
    const shell = productRows(run, "woocommerce:101");
    // The file lists variations 201, 202, 203; Position puts 203 first.
    expect(shell.map((r) => r["variant_key"])).toEqual(["203", "201", "202"]);
    expect(run.result.catalog.lines.slice(0, 3)).toEqual([13, 11, 12]);
    expect(run.result.catalog.provenance[0]).toEqual([13, 2]);
    for (const row of shell) {
      expect(row).toMatchObject({
        handle: "ridgeline-rain-shell",
        title: "Ridgeline Rain Shell",
        vendor: "Sego Ridge Outfitters",
        category_paths: "Clothing / Jackets|Sale",
        product_type: "Jackets",
        tags: "rain, shell",
        status: "active",
        seo_description: "A seam-taped rain shell for canyon storms.",
        option1_name: "Color",
        option2_name: "Size",
        // An attribute no variation uses is a column of its own; the parent's short description fills down.
        Fabric: "3-layer nylon",
        "Short description": "Three-layer shell for canyon storms.",
      });
      expect(row["images"]!.split("|")).toEqual([
        "https://shop.segoridge.example/wp-content/uploads/2026/10/shell-sage.jpg",
        "https://shop.segoridge.example/wp-content/uploads/2026/10/shell-slate.jpg",
      ]);
    }
    expect(shell.map((r) => [r["option1_value"], r["option2_value"], r["sku"]])).toEqual([
      ["Slate", "S", "SR-SHELL-SLATE-S"],
      ["Sage", "S", "SR-SHELL-SAGE-S"],
      ["Sage", "M", "SR-SHELL-SAGE-M"],
    ]);
    expect(shell[0]!["variant_image"]).toBe("https://shop.segoridge.example/wp-content/uploads/2026/10/shell-slate.jpg");
    // The parent's SKU and the variations' own names don't become rows or titles.
    expect(run.rowAt(2)).toBeUndefined();
    expect(noteOf(run, "variation_descriptions")[0]).toMatchObject({ count: 1, lines: [13] });
  });

  it("takes from the parent only what WooCommerce itself takes: weight, customs, tax status, shared stock", async () => {
    const run = await store();
    expect(run.rowAt(13)).toMatchObject({ weight: "0.9", weight_unit: "lb", hs_code: "6201.40", country_of_origin: "US", taxable: "true" });
    // A variation's own weight wins.
    expect(run.rowAt(12)).toMatchObject({ weight: "0.95" });
    // The day pack counts stock on the parent: tracked, no per-variant count, the parent's backorder setting.
    for (const line of [15, 16]) expect(run.rowAt(line)).toMatchObject({ track_inventory: "true", inventory_qty: "", continue_selling: "true" });
    expect(noteOf(run, "shared_stock")[0]).toMatchObject({ count: 2, lines: [15, 16] });
    expect(noteOf(run, "shared_stock")[0]!.text).toMatch(/^2 variations share one stock count with their product/);
    // Prices are never filled down: a variation's price is its own.
    expect(run.rowAt(15)!["price"]).toBe("79.00");
  });

  it("translates WooCommerce's own codes, and only those", async () => {
    const run = await store();
    // Published 0 is private: a draft, tagged so nobody loses track of why.
    expect(run.rowAt(4)).toMatchObject({ status: "draft", tags: "kitchen, was-private" });
    // Hidden from the catalog but published: unlisted.
    expect(run.rowAt(6)).toMatchObject({ status: "unlisted", track_inventory: "true", inventory_qty: "7" });
    // `simple, downloadable, virtual`: no shipping, and a note about the files.
    expect(run.rowAt(5)).toMatchObject({ requires_shipping: "false", track_inventory: "false" });
    expect(noteOf(run, "downloadable")[0]).toMatchObject({ lines: [5] });
    expect(noteOf(run, "partial_visibility")[0]).toMatchObject({ lines: [5] });
    // Backorders "notify": keep selling, with a note that Shopify shows no notice.
    expect(run.rowAt(12)).toMatchObject({ continue_selling: "true", inventory_qty: "0" });
    expect(noteOf(run, "backorder_notify")[0]!.text).toContain("Shopify keeps selling but shows no backorder notice");
    // The exporter's dates, as days.
    expect(run.rowAt(11)).toMatchObject({ sale_price: "159.00", sale_starts: "2026-11-20", sale_ends: "2026-11-30" });
    // Out of stock with no count: tracked at 0, so Shopify won't sell it either.
    expect(run.rowAt(4)).toMatchObject({ track_inventory: "true", inventory_qty: "0", continue_selling: "false" });
    expect(noteOf(run, "out_of_stock_untracked")[0]!.text).toBe("1 variant was marked out of stock with no stock count. It comes in tracked at 0, so it can't be bought.");
    // The engine reads all of it without a question.
    expect(run.issues("invalid_type")).toEqual([]);
    expect(run.issues("unknown_enum")).toEqual([]);
  });

  it("a blank variation value means any value: one variant per parent value, flagged, the one SKU and count left off", async () => {
    const run = await store();
    const beanie = productRows(run, "woocommerce:110");
    expect(beanie.map((r) => r["variant_key"])).toEqual(["210:Color=Rust", "210:Color=Moss", "210:Color=Ash"]);
    expect(beanie.map((r) => r["option1_value"])).toEqual(["Rust", "Moss", "Ash"]);
    for (const row of beanie) expect(row).toMatchObject({ sku: "", barcodes: "", inventory_qty: "", track_inventory: "true", price: "24.00", reader_flags: "any_expanded" });
    // Rows expanded from one line share it.
    expect(run.result.catalog.lines.filter((l) => l === 14)).toHaveLength(3);
    expect(run.issues("c31_any_expanded")[0]).toMatchObject({ severity: "warning" });
    expect(noteOf(run, "any_expanded")[0]!.text).toMatch(/^1 variation meant "any value" and became 3 variants\. .*SKU, barcode and stock count were left blank/);
    // A warning only: the beanie goes.
    expect(run.check.rows.filter((r) => r.line === 14).every((r) => !r.blocked)).toBe(true);
  });

  it("variations whose parent isn't in the file still form a product, and it waits on its title", async () => {
    const run = await store();
    const gaiter = productRows(run, "woocommerce:2290");
    expect(gaiter.map((r) => [r["variant_key"], r["option1_name"], r["option1_value"], r["title"], r["handle"]])).toEqual([
      ["2291", "Size", "S", "", ""],
      ["2292", "Size", "L", "", ""],
    ]);
    expect(run.issues("missing_required").map((i) => i.field).sort()).toEqual(["handle", "title"]);
    expect(run.check.rows.filter((r) => r.line === 18 || r.line === 19).every((r) => r.blocked)).toBe(true);
    expect(noteOf(run, "missing_parent")[0]).toMatchObject({
      count: 2,
      lines: [18, 19],
      text: "2 variations belong to product 2290, which isn't in this file. Leave them out, or restore that product and export again.",
    });
  });

  it("logs every cleanup: entities, handles from names, shortcodes and scripts", async () => {
    const run = await store();
    const of = (line: number, kind: string) => run.result.cleanups.find((c) => c.line === line && c.kind === kind);
    expect(of(4, "entities")).toEqual({ line: 4, column: "Name", kind: "entities", from: "Pots &amp; Pans Set", to: "Pots & Pans Set" });
    expect(of(4, "handle")).toEqual({ line: 4, column: "Name", kind: "handle", from: "Pots & Pans Set", to: "pots-and-pans-set" });
    // The exporter's "\n" becomes a newline; the page-builder tags go, their words stay.
    expect(run.rowAt(13)!["description_html"]).toBe("<p>Seam-taped shell for monsoon season.</p>\n<p>Packs into its own pocket.</p>");
    expect(of(2, "shortcode")).toMatchObject({ column: "Description" });
    expect(run.rowAt(10)!["description_html"]).toBe("<p>Six stakes in a mesh sack.</p>");
    expect(of(10, "markup")).toMatchObject({ from: "<p onclick=\"track('stakes')\">Six stakes in a mesh sack.</p><script>track('stakes')</script>" });
    // Content removed shows as a warning on every row of the product.
    expect(run.issues("c24_content_removed")[0]!.rowIndexes).toEqual([0, 1, 2, 11]);
    expect(noteOf(run, "handles_from_names")[0]!.text).toBe("7 handles were made from product names: WooCommerce's export has no URL slug. Old URLs come from the store's sitemap later.");
    expect(noteOf(run, "seo_placeholders")[0]).toMatchObject({ lines: [2] });
  });

  it("gives every column a fate; store-specific ones pass through under their own names", async () => {
    const run = await store();
    const fate = (column: string) => run.result.columns.find((c) => c.column === column);
    expect(fate("Tax class")).toEqual({ column: "Tax class", fate: "not_needed", reason: "Shopify sets tax by region and collection, not per product" });
    expect(fate("Shipping class")).toMatchObject({ fate: "not_needed", reason: "set up as Shopify shipping profiles" });
    expect(fate("Length (in)")).toMatchObject({ fate: "not_needed" });
    expect(fate("Download 1 URL")).toMatchObject({ fate: "not_needed" });
    expect(fate("Attribute 1 default")).toMatchObject({ fate: "not_needed" });
    expect(fate("Meta: _yoast_wpseo_title")).toEqual({ column: "Meta: _yoast_wpseo_title", fate: "placed", keys: ["seo_title"] });
    expect(fate("Meta: _sego_fit_notes")).toEqual({ column: "Meta: _sego_fit_notes", fate: "passed_through", as: "Meta: _sego_fit_notes" });
    // Each becomes one "keep it?" question for a person, never dropped quietly.
    expect(run.issues("unknown_column").map((i) => i.column).sort()).toEqual(["Fabric", "Material", "Meta: _sego_fit_notes", "Short description"]);
    // The exporter's spreadsheet guard (a ' before "-") comes off.
    expect(run.rowAt(10)!["Short description"]).toBe("- Six titanium stakes, 9 g each.");
  });

  it("sends each category path to the map once: '>' for depth, an escaped comma kept in its name", async () => {
    const run = await store();
    const map = run.result.categoryMap;
    expect(map.rows.map((r) => r[0])).toEqual([
      "Clothing / Jackets",
      "Sale",
      "Clothing / Hats",
      "Camping / Kitchen",
      "Maps",
      "Camping / Lighting",
      "Packs / Day Packs",
      "Camping / Tents, Tarps & Shelters",
    ]);
    expect(map.rows[7]).toEqual(["Camping / Tents, Tarps & Shelters", "Tents, Tarps & Shelters", "Tents, Tarps & Shelters", "tents-tarps-and-shelters", "cat:camping-tents-tarps-and-shelters"]);
    // The grouped kit's Camping > Kitchen isn't counted: it was set aside.
    expect(map.provenance[3]).toEqual([4]);
  });
});

describe("planted breaks, in an export saved by a spreadsheet", () => {
  it("WB1: two products with one name get one handle, and C4 holds both", async () => {
    const run = await saved();
    expect([run.rowAt(2)!["handle"], run.rowAt(3)!["handle"]]).toEqual(["trail-runner-sock", "trail-runner-sock"]);
    expect(run.issues("c4_handle_unique")[0]!.message).toBe('2 products use the handle "trail-runner-sock" (woocommerce:301, woocommerce:302). Give each its own.');
  });

  it("WB2 and a decimal comma: the reader never parses a barcode or a price, so the engine sees them as written", async () => {
    const run = await saved();
    expect(run.rowAt(4)).toMatchObject({ barcodes: "2.00123E+11", price: "34,95", weight_unit: "kg" });
    expect(run.issues("c15a_barcode_digits")[0]!.rowIndexes).toEqual([2]);
    expect(run.issues("invalid_type").find((i) => i.field === "price")).toMatchObject({ rawValue: "34,95" });
  });

  it("WB3: a variation with no Regular price holds its whole product", async () => {
    const run = await saved();
    expect(run.rowAt(9)!["price"]).toBe("");
    expect(run.issues("missing_required")[0]).toMatchObject({ field: "price", rowIndexes: [3] });
    const hoodie = run.check.rows.filter((r) => r.line === 9 || r.line === 10);
    expect(hoodie.map((r) => [r.blocked, r.heldBy])).toEqual([
      [true, []],
      [true, [9]],
    ]);
  });

  it("WA1: a sale date a spreadsheet rewrote passes through as written; the engine asks", async () => {
    const run = await saved();
    expect(run.rowAt(13)!["sale_ends"]).toBe("11/28/2026");
    expect(run.issues("invalid_type").find((i) => i.field === "sale_ends")).toMatchObject({ rawValue: "11/28/2026", rowIndexes: [8] });
  });

  it("WT2: an option value's trailing space is kept for the engine's declared trim to tidy", async () => {
    const run = await saved();
    expect(run.rowAt(10)!["option2_value"]).toBe("Large ");
    const checked = run.check.rows.find((r) => r.line === 10)!;
    expect(checked.values["option2_value"]).toBe("Large");
    expect(checked.cleanups).toContainEqual(expect.objectContaining({ field: "option2_value", from: "Large ", to: "Large" }));
  });

  it("WB5: an 'any' variation plus an explicit one make the same variant twice, and C10 holds the product", async () => {
    const run = await saved();
    expect(run.result.catalog.lines.filter((l) => l === 11)).toHaveLength(2);
    expect(run.issues("c10_variants_differ")[0]).toMatchObject({ message: "woocommerce:320: lines 11 and 12 are the same variant (same option values)", rowIndexes: [5, 6, 7] });
  });

  it("more than 3 options: an option with one value is kept as a column; otherwise C7 holds the product", async () => {
    const run = await saved();
    // Canyon Pant's Fit is Regular on every variant: three options remain.
    expect(run.rowAt(14)).toMatchObject({ option1_name: "Color", option2_name: "Waist", option3_name: "Inseam", extra_axes: "", Fit: "Regular" });
    expect(noteOf(run, "options_demoted")[0]).toMatchObject({ lines: [7] });
    // Slot Pant varies by all four.
    expect(run.rowAt(16)).toMatchObject({ extra_axes: "Fit=Slim" });
    expect(run.issues("c7_at_most_3_options")[0]).toMatchObject({ rowIndexes: [11, 12] });
    expect(run.issues("c7_at_most_3_options")[0]!.message).toContain("1 product varies by Color, Waist, Inseam, Fit");
  });
});

/** A column-picked export written inline, for rules too small to need a fixture file. */
function inline(...rows: string[]): string {
  return ["ID,Type,SKU,Name,Published,Description,Regular price,Parent,Attribute 1 name,Attribute 1 value(s),Attribute 2 name,Attribute 2 value(s)", ...rows].join("\n");
}

describe("the rules no fixture shows", () => {
  it("a parent named by id:, a type it doesn't know, and a variation with no parent", async () => {
    const run = await runReader(
      woocommerceReader,
      inline(
        "501,variable,,Basin Tarp,1,,,,Size,\"6x8, 8x10\",,",
        "502,variation,SR-TARP-S,Basin Tarp - 6x8,1,,49.00,id:501,Size,6x8,,",
        "503,subscription,SR-CLUB,Trail Club,1,,10.00,,,,,",
        "504,variation,SR-LOOSE,Loose Variation,1,,5.00,,Size,S,,",
      ),
    );
    expect(run.rowAt(3)).toMatchObject({ product_key: "woocommerce:501", variant_key: "502", title: "Basin Tarp", option1_value: "6x8" });
    expect(run.result.setAside).toEqual([
      { line: 4, kind: "unknown_type", reason: 'product type "subscription" isn\'t a WooCommerce type the reader knows (a plugin\'s?)' },
      { line: 5, kind: "no_parent", reason: "variation names no parent product" },
    ]);
  });

  it('reads the exporter\'s "\\n" as a newline and its "\\\\n" as the two characters that were really there', async () => {
    const run = await runReader(woocommerceReader, inline('601,simple,SR-CUP,Ridge Cup,1,"Line one\\nA path like C:\\\\new",12.00,,,,,'));
    expect(run.rowAt(2)!["description_html"]).toBe("Line one\nA path like C:\\new");
  });

  it("an 'any' expansion stops one past 2,048 variants, so C11 says so instead of the reader building a huge table", async () => {
    const values = (n: number, prefix: string) => `"${Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`).join(", ")}"`;
    const run = await runReader(woocommerceReader, inline(`701,variable,SR-GRID,Grid Pack,1,,,,Color,${values(50, "C")},Size,${values(50, "S")}`, "702,variation,SR-GRID-ANY,Grid Pack,1,,20.00,SR-GRID,Color,,Size,"));
    expect(run.result.catalog.rows).toHaveLength(2049);
    expect(run.issues("c11_variant_limit")[0]!.message).toBe("woocommerce:701: it has 2049 variants");
    expect(noteOf(run, "variant_limit")[0]).toMatchObject({ lines: [3] });
  });
});
