import type { BatchFailure, BatchInvariant, IntakeInvariant, InvariantRow, RowInvariant, RowValues } from "@adminigloo/intake/pure";
import { splitList, type ReaderFlag } from "./model.js";
import { plural, verb } from "./words.js";

/**
 * THE SHOPIFY CHECKS (spec section 4), as intake invariants: code only, run
 * before any AI, and none of them declares a fix, so none is ever sent to a
 * model. Their messages say what to change in the file. "Per product" checks
 * group by `product_key`; the target's `commitTogether` then holds every row
 * of a product with any blocking problem.
 *
 * Not here, because they need a live shop: a handle another product in the
 * shop already uses (C5), a SKU clash with the shop, and whether each image
 * can be fetched (C22). They come with the push worker.
 */

export interface CatalogCheckOptions {
  /** C14: a SKU used twice in the file. Default "blocking" (owner question 1). */
  readonly duplicateSku?: "blocking" | "warning";
  /**
   * C26: whether a category path is settled in the category map (an exact
   * or alias match, or a suggestion a person accepted). The host looks the
   * map up before the check; without it, C26 doesn't run.
   */
  readonly categorySettled?: (path: string) => boolean;
}

const text = (v: RowValues[string] | undefined): string => (v === null || v === undefined ? "" : String(v).trim());
const has = (v: RowValues[string] | undefined): boolean => text(v) !== "";

function row(key: string, label: string, fields: readonly string[], check: RowInvariant["check"], severity: "row_blocking" | "warning" = "row_blocking"): RowInvariant {
  return { key, scope: "row", label, fields, severity, check };
}

/** Rows by product, in file order. */
function byProduct(rows: readonly InvariantRow[]): Map<string, InvariantRow[]> {
  const groups = new Map<string, InvariantRow[]>();
  for (const r of rows) {
    const key = text(r.values["product_key"]);
    if (key === "") continue;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return groups;
}

/** A per-product batch check: `fail` returns the message for a product, or null. Products with a row whose own values failed are skipped. */
function perProduct(
  key: string,
  label: string,
  fields: readonly string[],
  fail: (rows: readonly InvariantRow[], product: string) => string | null,
  severity: "batch_blocking" | "warning" = "batch_blocking",
): BatchInvariant {
  return {
    key,
    scope: "batch",
    label,
    fields: ["product_key", ...fields],
    severity,
    check(rows) {
      const out: BatchFailure[] = [];
      for (const [product, members] of byProduct(rows)) {
        if (members.some((r) => r.hasCellIssues)) continue;
        const message = fail(members, product);
        if (message) out.push({ message: `${product}: ${message}`, rowIndexes: members.map((r) => r.rowIndex), group: product });
      }
      return out;
    },
  };
}

const OPTION_NUMBERS = [1, 2, 3] as const;
const optionNames = (v: RowValues) => OPTION_NUMBERS.map((n) => text(v[`option${n}_name`]));

/** Fields a product's rows must agree on (C6). */
const PRODUCT_LEVEL = ["handle", "title", "description_html", "vendor", "product_type", "category_paths", "tags", "status", "seo_title", "seo_description", "images", "option1_name", "option2_name", "option3_name"];

const HANDLE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The GS1 check digit of a numeric code (the last digit), or false when it doesn't hold. */
export function gs1CheckDigitHolds(code: string): boolean {
  const digits = code.split("").map(Number);
  const body = digits.slice(0, -1).reverse();
  const sum = body.reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === digits[digits.length - 1];
}

/** Why a barcode's digits were lost, or null: a spreadsheet wrote it in E-notation or dropped a leading zero. */
export function lostBarcodeDigits(code: string): string | null {
  if (/^\d+(?:[.,]\d+)?[eE][+-]?\d+$/.test(code)) return "was written as a number in E-notation, so digits are gone";
  if (/^\d+[.,]\d+$/.test(code)) return "has a decimal point, so it was saved as a number";
  if (/^\d+$/.test(code) && (code.length === 7 || code.length === 11)) return `has ${code.length} digits, one short of a standard code: a leading zero was probably dropped`;
  return null;
}

function flagged(flag: ReaderFlag | readonly ReaderFlag[], key: string, label: string, words: string): RowInvariant {
  const wanted = typeof flag === "string" ? [flag] : flag;
  return row(key, label, ["reader_flags"], (v) => (splitList(v["reader_flags"], ";").some((x) => (wanted as readonly string[]).includes(x)) ? words : null), "warning");
}

/** Every check for the catalog target, in the spec's order. */
export function catalogChecks(options: CatalogCheckOptions = {}): IntakeInvariant[] {
  const checks: IntakeInvariant[] = [
    row("c2_title_length", "the title is at most 255 characters", ["title"], (v) => (text(v["title"]).length > 255 ? `the title is ${text(v["title"]).length} characters` : null)),
    row("c3_handle", "the URL handle uses lowercase letters, digits and hyphens", ["handle"], (v) => {
      const handle = text(v["handle"]);
      if (handle.length > 255) return `the handle is ${handle.length} characters`;
      return HANDLE.test(handle) ? null : `"${handle}" isn't a handle (use lowercase letters, digits and single hyphens)`;
    }),
    {
      key: "c4_handle_unique",
      scope: "batch",
      label: "each product has its own URL handle",
      fields: ["product_key", "handle"],
      check(rows) {
        const byHandle = new Map<string, InvariantRow[]>();
        for (const r of rows) {
          const handle = text(r.values["handle"]);
          if (handle !== "") byHandle.set(handle, [...(byHandle.get(handle) ?? []), r]);
        }
        const out: BatchFailure[] = [];
        for (const [handle, members] of byHandle) {
          const products = [...new Set(members.map((r) => text(r.values["product_key"])))];
          if (products.length < 2) continue;
          out.push({ message: `${products.length} products use the handle "${handle}" (${products.join(", ")}). Give each its own.`, rowIndexes: members.map((r) => r.rowIndex), group: handle });
        }
        return out;
      },
    },
    perProduct(
      "c6_product_fields_agree",
      "a product's rows agree on its product fields",
      PRODUCT_LEVEL,
      (rows) => {
        const differ = PRODUCT_LEVEL.filter((k) => new Set(rows.map((r) => text(r.values[k]))).size > 1);
        return differ.length ? `its rows differ on ${differ.join(", ")}; the first row's values are used` : null;
      },
      "warning",
    ),
    {
      key: "c7_at_most_3_options",
      scope: "batch",
      label: "a product has at most 3 options",
      fields: ["product_key", "extra_axes", "option1_name", "option2_name", "option3_name"],
      check(rows) {
        // Grouped by the options past the third, so every product with the
        // same extra options is one decision ("split by Torso, or drop one
        // option"). The group leaves out the first three names on purpose: a
        // name that failed its own check (an unknown option name) reads as
        // empty here, and the group mustn't change when that name is fixed.
        const byExtra = new Map<string, InvariantRow[]>();
        for (const members of byProduct(rows).values()) {
          const extra = [...new Set(members.flatMap((r) => splitList(r.values["extra_axes"], "|").map((pair) => pair.split("=")[0]!.trim())))];
          if (extra.length === 0) continue;
          const key = extra.join(", ");
          byExtra.set(key, [...(byExtra.get(key) ?? []), ...members]);
        }
        return [...byExtra].map(([extra, members]) => {
          const named = optionNames(members[0]!.values).filter(Boolean);
          const shape = [...named, ...extra.split(", ")].join(", ");
          const products = new Set(members.map((r) => text(r.values["product_key"]))).size;
          return {
            message: `${plural(products, "product")} ${verb(products, "varies", "vary")} by ${shape}${named.length < 3 ? " and an option whose name needs a fix" : ""}: Shopify takes at most 3 options. ${verb(products, "Split it", "Split each")} by one option, or drop one.`,
            rowIndexes: members.map((r) => r.rowIndex),
            group: extra,
          };
        });
      },
    },
    perProduct("c8_option_names_unique", "option names are unique within a product", ["option1_name", "option2_name", "option3_name"], (rows) => {
      const names = optionNames(rows[0]!.values).filter(Boolean).map((n) => n.toLowerCase());
      return new Set(names).size < names.length ? "two of its options have the same name" : null;
    }),
    perProduct("c9_option_values_present", "every variant has a value for each option", ["option1_name", "option2_name", "option3_name", "option1_value", "option2_value", "option3_value"], (rows) => {
      const names = optionNames(rows[0]!.values);
      const missing = rows.filter((r) => OPTION_NUMBERS.some((n, i) => names[i] !== "" && !has(r.values[`option${n}_value`])));
      return missing.length ? `${plural(missing.length, "variant")} ${verb(missing.length, "has", "have")} no value for one of its options (${verb(missing.length, "line", "lines")} ${missing.map((r) => r.line).join(", ")})` : null;
    }),
    perProduct("c10_variants_differ", "no two variants of a product have the same option values", ["option1_value", "option2_value", "option3_value", "extra_axes"], (rows) => {
      const seen = new Map<string, number>();
      for (const r of rows) {
        // Options past the third count too: variants that differ only there aren't duplicates (C7 holds them instead).
        const combo = [...OPTION_NUMBERS.map((n) => text(r.values[`option${n}_value`]).toLowerCase()), text(r.values["extra_axes"]).toLowerCase()].join("\u001f");
        const first = seen.get(combo);
        if (first !== undefined) return `lines ${first} and ${r.line} are the same variant (same option values)`;
        seen.set(combo, r.line);
      }
      return null;
    }),
    perProduct("c11_variant_limit", "a product has at most 2,048 variants", [], (rows) => (rows.length > 2048 ? `it has ${rows.length} variants` : null)),
    row("c12_price_not_negative", "the price is 0 or more", ["price"], (v) => (typeof v["price"] === "number" && v["price"] < 0 ? "the price is below zero" : null)),
    row("c12b_price_zero", "a price of 0 is on purpose", ["price"], (v) => (v["price"] === 0 ? "the price is 0 (Shopify accepts it; make sure it's meant)" : null), "warning"),
    row("c13_compare_at_above_price", "the compare-at price is above the price", ["price", "compare_at_price"], (v) =>
      typeof v["compare_at_price"] === "number" && typeof v["price"] === "number" && v["compare_at_price"] <= v["price"]
        ? "the compare-at price isn't above the price, so Shopify shows no sale (it's passed through as it is)"
        : null,
      "warning",
    ),
    row("c13b_sale_below_price", "the sale price is below the price", ["price", "sale_price"], (v) =>
      typeof v["sale_price"] === "number" && typeof v["price"] === "number" && v["sale_price"] >= v["price"] ? "the sale price isn't below the price, so the sale is ignored" : null,
      "warning",
    ),
    {
      key: "c14_sku_unique",
      scope: "batch",
      label: "each SKU is used once in the file",
      fields: ["sku"],
      severity: options.duplicateSku === "warning" ? "warning" : "batch_blocking",
      check(rows) {
        const bySku = new Map<string, InvariantRow[]>();
        for (const r of rows) {
          const sku = text(r.values["sku"]);
          if (sku !== "") bySku.set(sku, [...(bySku.get(sku) ?? []), r]);
        }
        return [...bySku]
          .filter(([, members]) => members.length > 1)
          .map(([sku, members]) => ({ message: `The SKU "${sku}" is on ${members.length} rows (lines ${members.map((r) => r.line).join(", ")}).`, rowIndexes: members.map((r) => r.rowIndex), group: sku }));
      },
    },
    row("c15a_barcode_digits", "barcodes kept every digit", ["barcodes"], (v) => {
      for (const code of splitList(v["barcodes"], "|")) {
        const lost = lostBarcodeDigits(code);
        if (lost) return `the barcode "${code}" ${lost}. Export the file again and don't open it in a spreadsheet first`;
      }
      return null;
    }),
    row("c15b_barcode_check_digit", "barcodes have a valid check digit", ["barcodes"], (v) => {
      const bad = splitList(v["barcodes"], "|").filter((c) => /^\d+$/.test(c) && [8, 12, 13, 14].includes(c.length) && !gs1CheckDigitHolds(c));
      return bad.length ? `the check digit of ${bad.map((c) => `"${c}"`).join(", ")} doesn't hold (fine for an internal code)` : null;
    }, "warning"),
    row("c16_weight_not_negative", "the weight is 0 or more", ["weight"], (v) => (typeof v["weight"] === "number" && v["weight"] < 0 ? "the weight is below zero" : null)),
    row("c16b_weight_present", "a product that ships has a weight", ["weight", "requires_shipping"], (v) => (v["requires_shipping"] !== false && v["weight"] === null ? "it ships but has no weight, so shipping rates by weight can't work" : null), "warning"),
    row("c17_quantity_whole", "the inventory quantity is a whole number", ["inventory_qty"], (v) => (typeof v["inventory_qty"] === "number" && !Number.isInteger(v["inventory_qty"]) ? "the quantity isn't a whole number" : null)),
    row("c17b_quantity_untracked", "a quantity is given only when inventory is tracked", ["inventory_qty", "track_inventory"], (v) => (typeof v["inventory_qty"] === "number" && v["track_inventory"] === false ? "it has a quantity but inventory isn't tracked, so the quantity is ignored" : null), "warning"),
    row("c19_tags", "at most 250 tags, each at most 255 characters", ["tags"], (v) => {
      const tags = splitList(v["tags"], ",");
      if (tags.length > 250) return `it has ${tags.length} tags`;
      const long = tags.find((t) => t.length > 255);
      return long ? `the tag "${long.slice(0, 40)}..." is ${long.length} characters` : null;
    }),
    row("c20_seo_lengths", "SEO title at most 70, description at most 320", ["seo_title", "seo_description"], (v) => {
      const t = text(v["seo_title"]).length;
      const d = text(v["seo_description"]).length;
      return t > 70 || d > 320 ? `${t > 70 ? `the SEO title is ${t} characters` : ""}${t > 70 && d > 320 ? " and " : ""}${d > 320 ? `the SEO description is ${d} characters` : ""}; search results cut it short` : null;
    }, "warning"),
    row("c21_images", "images are public https links", ["images"], (v) => {
      const images = splitList(v["images"], "|");
      if (images.length > 250) return `it has ${images.length} images; Shopify keeps 250`;
      const bad = images.find((u) => !/^https:\/\/[^/\s]+\//i.test(u));
      if (bad) return `"${bad.slice(0, 80)}" isn't an absolute https link`;
      const signed = images.find((u) => /[?&](X-Amz-Signature|Expires)=/i.test(u));
      return signed ? `"${signed.slice(0, 80)}" is a signed link that expires` : null;
    }, "warning"),
    flagged("content_removed", "c24_content_removed", "the reader removed markup or shortcodes", "the reader removed scripts, page-builder markup or shortcodes from the description; check it reads well"),
    flagged("mojibake", "c25_mojibake", "the text is readable", "some text has broken characters the reader couldn't repair"),
    flagged(["unsplittable_attributes", "unknown_category_id"], "c30_packed_cell", "the reader could read every packed cell", "the reader couldn't split a packed cell (kept whole), or a category id isn't in the list"),
    flagged("any_expanded", "c31_any_expanded", "no variation means \"any value\"", "a variation meant \"any value\"; it was expanded to one variant per value"),
    flagged("orphan_hidden_single", "c33_orphan_hidden_single", "a hidden product belongs to a product", "a product hidden from the catalog belongs to no parent; it's brought in as unlisted"),
  ];
  if (options.categorySettled) {
    const settled = options.categorySettled;
    checks.push(
      perProduct("c26_categories_settled", "every category path is settled in the category map", ["category_paths"], (rows) => {
        const open = splitList(rows[0]!.values["category_paths"], "|").filter((p) => !settled(p));
        return open.length ? `its categories ${open.map((p) => `"${p}"`).join(", ")} aren't settled in the category map yet` : null;
      }),
    );
  }
  return checks;
}
