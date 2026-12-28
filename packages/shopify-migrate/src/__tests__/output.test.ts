import { parseCsv } from "@adminigloo/intake/pure";
import { describe, expect, it } from "vitest";
import { buildPlanLine, buildPlanProductsJsonl, buildPlanSetup, planLineSchema } from "../output/product-set-plan.js";
import { productsFromRows, wholeGrams, type CatalogRow } from "../output/products.js";
import { applySaleRule } from "../output/sale-rule.js";
import { buildShopifyCsv, SHOPIFY_CSV_HEADINGS } from "../output/shopify-csv.js";

/** Ready rows as the catalog target's writer receives them: checked values, money in cents. */
const TENT: CatalogRow[] = [
  {
    line: 214,
    values: {
      product_key: "magento2:SR-BASIN-2P",
      variant_key: "SR-BASIN-2P-SAG",
      handle: "basin-2p-tent",
      title: "Basin 2P Tent",
      description_html: "<p>A two-person tent.</p>",
      vendor: "Sego Ridge Camp",
      product_type: "Tents",
      category_paths: "Camp / Tents",
      tags: "two-person, backpacking",
      status: "active",
      seo_title: "Basin 2P Tent",
      seo_description: null,
      images: "https://shop.segoridge.example/media/basin-sage.jpg|https://shop.segoridge.example/media/basin-door.jpg",
      image_alts: "Basin 2P Tent in Sage|",
      option1_name: "Color",
      option1_value: "Sage",
      sku: "SR-BASIN-2P-SAG",
      barcodes: "200123456788",
      price: 28900,
      compare_at_price: null,
      sale_price: null,
      cost: 14100,
      taxable: true,
      requires_shipping: true,
      weight: 2.1,
      weight_unit: "lb",
      track_inventory: true,
      continue_selling: false,
      inventory_qty: 14,
    },
  },
  {
    line: 215,
    values: {
      product_key: "magento2:SR-BASIN-2P",
      variant_key: "SR-BASIN-2P-SND",
      handle: "basin-2p-tent",
      title: "Basin 2P Tent",
      category_paths: "Camp / Tents",
      status: "active",
      option1_name: "Color",
      option1_value: "Sand",
      sku: "SR-BASIN-2P-SND",
      price: 28900,
      sale_price: 24900,
      sale_starts: "2026-11-01",
      sale_ends: "2026-11-30",
      taxable: true,
      requires_shipping: true,
      weight: 2.1,
      weight_unit: "lb",
      track_inventory: true,
      continue_selling: false,
      inventory_qty: 3,
    },
  },
];

const MUG: CatalogRow = {
  line: 300,
  values: { product_key: "magento2:SR-MUG", variant_key: "default", handle: "ridge-mug", title: "Ridge Mug", status: "unlisted", price: 1200, weight: 340, weight_unit: "g", requires_shipping: true, track_inventory: false, inventory_qty: 9 },
  extras: { fill_power: "650" },
};

const AS_OF = "2026-11-18";

describe("productsFromRows", () => {
  it("gathers a product's variants, product fields from the first row", () => {
    const [tent, mug] = productsFromRows([...TENT, MUG]);
    expect(tent).toMatchObject({ productKey: "magento2:SR-BASIN-2P", optionNames: ["Color"], tags: ["two-person", "backpacking"], lines: [214, 215] });
    expect(tent!.images).toEqual([
      { url: "https://shop.segoridge.example/media/basin-sage.jpg", alt: "Basin 2P Tent in Sage" },
      { url: "https://shop.segoridge.example/media/basin-door.jpg", alt: null },
    ]);
    expect(tent!.variants.map((v) => v.optionValues)).toEqual([["Sage"], ["Sand"]]);
    expect(mug).toMatchObject({ status: "unlisted", optionNames: [], extras: { fill_power: "650" } });
    expect(wholeGrams(2.1, "lb")).toBe(953);
  });
});

describe("the sale rule, on the run's date", () => {
  const base = { price: 1000, compareAtPrice: null, salePrice: 800 };
  it("a current sale becomes price + compare-at; ended and future sales keep the regular price", () => {
    expect(applySaleRule({ ...base, saleStarts: null, saleEnds: null }, AS_OF)).toEqual({ price: 800, compareAtPrice: 1000, sale: "current", replacedCompareAt: false });
    expect(applySaleRule({ ...base, saleStarts: "2026-12-01", saleEnds: null }, AS_OF)).toMatchObject({ price: 1000, sale: "future" });
    expect(applySaleRule({ ...base, saleStarts: null, saleEnds: "2026-11-17" }, AS_OF)).toMatchObject({ price: 1000, sale: "ended" });
    expect(applySaleRule({ ...base, compareAtPrice: 1200, saleStarts: null, saleEnds: null }, AS_OF)).toMatchObject({ compareAtPrice: 1000, replacedCompareAt: true });
    expect(applySaleRule({ ...base, salePrice: 1000, saleStarts: null, saleEnds: null }, AS_OF)).toMatchObject({ price: 1000, sale: "none" });
  });
});

describe("buildShopifyCsv", () => {
  it("writes the product on its first row, each further variant and image on its own", () => {
    const products = productsFromRows([...TENT, MUG]);
    const result = buildShopifyCsv(products, {
      asOf: AS_OF,
      categoryOf: (p) => (p === "Camp / Tents" ? "gid://shopify/TaxonomyCategory/t-1" : null),
      metafields: [{ key: "fill_power", name: "Fill power", type: "number_integer" }],
    });
    expect(result).toMatchObject({ products: 2, variants: 3, notes: [] });
    expect(result.files).toHaveLength(1);
    const table = parseCsv(result.files[0]!);
    expect(table.headers).toEqual([...SHOPIFY_CSV_HEADINGS, "Fill power (product.metafields.custom.fill_power)"]);
    const at = (row: number, heading: string) => table.rows[row]![table.headers.indexOf(heading)];
    // Tent: product row, the Sand variant, then the second image.
    expect(table.rows.map((r) => r[0])).toEqual(["basin-2p-tent", "basin-2p-tent", "basin-2p-tent", "ridge-mug"]);
    expect([at(0, "Title"), at(0, "Tags"), at(0, "Product category"), at(0, "Published on online store"), at(0, "Price"), at(0, "Weight value (grams)")]).toEqual([
      "Basin 2P Tent",
      "two-person, backpacking, cat:camp-tents",
      "gid://shopify/TaxonomyCategory/t-1",
      "TRUE",
      "289.00",
      "953",
    ]);
    // The Sand variant is on sale today: price and compare-at follow the sale rule. Only handle + variant cells.
    expect([at(1, "Title"), at(1, "Option1 value"), at(1, "Price"), at(1, "Compare-at price"), at(1, "Inventory quantity")]).toEqual(["", "Sand", "249.00", "289.00", "3"]);
    expect([at(2, "SKU"), at(2, "Product image URL"), at(2, "Image position")]).toEqual(["", "https://shop.segoridge.example/media/basin-door.jpg", "2"]);
    // Unlisted can't be said in the CSV: draft plus a tag. No tracking means no quantity.
    expect([at(3, "Status"), at(3, "Tags"), at(3, "Published on online store"), at(3, "Inventory quantity"), at(3, "Inventory tracker")]).toEqual(["draft", "was-unlisted", "FALSE", "", ""]);
    expect(at(3, "Fill power (product.metafields.custom.fill_power)")).toBe("650");
  });

  it("splits by product, never inside one, past the size limit", () => {
    const products = productsFromRows([...TENT, MUG]);
    const split = buildShopifyCsv(products, { asOf: AS_OF, maxBytes: 900 });
    expect(split.files).toHaveLength(2);
    expect(parseCsv(split.files[1]!).rows.map((r) => r[0])).toEqual(["ridge-mug"]);
  });

  it("joins more than one barcode with a semicolon, as Shopify's own sample CSV does (gate G4)", () => {
    const twoBarcodes: CatalogRow = { line: 301, values: { product_key: "magento2:SR-TUMBLER", variant_key: "default", handle: "ridge-tumbler", title: "Ridge Tumbler", status: "active", price: 2400, barcodes: "4006381333931|012345678905", requires_shipping: true, track_inventory: false, inventory_qty: 5 } };
    const [tumbler] = productsFromRows([twoBarcodes]);
    const result = buildShopifyCsv([tumbler!], { asOf: AS_OF });
    const table = parseCsv(result.files[0]!);
    expect(table.rows[0]![table.headers.indexOf("Barcodes")]).toBe("4006381333931;012345678905");
  });
});

describe("the productSet plan", () => {
  const categories = [{ sourcePath: "Camp / Tents", leaf: "Tents", taxonomyId: "gid://shopify/TaxonomyCategory/t-1", collectionHandle: "tents" }];

  it("pins one product's line byte for byte", () => {
    const [tent] = productsFromRows(TENT);
    const line = JSON.stringify(buildPlanLine(tent!, { asOf: AS_OF, categories }));
    expect(line).toBe(
      '{"product_key":"magento2:SR-BASIN-2P","mode":"create","synchronous":true,' +
        '"identifier":{"customId":{"namespace":"migration","key":"source_id","value":"magento2:SR-BASIN-2P"}},' +
        '"input":{"handle":"basin-2p-tent","title":"Basin 2P Tent","descriptionHtml":"<p>A two-person tent.</p>","vendor":"Sego Ridge Camp","productType":"Tents",' +
        '"status":"ACTIVE","category":"gid://shopify/TaxonomyCategory/t-1","tags":["two-person","backpacking","cat:camp-tents"],"seo":{"title":"Basin 2P Tent"},' +
        '"productOptions":[{"name":"Color","position":1,"values":[{"name":"Sage"},{"name":"Sand"}]}],' +
        '"files":[{"originalSource":"https://shop.segoridge.example/media/basin-sage.jpg","alt":"Basin 2P Tent in Sage","contentType":"IMAGE"},' +
        '{"originalSource":"https://shop.segoridge.example/media/basin-door.jpg","contentType":"IMAGE"}],' +
        '"metafields":[{"namespace":"migration","key":"source_id","type":"single_line_text_field","value":"magento2:SR-BASIN-2P"}],' +
        '"variants":[{"optionValues":[{"optionName":"Color","name":"Sage"}],"sku":"SR-BASIN-2P-SAG","barcodes":["200123456788"],"price":"289.00","taxable":true,"inventoryPolicy":"DENY",' +
        '"inventoryItem":{"tracked":true,"requiresShipping":true,"cost":"141.00","measurement":{"weight":{"value":2.1,"unit":"POUNDS"}}},' +
        '"inventoryQuantities":[{"locationId":"<default location, at push time>","name":"available","quantity":14}],' +
        '"metafields":[{"namespace":"migration","key":"source_variant_id","type":"single_line_text_field","value":"SR-BASIN-2P-SAG"}]},' +
        '{"optionValues":[{"optionName":"Color","name":"Sand"}],"sku":"SR-BASIN-2P-SND","price":"249.00","compareAtPrice":"289.00","taxable":true,"inventoryPolicy":"DENY",' +
        '"inventoryItem":{"tracked":true,"requiresShipping":true,"measurement":{"weight":{"value":2.1,"unit":"POUNDS"}}},' +
        '"inventoryQuantities":[{"locationId":"<default location, at push time>","name":"available","quantity":3}],' +
        '"metafields":[{"namespace":"migration","key":"source_variant_id","type":"single_line_text_field","value":"SR-BASIN-2P-SND"}]}]},' +
        '"after":[{"op":"publishablePublish","channels":["Online Store"]}],"sourceLines":[214,215]}',
    );
  });

  it("an unlisted product isn't published, keeps UNLISTED, and carries its accepted metafields; every line passes the schema", () => {
    const products = productsFromRows([...TENT, MUG]);
    const jsonl = buildPlanProductsJsonl(products, { asOf: AS_OF, categories, metafields: [{ key: "fill_power", name: "Fill power", type: "number_integer" }] });
    const lines = jsonl.trimEnd().split("\n").map((l) => planLineSchema.parse(JSON.parse(l)));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({ after: [], input: { status: "UNLISTED", tags: [] } });
    expect(lines[1]!.input.metafields).toContainEqual({ namespace: "custom", key: "fill_power", type: "number_integer", value: "650" });
    expect(lines[1]!.input.variants[0]).not.toHaveProperty("inventoryQuantities");
  });

  it("the setup file: scopes, definitions, one smart collection per leaf, what to publish to", () => {
    const setup = buildPlanSetup({
      categories: [...categories, { sourcePath: "Sale / Tents", leaf: "Tents", taxonomyId: null, collectionHandle: "tents" }],
      metafields: [{ key: "fill_power", name: "Fill power", type: "number_integer" }],
    });
    expect(setup.scopes).toEqual(["write_products", "read_publications", "write_publications", "read_locations"]);
    expect(setup.metafieldDefinitions.map((d) => `${d.ownerType}:${d.namespace}.${d.key}`)).toEqual(["PRODUCT:migration.source_id", "PRODUCTVARIANT:migration.source_variant_id", "PRODUCT:custom.fill_power"]);
    expect(setup.smartCollections).toEqual([
      {
        title: "Tents",
        handle: "tents",
        disjunctive: true,
        rules: [
          { column: "TAG", relation: "EQUALS", condition: "cat:camp-tents" },
          { column: "TAG", relation: "EQUALS", condition: "cat:sale-tents" },
        ],
      },
    ]);
    expect(setup.publish).toEqual({ channels: ["Online Store"], resolveBy: "publication name, at push time" });
  });
});
