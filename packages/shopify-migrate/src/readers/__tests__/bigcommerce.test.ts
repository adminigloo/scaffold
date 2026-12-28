import { readFileSync } from "node:fs";
import { parseCsv } from "@adminigloo/intake/pure";
import { describe, expect, it } from "vitest";
import { runReader } from "../../__tests__/reader-harness.js";
import { detectPlatform } from "../../detect.js";
import { bigcommerceReader, cleanDescription, parseBigCommerceCustomFields, parseBigCommerceOptions, parseIdList } from "../bigcommerce.js";

/**
 * The BigCommerce reader on small exports of the invented Sego Ridge store,
 * written in the modern format as BigCommerce's help centre documents it
 * (headings in the order a real export of BigCommerce's sample catalog
 * uses). Gate G1 is still open: none of these files came from a trial
 * store, so every heading and code here is the documented one, not a
 * checked one.
 */

const fixture = (name: string) => readFileSync(new URL(`./fixtures/bigcommerce/${name}`, import.meta.url), "utf8");

const SETTINGS = {
  weight_unit: "lb",
  category_names: ["18, Shop All/Camp", "24, Shop All/Camp/Tents", "31\tShop All > Camp > Kitchen", "40: Shop All/Wear/Jackets", "41, Shop All/Wear/Pants", "52, Shop All/Maps"].join("\n"),
  brand_names: "7, Sego Ridge",
  retail_as_compare_at: "yes",
};

/** A small export with only the headings a test needs (BigCommerce lets a file leave columns out). */
const SHORT_HEADINGS = "Item,ID,Name,Type,SKU,Options,Inventory Tracking,Current Stock,Price,Weight,Is Visible,Product URL";

describe("detection", () => {
  it("knows the modern heading row, and not the legacy Bulk Edit one", () => {
    const headers = parseCsv(fixture("products-2026-11-18.csv")).headers;
    expect(bigcommerceReader.detect(headers)).toEqual({ score: 1, missing: [] });
    expect(detectPlatform(headers)).toMatchObject({ kind: "sure", reader: { platform: "bigcommerce" } });
    expect(bigcommerceReader.detect(["Item Type", "Product ID", "Product Name", "Product Code/SKU", "Price"]).score).toBe(0);
  });
});

describe("the main export: products, variants, images and a video", () => {
  it("one canonical row per Variant row, on the variant's own line, built from its product and the product's images", async () => {
    const run = await runReader(bigcommerceReader, fixture("products-2026-11-18.csv"), { settings: SETTINGS });
    expect(run.result.catalog.lines).toEqual([3, 4, 8, 11, 12, 13, 15, 16]);
    expect(run.result.catalog.provenance[0]).toEqual([3, 2, 5, 6]);
    expect(run.rowAt(3)).toMatchObject({
      product_key: "bigcommerce:112",
      variant_key: "501",
      handle: "basin-2p-tent",
      title: "Basin 2P Tent",
      vendor: "Sego Ridge",
      source_url: "/basin-2p-tent/",
      seo_title: "Basin 2P Tent | Sego Ridge",
      option1_name: "Color",
      option1_value: "Sage",
      option2_name: "",
      sku: "SR-BASIN-SAGE",
      barcodes: "200112000015",
      inventory_qty: "12",
      track_inventory: "true",
      // The swatch colour is unpacked into its own column, not left in the value.
      "Color swatch": "#8A9A5B",
    });
    // The thumbnail comes first (Shopify's first image is the featured one), then by sort order.
    expect(run.rowAt(3)!["images"]!.split("|").map((u) => u.split("/")[7])).toEqual(["9002", "9001"]);
    expect(run.rowAt(3)!["image_alts"]).toBe("Basin tent pitched on slickrock|Basin tent in its stuff sack");
    expect(run.rowAt(4)).toMatchObject({ variant_key: "502", option1_value: "Sand", variant_image: expect.stringContaining("/images/9003/") });
  });

  it("a product with no Variant rows is one variant keyed default, with the product's own stock", async () => {
    const run = await runReader(bigcommerceReader, fixture("products-2026-11-18.csv"), { settings: SETTINGS });
    expect(run.rowAt(8)).toMatchObject({ product_key: "bigcommerce:118", variant_key: "default", sku: "SR-MUG", track_inventory: "true", inventory_qty: "40", price: "14.00", cost: "4.50" });
    expect(run.result.catalog.provenance[2]).toEqual([8, 9]);
  });

  it("a blank variant Price, Weight or Sale Price takes the product's; a variant's own value stays", async () => {
    const run = await runReader(bigcommerceReader, fixture("products-2026-11-18.csv"), { settings: SETTINGS });
    expect([run.rowAt(3)!["price"], run.rowAt(4)!["price"]]).toEqual(["289.00", "299.00"]);
    expect([11, 12, 13].map((l) => [run.rowAt(l)!["weight"], run.rowAt(l)!["sale_price"], run.rowAt(l)!["weight_unit"]])).toEqual([
      ["1.20", "189.00", "lb"],
      ["1.30", "189.00", "lb"],
      ["1.20", "189.00", "lb"],
    ]);
    // A pass-through column the variant leaves blank takes the product's too.
    expect(run.rowAt(4)!["Manufacturer Part Number"]).toBe("SR-BSN-2P");
  });

  it("0.00 in Retail, Sale or Cost Price is BigCommerce's 'not set'; a Price of 0.00 is kept", async () => {
    const run = await runReader(bigcommerceReader, fixture("products-2026-11-18.csv"), { settings: SETTINGS });
    expect(run.rowAt(3)).toMatchObject({ sale_price: "", cost: "", compare_at_price: "329.00" });
    expect(run.rowAt(15)).toMatchObject({ price: "0.00", compare_at_price: "", sale_price: "" });
    expect(run.issues("c12b_price_zero").map((i) => i.rowIndexes)).toEqual([[6]]);
  });

  it("translates the platform's own codes: visibility, physical or digital, inventory tracking", async () => {
    const run = await runReader(bigcommerceReader, fixture("products-2026-11-18.csv"), { settings: SETTINGS });
    expect(run.rowAt(15)).toMatchObject({ status: "draft", requires_shipping: "true", track_inventory: "false", inventory_qty: "" });
    expect(run.rowAt(16)).toMatchObject({ status: "active", requires_shipping: "false", track_inventory: "false", weight: "", weight_unit: "" });
    expect(run.check.rows[6]!.values).toMatchObject({ status: "draft", track_inventory: false });
  });

  it("category ids become paths through the pasted list; an id not in it stands in as #id, flagged", async () => {
    const run = await runReader(bigcommerceReader, fixture("products-2026-11-18.csv"), { settings: SETTINGS });
    expect(run.rowAt(3)!["category_paths"]).toBe("Shop All / Camp|Shop All / Camp / Tents");
    expect(run.rowAt(8)!["category_paths"]).toBe("Shop All / Camp|Shop All / Camp / Kitchen");
    expect(run.rowAt(11)).toMatchObject({ category_paths: "Shop All / Wear / Jackets|#99", reader_flags: "unknown_category_id" });
    expect(run.issues("c30_packed_cell")[0]).toMatchObject({ severity: "warning", rowIndexes: [3, 4, 5] });
    expect(run.result.categoryMap.rows.map((r) => r[0])).toEqual(["Shop All / Camp", "Shop All / Camp / Tents", "Shop All / Camp / Kitchen", "Shop All / Wear / Jackets", "#99", "Shop All / Maps"]);
    expect(run.result.categoryMap.provenance[0]).toEqual([2, 8, 15]);
    expect(run.result.notes.find((n) => n.kind === "unknown_category_id")).toMatchObject({ count: 1, lines: [10] });
  });

  it("custom fields: one column per name, a name repeated on a product joined with ' | ' and logged", async () => {
    const run = await runReader(bigcommerceReader, fixture("products-2026-11-18.csv"), { settings: SETTINGS });
    expect(run.rowAt(4)).toMatchObject({ Feature: "Freestanding | Two doors", Season: "3-season", "Fill Power": "" });
    expect(run.rowAt(12)!["Fill Power"]).toBe("800");
    expect(run.result.cleanups.find((c) => c.kind === "joined")).toEqual({ line: 2, column: "Feature", kind: "joined", from: "Freestanding\nTwo doors", to: "Freestanding | Two doors" });
    expect(run.result.columns.find((c) => c.column === "Custom Fields")).toEqual({ column: "Custom Fields", fate: "unpacked", keys: [], into: ["Feature", "Season", "Fill Power"] });
    // A store's own field is a "keep it?" question for a person, never dropped.
    expect(run.issues("unknown_column").map((i) => i.column)).toEqual(expect.arrayContaining(["Fill Power", "Feature", "Color swatch"]));
  });

  it("editor inline styles come out of the description, logged and shown as a warning; the words stay", async () => {
    const run = await runReader(bigcommerceReader, fixture("products-2026-11-18.csv"), { settings: SETTINGS });
    expect(run.rowAt(8)).toMatchObject({ description_html: "<p>Enamel steel, 12 oz.</p><p>Hang it from a pack strap.</p>", reader_flags: "content_removed" });
    expect(run.result.cleanups.filter((c) => c.kind === "markup").map((c) => [c.line, c.column])).toEqual([[8, "Description"]]);
    expect(run.issues("c24_content_removed")[0]).toMatchObject({ severity: "warning", rowIndexes: [2] });
  });

  it("sets the video aside and says the images live on the store's links", async () => {
    const run = await runReader(bigcommerceReader, fixture("products-2026-11-18.csv"), { settings: SETTINGS });
    expect(run.result.setAside).toEqual([{ line: 7, kind: "video", reason: "a YouTube video (sR2026tentA); Shopify's product import has no place for it, so add it in Shopify" }]);
    expect(run.result.notes.map((n) => n.kind)).toEqual(["store_images", "video", "unknown_category_id", "product_sku_unused"]);
    expect(run.result.notes[0]).toMatchObject({ count: 3, text: expect.stringContaining("Move before you close your BigCommerce store.") });
    expect(run.result.notes[1]!.text).toBe("1 YouTube video set aside: Shopify's product import has no place for it, so add it to the product in Shopify.");
  });

  it("the checks then catch the store's habits, each where it belongs", async () => {
    const run = await runReader(bigcommerceReader, fixture("products-2026-11-18.csv"), { settings: SETTINGS });
    // Doubled spaces in a name: the target's own tidy-up.
    expect(run.check.rows[2]!.values["title"]).toBe("Ridge Mug");
    // Retail Price (MSRP) equal to the price: Shopify shows no sale, a warning only.
    expect(run.issues("c13_compare_at_above_price")[0]).toMatchObject({ severity: "warning", rowIndexes: [3, 4, 5] });
    // A typo in a check digit: a warning, internal codes are allowed.
    expect(run.issues("c15b_barcode_check_digit")[0]).toMatchObject({ severity: "warning", rowIndexes: [5] });
    // Nothing in this file needs the file fixed: every row can go.
    expect(run.check.rows.filter((r) => r.blocked)).toEqual([]);
  });
});

describe("more than three options", () => {
  it("a pant that varies on four options waits (C7); shorts whose fourth option never changes move it to a column", async () => {
    const run = await runReader(bigcommerceReader, fixture("pants-four-options.csv"), { settings: SETTINGS });
    expect(run.rowAt(3)).toMatchObject({ option1_name: "Color", option2_name: "Waist", option3_name: "Inseam", option1_value: "Slate", option3_value: "30", extra_axes: "Fit=Regular", "Color swatch": "#708090" });
    expect(run.issues("c7_at_most_3_options")).toHaveLength(1);
    expect(run.issues("c7_at_most_3_options")[0]!.rowIndexes).toEqual([0, 1, 2, 3]);
    expect(run.check.rows.map((r) => r.blocked)).toEqual([true, true, true, true, false, false, false]);
    // Options separated by a space read the same; the shorts' constant Fit is moved out, Inseam (also constant) stays.
    expect(run.rowAt(8)).toMatchObject({ option3_name: "Inseam", option3_value: "7", extra_axes: "", Fit: "Relaxed" });
    expect(run.result.notes[0]).toMatchObject({ kind: "option_demoted", count: 1, lines: [7], text: expect.stringContaining("(Fit)") });
  });
});

describe("an older export, then edited in a spreadsheet", () => {
  it("reads the older custom-field form and options on separate lines, pick lists included", async () => {
    const run = await runReader(bigcommerceReader, fixture("older-export-edited.csv"));
    expect(run.rowAt(4)).toMatchObject({ "Volume (L)": "22", Feature: "Hydration sleeve | Hip belt", option1_name: "Color", option1_value: "Rust", option2_name: "Add a bottle", option2_value: "Trail Bottle" });
    expect(run.rowAt(5)!["option2_value"]).toBe("No bottle");
    expect(run.rowAt(9)).toMatchObject({ Shaft: "Aluminum", Grip: "Cork" });
    expect(run.result.notes.find((n) => n.kind === "pick_list")!.text).toBe(
      "1 product has a pick list (Add a bottle). In Shopify each choice is a plain option value; the picked product's stock and price aren't linked.",
    );
  });

  it("sets aside rows that belong to no product, a pasted Rule row and an image with no link", async () => {
    const run = await runReader(bigcommerceReader, fixture("older-export-edited.csv"));
    expect(run.result.setAside).toEqual([
      { line: 2, kind: "no_product", reason: "a Variant row above every Product row, so it belongs to no product" },
      { line: 6, kind: "unknown_item", reason: 'the Item column says "Rule", not Product, Variant, Image or Video' },
      { line: 7, kind: "image_without_link", reason: "an Image row with no image link" },
    ]);
  });

  it("an Options cell it can't read is kept whole and flagged; the product waits for its missing value", async () => {
    const run = await runReader(bigcommerceReader, fixture("older-export-edited.csv"));
    expect(run.rowAt(9)).toMatchObject({ option1_name: "Size", option1_value: "", Options: "Size: 115 cm", reader_flags: "unknown_category_id;unsplittable_attributes" });
    expect(run.issues("c9_option_values_present")[0]!.rowIndexes).toEqual([2, 3]);
    // The daypack waits too, for a different reason: its pick list's name isn't an option name Shopify stores use yet.
    expect(run.issues("unknown_enum").map((i) => [i.column, i.rowIndexes])).toEqual([["option2_name", [0, 1]]]);
    expect(run.check.rows.map((r) => r.blocked)).toEqual([true, true, true, true]);
  });

  it("a URL that isn't a handle is slugged, and logged", async () => {
    const run = await runReader(bigcommerceReader, fixture("older-export-edited.csv"));
    expect(run.rowAt(9)).toMatchObject({ handle: "cairn-trekking-poles", source_url: "/Cairn_Trekking_Poles/" });
    expect(run.result.cleanups.find((c) => c.kind === "handle")).toEqual({ line: 8, column: "Product URL", kind: "handle", from: "Cairn_Trekking_Poles", to: "cairn-trekking-poles" });
  });

  it("without the settings, nothing is invented: ids stand in as paths, Vendor and the unit stay blank, and each is a note", async () => {
    const run = await runReader(bigcommerceReader, fixture("older-export-edited.csv"));
    expect(run.rowAt(4)).toMatchObject({ category_paths: "#18", vendor: "", weight: "1.10", weight_unit: "" });
    expect(run.result.notes.map((n) => [n.kind, n.count])).toEqual([
      ["category_list_missing", 2],
      ["brand_list_missing", 2],
      ["weight_unit_missing", 4],
      ["pick_list", 1],
      ["product_sku_unused", 2],
      ["set_aside", 3],
    ]);
    expect(run.result.notes[0]!.text).toBe('2 products list category ids, but no category list was pasted, so each id stands in as its own path ("#18"). Paste the list to name them.');
  });
});

describe("what the reader leaves to the engine and the person", () => {
  it("a code outside the dictionary passes through as written, so the engine raises it", async () => {
    const csv = [SHORT_HEADINGS, "Product,401,Rope Bag,service,SR-ROPEBAG,,by sku,3,24.00,0.50,Maybe,/rope-bag/"].join("\n");
    const run = await runReader(bigcommerceReader, csv, { settings: { weight_unit: "lb" } });
    expect(run.rowAt(2)).toMatchObject({ requires_shipping: "service", track_inventory: "by sku", inventory_qty: "3", status: "Maybe" });
    expect(run.check.issues.map((i) => [i.kind, i.column])).toEqual(
      expect.arrayContaining([
        ["invalid_type", "requires_shipping"],
        ["invalid_type", "track_inventory"],
        ["unknown_enum", "status"],
      ]),
    );
  });

  it("Retail Price is the compare-at price only when the setting says yes; unanswered, it's a note", async () => {
    const said = (answer?: string) => runReader(bigcommerceReader, fixture("products-2026-11-18.csv"), { settings: { ...SETTINGS, retail_as_compare_at: answer as string } });
    const no = await said("no");
    expect(no.rowAt(3)!["compare_at_price"]).toBe("");
    expect(no.result.columns.find((c) => c.column === "Retail Price")).toEqual({ column: "Retail Price", fate: "not_needed", reason: "not used as the compare-at price (the setting says no)" });
    const unanswered = await said(undefined);
    expect(unanswered.result.notes.find((n) => n.kind === "retail_unanswered")).toMatchObject({ count: 6, lines: [3, 4, 8, 11, 12] });
  });

  it("product stock on a product with variants isn't split across them", async () => {
    const csv = [SHORT_HEADINGS, "Product,402,Camp Chair,physical,SR-CHAIR,,product,20,59.00,2.00,TRUE,/camp-chair/", "Variant,950,,,SR-CHAIR-RED,Type=Radio|Name=Color|Value=Red,,,,,,", "Variant,951,,,SR-CHAIR-TAN,Type=Radio|Name=Color|Value=Tan,,,,,,"].join("\n");
    const run = await runReader(bigcommerceReader, csv, { settings: { weight_unit: "lb" } });
    expect([run.rowAt(3)!["inventory_qty"], run.rowAt(4)!["inventory_qty"], run.rowAt(3)!["track_inventory"]]).toEqual(["", "", "true"]);
    expect(run.result.notes.map((n) => n.kind)).toEqual(["stock_on_product", "product_sku_unused"]);
  });

  it("a legacy Bulk Edit file is set aside whole (v1.1 reads it), with every column accounted for", async () => {
    const csv = ["Item Type,Product ID,Product Name,Product Code/SKU,Price", "Product,12,Rope Bag,SR-ROPEBAG,24.00", "SKU,,[RB]Color=Red,SR-ROPEBAG-RED,", "Rule,,[RB]Color=Red,,+2.00"].join("\n");
    const run = await runReader(bigcommerceReader, csv);
    expect(run.result.catalog.rows).toEqual([]);
    expect(run.result.setAside.map((s) => s.line)).toEqual([2, 3, 4]);
    expect(run.result.notes[0]).toMatchObject({ kind: "not_modern", text: "3 rows set aside: a legacy Bulk Edit export (Item Type), which comes in v1.1." });
    expect(run.result.columns.every((c) => c.fate === "not_needed")).toBe(true);
  });

  it("a personalization option, if a file has one, isn't made a Shopify option", async () => {
    // The help centre says modern exports carry no modifiers; this guards a hand-made file.
    const csv = [SHORT_HEADINGS, "Product,403,Trail Mug,physical,SR-TMUG,,none,0,16.00,0.60,TRUE,/trail-mug/", "Variant,960,,,SR-TMUG-BLU,Type=Swatch|Name=Color|Value=Blue[#1F4E79]Type=Text|Name=Monogram|Value=,,,,,,"].join("\n");
    const run = await runReader(bigcommerceReader, csv, { settings: { weight_unit: "lb" } });
    expect(run.rowAt(3)).toMatchObject({ option1_name: "Color", option1_value: "Blue", option2_name: "" });
    expect(run.result.notes.find((n) => n.kind === "modifier")!.text).toContain("(Monogram)");
  });
});

describe("the packed cells, on their own", () => {
  it("Options: by Type= token, whatever separates them; swatches and pick lists unpacked", () => {
    const parts = (cell: string) => parseBigCommerceOptions(cell)?.map((o) => [o.type, o.name, o.value, o.swatch]);
    const both = [
      ["swatch", "Color", "Blue", "#0000FF"],
      ["radio", "Size", "M", ""],
    ];
    expect(parts("Type=Swatch|Name=Color|Value=Blue[#0000FF]Type=Radio|Name=Size|Value=M")).toEqual(both);
    expect(parts("Type=Swatch|Name=Color|Value=Blue[#0000FF] Type=Radio|Name=Size|Value=M")).toEqual(both);
    expect(parts("Type=Swatch|Name=Color|Value=Blue[#0000FF]\nType=Radio|Name=Size|Value=M")).toEqual(both);
    expect(parts("Type=Swatch|Name=Color|Value=Red-Blue[#FF5500;#C73C0F]")).toEqual([["swatch", "Color", "Red-Blue", "#FF5500;#C73C0F"]]);
    expect(parts("Type=Swatch|Name=Pattern|Value=Camo[https://cdn.segoridge.example/camo.png]")).toEqual([["swatch", "Pattern", "Camo", "https://cdn.segoridge.example/camo.png"]]);
    expect(parts("Type=Picklist|Name=Add a bottle|Config=[AdjustsInventory=FALSE;AdjustsPricing=FALSE;ShippingCalc=none]|Value=Trail Bottle[ProductID=140]")).toEqual([["picklist", "Add a bottle", "Trail Bottle", ""]]);
    // Brackets in a plain option's value are the value.
    expect(parts("Type=Rectangle|Name=Size|Value=XL [tall]")).toEqual([["rectangle", "Size", "XL [tall]", ""]]);
    expect(parts("")).toEqual([]);
    expect(parseBigCommerceOptions("Size=M")).toBeNull();
    expect(parseBigCommerceOptions("Type=Radio|Size=M")).toBeNull();
  });

  it("Custom Fields: the documented JSON, the older id=N| form, or null", () => {
    expect(parseBigCommerceCustomFields('[{"id":3,"name":"Fill Power","value":800},{"name":"Shell","value":"&quot;Ripstop&quot; nylon"}]')).toEqual([
      { name: "Fill Power", value: "800" },
      { name: "Shell", value: "&quot;Ripstop&quot; nylon" },
    ]);
    expect(parseBigCommerceCustomFields("id=2|Custom Key=Custom Value;id=3|Custom Key 2=Value 2")).toEqual([
      { name: "Custom Key", value: "Custom Value" },
      { name: "Custom Key 2", value: "Value 2" },
    ]);
    // With ids, only a `;` before the next id separates entries.
    expect(parseBigCommerceCustomFields("id=2|Care=Hand wash; line dry;id=3|Origin=Utah")).toEqual([
      { name: "Care", value: "Hand wash; line dry" },
      { name: "Origin", value: "Utah" },
    ]);
    expect(parseBigCommerceCustomFields("")).toEqual([]);
    expect(parseBigCommerceCustomFields("[{name: Color}]")).toBeNull();
    expect(parseBigCommerceCustomFields("just a note")).toBeNull();
  });

  it("the description loses scripts, handlers, inline styles and data- attributes, never words", () => {
    expect(cleanDescription('<div data-content-type="row" style="padding:0"><p onclick="go()">Two doors.</p><script>track()</script><img src="a.jpg" alt="Tent"/></div>')).toBe(
      '<div><p>Two doors.</p><img src="a.jpg" alt="Tent"/></div>',
    );
    const plain = "<p>Stretch canvas &amp; a gusseted crotch.</p>\n<ul><li>Two hand pockets</li></ul>";
    expect(cleanDescription(plain)).toBe(plain);
  });

  it("a pasted id list, one per line, with any of the usual separators", () => {
    expect([...parseIdList("18, Shop All/Camp\n24\tShop All/Camp/Tents\n#31: Kitchen\nnot a line\n52 Maps")]).toEqual([
      ["18", "Shop All/Camp"],
      ["24", "Shop All/Camp/Tents"],
      ["31", "Kitchen"],
      ["52", "Maps"],
    ]);
  });
});
