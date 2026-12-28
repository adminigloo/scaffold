import { allowListFor, checkTable, type CheckRow } from "@adminigloo/intake/pure";
import { describe, expect, it } from "vitest";
import { gs1CheckDigitHolds, lostBarcodeDigits } from "../checks.js";
import { CATALOG_FIELDS, CATALOG_KEYS, NO_CATEGORY } from "../model.js";
import { catalogTarget, categoryMapTarget, taxonomyResolver, type TaxonomyNode } from "../target.js";

const ctx = { tenantId: "t", targetKey: "shopify.catalog", uploadId: null };
const commit = async () => undefined;

/** Canonical rows from partial values; every row gets the required basics unless it overrides them. */
function rows(...partials: Record<string, string>[]): { headers: string[]; rows: CheckRow[] } {
  return {
    headers: [...CATALOG_KEYS],
    rows: partials.map((p, i) => ({
      rowIndex: i,
      line: i + 2,
      raw: Object.fromEntries(CATALOG_KEYS.map((k) => [k, ({ product_key: `magento2:P${i}`, variant_key: "default", handle: `product-${i}`, title: "Trail Product", price: "10.00", weight: "1", ...p } as Record<string, string>)[k] ?? ""])),
    })),
  };
}

async function check(partials: Record<string, string>[], options: Parameters<typeof catalogTarget>[0] = { commit }) {
  const target = catalogTarget(options);
  const t = rows(...partials);
  return { target, result: await checkTable({ target, headers: t.headers, rows: t.rows, ctx }) };
}

const keys = (issues: readonly { context: { invariantKey?: string }; kind: string }[]) => issues.map((i) => i.context.invariantKey ?? i.kind).sort();

describe("the catalog target", () => {
  it("is the canonical model: every field, keyed by source ids, products committed whole", () => {
    const target = catalogTarget({ commit });
    expect(target.fields.map((f) => f.key)).toEqual(CATALOG_FIELDS.map((f) => f.key));
    expect(target.fields).toHaveLength(41);
    expect(target).toMatchObject({ key: "shopify.catalog", rowKey: ["product_key", "variant_key"], commitTogether: { field: "product_key", noun: "product" }, extras: "propose", fuzzyColumns: "suggest" });
    expect(target.invariants.every((i) => (i.fixTransforms ?? []).length === 0)).toBe(true);
  });

  it("a clean product passes, and its rows go in together", async () => {
    const { result } = await check([
      { product_key: "magento2:TENT", variant_key: "TENT-S", handle: "basin-tent", title: "Basin Tent", option1_name: "Color", option1_value: "Sage", price: "289.000000", weight: "2.1", weight_unit: "lb", requires_shipping: "yes" },
      { product_key: "magento2:TENT", variant_key: "TENT-M", handle: "basin-tent", title: "Basin Tent", option1_name: "Colour", option1_value: "Sand", price: "289.00", weight: "2.1", weight_unit: "lbs", requires_shipping: "yes" },
    ]);
    expect(result.issues).toEqual([]);
    expect(result.rows.map((r) => [r.values["price"], r.values["option1_name"], r.values["weight_unit"]])).toEqual([
      [28900, "Color", "lb"],
      [28900, "Color", "lb"],
    ]);
  });

  it("one broken variant holds the whole product, with no issue of its own on the siblings", async () => {
    const { result } = await check([
      { product_key: "magento2:TENT", variant_key: "A", handle: "tent", option1_name: "Size", option1_value: "S" },
      { product_key: "magento2:TENT", variant_key: "B", handle: "tent", option1_name: "Size", option1_value: "M", barcodes: "2.00123E+11" },
      { product_key: "magento2:MUG", handle: "mug" },
    ]);
    expect(keys(result.issues)).toEqual(["c15a_barcode_digits"]);
    expect(result.rows.map((r) => [r.blocked, r.heldBy])).toEqual([
      [true, [3]],
      [true, []],
      [false, []],
    ]);
  });

  it("status is a fixed list (no new value is ever suggested); option names are a vocabulary with close spellings held for a yes", async () => {
    const { target, result } = await check([{ status: "Out of season" }, { option1_name: "Colr", option1_value: "Sage" }, { option1_name: "Torso length", option1_value: "Tall" }]);
    const mapped = new Set(CATALOG_KEYS);
    const status = result.issues.find((i) => i.field === "status")!;
    expect(allowListFor(target, status, mapped)!.kinds).toEqual(["map_value", "cannot_fix"]);
    const close = result.issues.find((i) => i.rawValue === "Colr")!;
    expect(close).toMatchObject({ kind: "unknown_enum", context: { suggestion: { id: "Color" } } });
    const unknown = result.issues.find((i) => i.rawValue === "Torso length")!;
    expect(allowListFor(target, unknown, mapped)!.kinds).toEqual(["map_value", "new_enum_value", "cannot_fix"]);
    // A client's own option name is part of the list once added.
    const again = await check([{ option1_name: "Torso length", option1_value: "Tall" }], { commit, extraOptionNames: ["Torso length"] });
    expect(again.result.issues).toEqual([]);
  });

  it("the per-product and per-file checks", async () => {
    const { target, result } = await check([
      { product_key: "magento2:A", handle: "same-handle" },
      { product_key: "magento2:B", handle: "same-handle", sku: "DUP" },
      { product_key: "magento2:C", handle: "Bad Handle", sku: "DUP" },
      { product_key: "magento2:D", option1_name: "Color", option2_name: "Size", option3_name: "Fit", option1_value: "Sage", option2_value: "M", option3_value: "Tall", extra_axes: "Torso=Long" },
      { product_key: "magento2:E", option1_name: "Size", variant_key: "S" },
      { product_key: "magento2:F", price: "0", compare_at_price: "0.00", inventory_qty: "2.5", weight: "" },
    ]);
    expect(keys(result.issues)).toEqual([
      "c12b_price_zero",
      "c13_compare_at_above_price",
      "c14_sku_unique",
      "c16b_weight_present",
      "c17_quantity_whole",
      "c3_handle",
      "c4_handle_unique",
      "c7_at_most_3_options",
      "c9_option_values_present",
    ]);
    // None of these is ever sent to the AI: the target declares no fixes for its checks.
    for (const issue of result.issues.filter((i) => i.kind === "invariant_violation")) expect(allowListFor(target, issue, new Set(CATALOG_KEYS))).toBeNull();
    expect(result.issues.find((i) => i.context.invariantKey === "c7_at_most_3_options")!.message).toBe("1 product varies by Color, Size, Fit, Torso: Shopify takes at most 3 options. Split it by one option, or drop one.");
  });

  it("duplicate SKUs can be a warning instead (a setting), and C26 runs only with the map's state", async () => {
    const twoSkus: Record<string, string>[] = [{ sku: "DUP" }, { sku: "DUP", product_key: "magento2:Z", handle: "z" }];
    const warned = await check(twoSkus, { commit, duplicateSku: "warning" });
    expect(warned.result.issues.find((i) => i.context.invariantKey === "c14_sku_unique")).toMatchObject({ severity: "warning" });
    const paths = [{ category_paths: "Camp / Tents|Sale" }];
    expect(keys((await check(paths)).result.issues)).not.toContain("c26_categories_settled");
    const held = await check(paths, { commit, categorySettled: (p) => p === "Camp / Tents" });
    expect(held.result.issues.find((i) => i.context.invariantKey === "c26_categories_settled")!.message).toContain('"Sale"');
  });

  it("barcodes: lost digits block; a wrong check digit only warns", () => {
    expect(lostBarcodeDigits("2.00123E+11")).toContain("E-notation");
    expect(lostBarcodeDigits("12345678901")).toContain("leading zero");
    expect(lostBarcodeDigits("200123456788")).toBeNull();
    expect(gs1CheckDigitHolds("200123456788")).toBe(true);
    expect(gs1CheckDigitHolds("200123456786")).toBe(false);
    expect(gs1CheckDigitHolds("96385074")).toBe(true);
  });
});

describe("the category map", () => {
  const TAXONOMY: TaxonomyNode[] = [
    { id: "gid://shopify/TaxonomyCategory/t-1", breadcrumb: "Sporting Goods > Camping > Tents", name: "Tents" },
    { id: "gid://shopify/TaxonomyCategory/t-2", breadcrumb: "Sporting Goods > Camping > Sleeping Bags", name: "Sleeping Bags" },
    { id: "gid://shopify/TaxonomyCategory/t-3", breadcrumb: "Home > Kitchen > Mugs", name: "Mugs" },
  ];

  it("searches by the leaf, and always offers 'no category'", async () => {
    const resolve = taxonomyResolver(TAXONOMY);
    const tents = await resolve("Camp / Tents");
    expect(tents[0]).toEqual({ id: "gid://shopify/TaxonomyCategory/t-1", label: "Tents" });
    expect(tents.at(-1)).toEqual(NO_CATEGORY);
    expect(await resolve("Sale")).toEqual([NO_CATEGORY]);
  });

  it("an exact leaf settles; a close one waits for a person; 'none' is an honest answer", async () => {
    const target = categoryMapTarget({ commit, taxonomy: TAXONOMY });
    const headers = ["source_path", "leaf", "taxonomy_category", "collection_handle", "tag"];
    const table: CheckRow[] = [
      ["Camp / Tents", "Tents", "Tents", "tents", "cat:camp-tents"],
      ["Camp / Mug", "Mug", "Mug", "mug", "cat:camp-mug"],
      ["Sale", "Sale", "Sale", "sale", "cat:sale"],
    ].map((cells, i) => ({ rowIndex: i, line: i + 2, raw: Object.fromEntries(headers.map((h, c) => [h, cells[c]!])) }));
    const result = await checkTable({ target, headers, rows: table, ctx: { ...ctx, targetKey: target.key } });
    expect(result.rows[0]!.values["taxonomy_category"]).toBe("gid://shopify/TaxonomyCategory/t-1");
    expect(result.issues.find((i) => i.rawValue === "Mug")).toMatchObject({ kind: "unknown_ref", context: { suggestion: { id: "gid://shopify/TaxonomyCategory/t-3" } } });
    const sale = result.issues.find((i) => i.rawValue === "Sale")!;
    expect(allowListFor(target, sale, new Set(headers))!.refs).toEqual([NO_CATEGORY]);
  });
});
