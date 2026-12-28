import { createPgliteDb } from "../../../testing/src/pglite.js";
import type { IntakeAiProvider } from "../ai.js";
import * as schema from "../schema.js";
import { defineIntakeTarget, type BatchFailure, type BatchInvariant, type IntakeTarget, type InvariantRow, type ReadyRow } from "../target.js";
import type { IntakeDb, RefCandidate } from "../types.js";

/**
 * Shared fixtures. Not a suite: vitest only collects *.test.ts.
 *
 * THE FAKE PROVIDER is a scripted model: each `complete` call runs `answer`
 * with the prompt it was sent, and every prompt is kept so a test can read
 * what the model was shown. No network, no SDK, no key — these tests never
 * call a real AI API.
 */

export interface FakeProvider extends IntakeAiProvider {
  readonly prompts: { system: string; user: string }[];
  calls(): number;
  /** Most calls in flight at once. */
  peak(): number;
}

export type FakeAnswer = string | { text: string; usage?: { inputTokens: number; outputTokens: number } };

export function fakeProvider(
  answer: (problem: ProblemSeen, call: number) => FakeAnswer | Promise<FakeAnswer>,
  options: { delayMs?: number; model?: string } = {},
): FakeProvider {
  const prompts: { system: string; user: string }[] = [];
  let calls = 0;
  let inFlight = 0;
  let peak = 0;
  return {
    model: options.model ?? "fake-model-1",
    prompts,
    calls: () => calls,
    peak: () => peak,
    async complete(prompt) {
      prompts.push({ ...prompt });
      calls += 1;
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      try {
        if (options.delayMs) await new Promise((r) => setTimeout(r, options.delayMs));
        const out = await answer(JSON.parse(prompt.user) as ProblemSeen, calls);
        return typeof out === "string" ? { text: out, usage: { inputTokens: 210, outputTokens: 40 } } : { text: out.text, usage: out.usage ?? { inputTokens: 210, outputTokens: 40 } };
      } finally {
        inFlight -= 1;
      }
    },
  };
}

/** The user message the engine sends, parsed. */
export interface ProblemSeen {
  import: string;
  problem: {
    kind: string;
    message: string;
    column?: string;
    field?: { key: string; label: string; type: string };
    value?: string;
    examples: string[];
    rowsAffected: number | string;
    personRejected?: string;
  };
  /** `line` is the file's line; `row` (the 0-based index) only when the fix itself names rows. */
  sampleRows: { row?: number; line?: number; cells: Record<string, string> }[];
  howToChoose?: string[];
  allowed: {
    kinds: string[];
    fields?: { key: string }[];
    choices?: { value: string; label: string; means?: string }[];
    records?: RefCandidate[];
    transforms?: { name: string }[];
    rows?: number[];
  };
  answerShapes: string[];
}

export const SUPPLIERS: readonly RefCandidate[] = [
  { id: "sup_1", label: "Basin Textiles" },
  { id: "sup_2", label: "Copperline Goods" },
  { id: "sup_3", label: "Juniper Supply" },
];

/** What the host's writer saw: a store keyed by tenant + row key (an upsert), and every call. */
export interface HostStore {
  readonly rows: Map<string, ReadyRow>;
  readonly calls: ReadyRow[][];
  fail?: Error | null;
  onCommit?: (() => Promise<void>) | null;
}

export function hostStore(): HostStore {
  return { rows: new Map(), calls: [], fail: null, onCommit: null };
}

/** Product stock: partial commits, a ref (the supplier), an enum, money, a date, a boolean. */
export function stockTarget(store: HostStore, overrides: { extras?: "keep" | "propose" | "ignore"; refLookups?: string[] } = {}): IntakeTarget {
  return defineIntakeTarget({
    key: "product_stock",
    label: "Product stock",
    commitMode: "partial",
    rowKey: "sku",
    extras: overrides.extras ?? "keep",
    fields: [
      { key: "sku", label: "SKU", type: "string", required: true, aliases: ["Item #", "Item code"] },
      {
        key: "supplier",
        label: "Supplier",
        type: "ref",
        required: true,
        resolveRef: async (raw) => {
          overrides.refLookups?.push(raw);
          return SUPPLIERS;
        },
      },
      { key: "price", label: "Price", type: "money", required: true },
      { key: "restock_on", label: "Restock date", type: "date" },
      {
        key: "grade",
        label: "Grade",
        type: "enum",
        enumValues: [
          { value: "premium", label: "Premium" },
          { value: "standard", label: "Standard" },
          { value: "clearance", label: "Clearance", aliases: ["clr"] },
        ],
      },
      { key: "active", label: "Active", type: "boolean" },
    ],
    async commit(rows, ctx) {
      store.calls.push([...rows]);
      if (store.onCommit) await store.onCommit();
      if (store.fail) throw store.fail;
      for (const row of rows) store.rows.set(`${ctx.tenantId}:${row.rowKey}`, row);
    },
  });
}

/**
 * The batch check the tests use: a product's rows may name at most three
 * different options between them (a fourth can't become a variant). A
 * product with a row whose own values failed is skipped: that row's problem
 * comes first.
 */
export function atMostThreeOptions(): BatchInvariant {
  return {
    key: "at_most_3_options",
    scope: "batch",
    label: "a product has at most 3 options",
    fields: ["product", "option"],
    check(rows) {
      const byProduct = new Map<string, InvariantRow[]>();
      for (const row of rows) {
        const product = String(row.values["product"] ?? "");
        byProduct.set(product, [...(byProduct.get(product) ?? []), row]);
      }
      const failures: BatchFailure[] = [];
      for (const [product, members] of byProduct) {
        if (members.some((r) => r.hasCellIssues)) continue;
        const names = [...new Set(members.map((r) => String(r.values["option"])))];
        if (names.length <= 3) continue;
        failures.push({ message: `${product}: ${names.length} options (${names.join(", ")}); a product has at most 3.`, rowIndexes: members.map((r) => r.rowIndex), group: product });
      }
      return failures;
    },
  };
}

/** Product options, one row per option value: all or nothing, at most three options per product. */
export function optionsTarget(store: HostStore): IntakeTarget {
  return defineIntakeTarget({
    key: "product_options",
    label: "Product options",
    commitMode: "atomic",
    rowKey: ["product", "position"],
    fields: [
      { key: "product", label: "Product", type: "string", required: true },
      { key: "position", label: "Position", type: "number", required: true },
      {
        key: "option",
        label: "Option",
        type: "enum",
        required: true,
        enumValues: [
          { value: "color", label: "Color", aliases: ["Colour"] },
          { value: "size", label: "Size" },
          { value: "material", label: "Material" },
          { value: "style", label: "Style" },
        ],
      },
      { key: "value", label: "Value", type: "string", required: true },
    ],
    invariants: [atMostThreeOptions()],
    async commit(rows, ctx) {
      store.calls.push([...rows]);
      for (const row of rows) store.rows.set(`${ctx.tenantId}:${row.rowKey}`, row);
    },
  });
}

/**
 * Product variants that go in whole: partial commits, but a product's rows
 * commit together (`commitTogether`), so one bad variant holds its siblings.
 */
export function variantsTarget(store: HostStore): IntakeTarget {
  return defineIntakeTarget({
    key: "product_variants",
    label: "Product variants",
    commitMode: "partial",
    rowKey: ["product", "variant"],
    commitTogether: { field: "product", noun: "product" },
    fields: [
      { key: "product", label: "Product", type: "string", required: true },
      { key: "variant", label: "Variant", type: "string", required: true },
      { key: "size", label: "Size", type: "string", transforms: ["collapse_whitespace", "to_upper"] },
      { key: "price", label: "Price", type: "money", required: true },
    ],
    async commit(rows, ctx) {
      store.calls.push([...rows]);
      for (const row of rows) store.rows.set(`${ctx.tenantId}:${row.rowKey}`, row);
    },
  });
}

let open: (() => Promise<void>)[] = [];

/** A fresh in-memory Postgres with this package's tables. */
export async function freshDb(): Promise<IntakeDb> {
  const t = await createPgliteDb({ schema: { ...schema }, logQueries: false });
  open.push(() => t.close());
  return t.db as unknown as IntakeDb;
}

export async function closeAll(): Promise<void> {
  const closing = open;
  open = [];
  for (const close of closing) await close();
}

/** CSV text from rows of cells (no quoting needed in these fixtures). */
export function csv(...rows: (string | number)[][]): string {
  return rows.map((r) => r.join(",")).join("\n") + "\n";
}

export const STOCK_HEADERS = ["SKU", "Supplier", "Price", "Restock date", "Grade", "Active"];
export const OPTION_HEADERS = ["Product", "Position", "Option", "Value"];
export const VARIANT_HEADERS = ["Product", "Variant", "Size", "Price"];

let tenantCounter = 0;
export function tenant(prefix = "co"): string {
  tenantCounter += 1;
  return `${prefix}_${tenantCounter}_${Math.random().toString(36).slice(2, 7)}`;
}
