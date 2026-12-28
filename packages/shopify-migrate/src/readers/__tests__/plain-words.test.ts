import { readdirSync, readFileSync } from "node:fs";
import { checkTable, type CheckRow } from "@adminigloo/intake/pure";
import { describe, expect, it } from "vitest";
import { runReader } from "../../__tests__/reader-harness.js";
import { CATALOG_KEYS } from "../../model.js";
import { catalogTarget } from "../../target.js";
import { plural, verb } from "../../words.js";
import { bigcommerceReader } from "../bigcommerce.js";
import { magento2Reader } from "../magento2.js";
import type { SourceReader } from "../types.js";
import { woocommerceReader } from "../woocommerce.js";

/**
 * PLAIN WORDS (0.1.2): every note, set-aside reason and issue message a
 * store owner reads counts in words — "1 row", "3 rows", "1 variant has" —
 * never "3 row(s)". The studio's import demo had to rewrite them on the
 * way to the page (`plainPlurals`); this holds the package to it instead.
 *
 * Swept over every committed fixture, each read twice: with no answers (the
 * most notes, since every unanswered question says so) and with the answers
 * the readers' own tests give.
 */

const READERS: Readonly<Record<string, SourceReader>> = { bigcommerce: bigcommerceReader, magento: magento2Reader, woocommerce: woocommerceReader };

const ANSWERS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  bigcommerce: { weight_unit: "lb", retail_as_compare_at: "yes", brand_names: "7, Sego Ridge" },
  magento: { media_base_url: "https://shop.segoridge.example/media/catalog/product", weight_unit: "lbs", websites: "base" },
  woocommerce: { vendor: "Sego Ridge" },
};

const fixturesDir = new URL("./fixtures/", import.meta.url);
const FIXTURES = Object.keys(READERS).flatMap((platform) =>
  readdirSync(new URL(`${platform}/`, fixturesDir))
    .filter((file) => file.endsWith(".csv"))
    .map((file) => ({ platform, file, text: readFileSync(new URL(`${platform}/${file}`, fixturesDir), "utf8") })),
);

/** "row(s)", "product(s)": a machine's plural. WooCommerce's own "Attribute 1 value(s)" heading is a real column name, so it's allowed. */
const MACHINE_PLURAL = /\w\(s\)/;
const withoutWooHeadings = (text: string) => text.replace(/Attribute \d+ value\(s\)/g, "");

describe("plain words in everything a reader or check says", () => {
  it("there are fixtures for every reader", () => {
    expect(new Set(FIXTURES.map((f) => f.platform))).toEqual(new Set(Object.keys(READERS)));
  });

  for (const { platform, file, text } of FIXTURES) {
    for (const [answered, settings] of [
      ["no answers", {}],
      ["answered", ANSWERS[platform]!],
    ] as const) {
      it(`${platform}/${file} (${answered}): no "(s)" in notes, set-aside reasons or issues`, async () => {
        const run = await runReader(READERS[platform]!, text, { settings });
        const said = [
          ...run.result.notes.map((n) => `note ${n.kind}: ${n.text}`),
          ...run.result.setAside.map((s) => `set aside (line ${s.line}): ${s.reason}`),
          ...run.check.issues.flatMap((i) => [`issue ${i.kind}: ${i.message}`, `guidance ${i.kind}: ${i.guidance}`]),
        ];
        expect(said.length, "the sweep read something").toBeGreaterThan(0);
        expect(said.filter((line) => MACHINE_PLURAL.test(withoutWooHeadings(line)))).toEqual([]);
      });
    }
  }

  it("every set-aside row carries a stable kind, so a screen groups them without trimming the sentence", async () => {
    for (const { platform, text } of FIXTURES) {
      const run = await runReader(READERS[platform]!, text, { settings: ANSWERS[platform]! });
      for (const row of run.result.setAside) expect(row.kind, `${platform} line ${row.line}: ${row.reason}`).toMatch(/^[a-z][a-z_]*$/);
    }
  });
});

describe("counted words agree with the count", () => {
  it("plural and verb", () => {
    expect(plural(1, "row")).toBe("1 row");
    expect(plural(0, "row")).toBe("0 rows");
    expect(plural(3, "hidden product")).toBe("3 hidden products");
    expect(plural(2, "category", "categories")).toBe("2 categories");
    expect(verb(1, "has", "have")).toBe("has");
    expect(verb(2, "has", "have")).toBe("have");
  });

  const ctx = { tenantId: "t", targetKey: "shopify.catalog", uploadId: null };
  const check = async (...partials: Record<string, string>[]) => {
    const target = catalogTarget({ commit: async () => undefined });
    const rows: CheckRow[] = partials.map((p, i) => ({
      rowIndex: i,
      line: i + 2,
      raw: Object.fromEntries(
        CATALOG_KEYS.map((k) => [k, ({ product_key: `magento2:P${i}`, variant_key: `V${i}`, handle: `product-${i}`, title: "Trail Product", price: "10.00", weight: "1", ...p } as Record<string, string>)[k] ?? ""]),
      ),
    }));
    return (await checkTable({ target, headers: [...CATALOG_KEYS], rows, ctx })).issues;
  };
  const message = (issues: Awaited<ReturnType<typeof check>>, key: string) => issues.find((i) => i.context.invariantKey === key)?.message;

  it("one variant missing an option value: '1 variant has … (line 3)'; two: '2 variants have … (lines 3, 4)'", async () => {
    const tent = { product_key: "magento2:TENT", handle: "tent", option1_name: "Size" };
    const one = await check({ ...tent, variant_key: "S", option1_value: "S" }, { ...tent, variant_key: "M" });
    expect(message(one, "c9_option_values_present")).toBe("magento2:TENT: 1 variant has no value for one of its options (line 3)");
    const two = await check({ ...tent, variant_key: "S", option1_value: "S" }, { ...tent, variant_key: "M" }, { ...tent, variant_key: "L" });
    expect(message(two, "c9_option_values_present")).toBe("magento2:TENT: 2 variants have no value for one of its options (lines 3, 4)");
  });

  it("more than three options: '1 product varies … Split it'; '2 products vary … Split each'", async () => {
    const extra = { option1_name: "Color", option1_value: "Sage", option2_name: "Size", option2_value: "M", option3_name: "Fit", option3_value: "Tall", extra_axes: "Torso=Long" };
    const one = await check({ ...extra, product_key: "magento2:A", handle: "a" });
    expect(message(one, "c7_at_most_3_options")).toBe("1 product varies by Color, Size, Fit, Torso: Shopify takes at most 3 options. Split it by one option, or drop one.");
    const two = await check({ ...extra, product_key: "magento2:A", handle: "a" }, { ...extra, product_key: "magento2:B", handle: "b" });
    expect(message(two, "c7_at_most_3_options")).toBe("2 products vary by Color, Size, Fit, Torso: Shopify takes at most 3 options. Split each by one option, or drop one.");
  });
});
