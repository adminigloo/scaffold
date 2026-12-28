import { describe, expect, it } from "vitest";
import { detectPlatform } from "../detect.js";
import { slugify } from "../model.js";
import { bigcommerceReader, BIGCOMMERCE_SIGNATURE } from "../readers/bigcommerce.js";
import { magento2Reader, MAGENTO2_SIGNATURE } from "../readers/magento2.js";
import { CatalogBuilder, categoryMapTable, note, ReaderLog, scoreHeadings, toUploadTable } from "../readers/shared.js";
import type { SourceReader } from "../readers/types.js";
import { woocommerceReader, WOOCOMMERCE_SIGNATURE } from "../readers/woocommerce.js";
import { runReader } from "./reader-harness.js";

/**
 * A stand-in reader for a flat test format (one row per variant, grouped by
 * Handle), built only from the shared helpers. It proves the helpers and the
 * harness before the real readers land; the real ones replace it in their
 * own suites.
 */
const flatReader: SourceReader = {
  platform: "woocommerce",
  label: "Flat test format",
  settings: [],
  detect: (headers) => scoreHeadings(headers, ["Handle", "Title", "SKU", "Price"]),
  read(table) {
    const log = new ReaderLog();
    log.placed("Handle", ["product_key", "handle"]);
    log.placed("Title", ["title"]);
    log.placed("SKU", ["sku", "variant_key"]);
    log.placed("Price", ["price"]);
    log.placed("Size", ["option1_name", "option1_value"]);
    log.placed("Category", ["category_paths"]);
    log.notNeeded("Discontinued", "used to set discontinued rows aside");
    const col = (row: readonly string[], name: string) => row[table.headers.indexOf(name)] ?? "";
    const catalog = new CatalogBuilder();
    const paths = new Map<string, number[]>();
    const setAside: { line: number; reason: string }[] = [];
    table.rows.forEach((row, i) => {
      const line = table.lines[i]!;
      if (col(row, "Discontinued") === "yes") return void setAside.push({ line, reason: "discontinued" });
      const path = col(row, "Category").split("/").map((s) => s.trim()).filter(Boolean).join(" / ");
      if (path) paths.set(path, [...(paths.get(path) ?? []), line]);
      const size = col(row, "Size");
      catalog.add({
        values: {
          product_key: `woocommerce:${col(row, "Handle")}`,
          variant_key: col(row, "SKU") || "default",
          handle: slugify(col(row, "Handle")),
          title: col(row, "Title"),
          sku: col(row, "SKU"),
          price: col(row, "Price"),
          option1_name: size ? "Size" : "",
          option1_value: size,
          category_paths: path,
        },
        passThrough: { "Internal note": col(row, "Internal note") },
        line,
      });
    });
    return {
      platform: "woocommerce",
      catalog: catalog.table(),
      categoryMap: categoryMapTable(paths),
      notes: setAside.length ? [note("set_aside", `${setAside.length} discontinued row(s) set aside`, setAside.map((s) => s.line))] : [],
      cleanups: log.cleanups,
      setAside,
      columns: log.columns(table.headers),
    };
  },
};

const FLAT = [
  "Handle,Title,SKU,Price,Size,Category,Internal note,Discontinued",
  "basin-tent,Basin 2P Tent,SR-BASIN-S,289.000000,S,Camp/Tents,keep dry,",
  "basin-tent,Basin 2P Tent,SR-BASIN-M,299.00,M,Camp/Tents,,",
  "ridge-mug,Ridge Mug,SR-MUG,0,,Camp/Kitchen,,",
  "ridge-mug,Ridge Mug,SR-MUG,12.00,,Camp/Kitchen,,",
  "old-lantern,Old Lantern,SR-OLD,5.00,,,,yes",
].join("\n");

describe("the reader harness, on a stand-in reader", () => {
  it("holds the result to the contract and checks it with the Shopify target", async () => {
    const run = await runReader(flatReader, FLAT);
    expect(run.result.setAside).toEqual([{ line: 6, reason: "discontinued" }]);
    expect(run.result.columns.find((c) => c.column === "Internal note")).toEqual({ column: "Internal note", fate: "passed_through", as: "Internal note" });
    expect(run.result.categoryMap.rows).toEqual([
      ["Camp / Tents", "Tents", "Tents", "tents", "cat:camp-tents"],
      ["Camp / Kitchen", "Kitchen", "Kitchen", "kitchen", "cat:camp-kitchen"],
    ]);
    // Six decimals that are all zeros read as cents (intake 0.2).
    expect(run.check.rows[0]!.values["price"]).toBe(28900);
    // The mug's two rows are the same variant with the same SKU: caught, and the whole product waits.
    expect(run.issues("c10_variants_differ")).toHaveLength(1);
    expect(run.issues("c14_sku_unique")).toHaveLength(1);
    expect(run.issues("c12b_price_zero")[0]).toMatchObject({ severity: "warning" });
    expect(run.check.rows.map((r) => r.blocked)).toEqual([false, false, true, true]);
    // A store-specific column is a "keep it?" question, never silently dropped.
    expect(run.issues("unknown_column")[0]).toMatchObject({ column: "Internal note", severity: "warning" });
    expect(run.rowAt(3)).toMatchObject({ handle: "basin-tent", option1_value: "M" });
    expect(toUploadTable(run.result.catalog).lines).toEqual([2, 3, 4, 5]);
  });

  it("refuses a reader that drops a line or a column without saying so", async () => {
    const leaky: SourceReader = {
      ...flatReader,
      read(table) {
        const out = flatReader.read(table, {});
        return { ...out, setAside: [], columns: out.columns.slice(1) };
      },
    };
    await expect(runReader(leaky, FLAT)).rejects.toThrow();
  });

  it("a pass-through column named like a canonical key is renamed, not merged", () => {
    const builder = new CatalogBuilder();
    builder.add({ values: { product_key: "p", variant_key: "default" }, passThrough: { price: "9" }, line: 2 });
    const table = builder.table();
    expect(table.headers).toContain("price (source)");
    expect(table.rows[0]![table.headers.indexOf("price")]).toBe("");
    expect(CatalogBuilder.withFlags({ reader_flags: "mojibake" }, ["any_expanded", "mojibake"]).reader_flags).toBe("mojibake;any_expanded");
  });
});

describe("detectPlatform: sure at 0.8 with a clear lead, otherwise ask", () => {
  it("knows each platform's own heading row", () => {
    for (const [reader, signature] of [
      [magento2Reader, MAGENTO2_SIGNATURE],
      [woocommerceReader, WOOCOMMERCE_SIGNATURE],
      [bigcommerceReader, BIGCOMMERCE_SIGNATURE],
    ] as const) {
      const outcome = detectPlatform([...signature, "Something else"]);
      expect(outcome).toMatchObject({ kind: "sure", reader: { platform: reader.platform }, score: 1 });
    }
    // Case and surrounding spaces don't matter.
    expect(detectPlatform([" SKU ", "store_view_code", "Attribute_Set_Code", "product_type", "configurable_variations", "additional_attributes"]).kind).toBe("sure");
  });

  it("asks when no reader is sure, naming what's missing", () => {
    const outcome = detectPlatform(["sku", "store_view_code", "product_type", "name"]);
    expect(outcome.kind).toBe("ask");
    if (outcome.kind !== "ask") return;
    expect(outcome.best?.platform).toBe("magento2");
    expect(outcome.ranked[0]!.missing).toEqual(["attribute_set_code", "configurable_variations", "additional_attributes"]);
    expect(detectPlatform(["Colour", "Flavour"])).toMatchObject({ kind: "ask", best: null });
  });

  it("each v1 reader reads a heading row with no products into empty tables, every column given a fate", () => {
    for (const [reader, signature] of [
      [magento2Reader, MAGENTO2_SIGNATURE],
      [woocommerceReader, WOOCOMMERCE_SIGNATURE],
      [bigcommerceReader, BIGCOMMERCE_SIGNATURE],
    ] as const) {
      const table = { headers: [...signature], rows: [], lines: [], headerLine: 1, delimiter: "," } as const;
      const out = reader.read(table, {});
      expect(out.platform).toBe(reader.platform);
      expect(out.catalog.rows).toEqual([]);
      expect(out.setAside).toEqual([]);
      expect(out.columns.map((c) => c.column)).toEqual([...signature]);
    }
  });
});
