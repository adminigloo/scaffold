import { describe, expect, it } from "vitest";
import { checkTable, describeProposal, mapColumns, type CheckRow } from "../check.js";
import { parseCsv } from "../csv.js";
import { defineIntakeTarget } from "../target.js";
import { atMostThreeOptions, hostStore, optionsTarget, stockTarget } from "./fixtures.js";

const ctx = { tenantId: "t1", targetKey: "product_stock", uploadId: null };

function rowsOf(text: string): { headers: string[]; rows: CheckRow[] } {
  const table = parseCsv(text);
  return {
    headers: [...table.headers],
    rows: table.rows.map((cells, rowIndex) => ({
      rowIndex,
      line: table.lines[rowIndex]!,
      raw: Object.fromEntries(table.headers.map((h, i) => [h, cells[i] ?? ""])),
    })),
  };
}

describe("defineIntakeTarget refuses a broken description", () => {
  const base = { key: "t", label: "T", commitMode: "partial" as const, commit: async () => undefined };
  it("names what's wrong", () => {
    expect(() => defineIntakeTarget({ ...base, fields: [{ key: "x", label: "X", type: "enum" }] })).toThrow(/enumValues/);
    expect(() => defineIntakeTarget({ ...base, fields: [{ key: "x", label: "X", type: "ref" }] })).toThrow(/resolveRef/);
    expect(() => defineIntakeTarget({ ...base, rowKey: "nope", fields: [{ key: "x", label: "X", type: "string" }] })).toThrow(/rowKey/);
    expect(() =>
      defineIntakeTarget({ ...base, fields: [{ key: "x", label: "X", type: "string", transforms: ["run_sql" as never] }] }),
    ).toThrow(/built-in/);
    expect(() =>
      defineIntakeTarget({
        ...base,
        fields: [
          { key: "x", label: "X", type: "string" },
          { key: "x", label: "Y", type: "string" },
        ],
      }),
    ).toThrow(/two fields/);
  });

  it("treats key fields as required", () => {
    const t = defineIntakeTarget({ ...base, rowKey: "x", fields: [{ key: "x", label: "X", type: "string" }] });
    expect(t.fields[0]!.required).toBe(true);
  });
});

describe("mapColumns: one column per field, the surest keeps it", () => {
  const target = stockTarget(hostStore());
  it("maps by label, key and alias, and leaves the loser of a tie unmapped", () => {
    const columns = mapColumns(target, ["Item #", "supplier", "Price", "Price ", "Notes"]);
    expect(columns.map((c) => [c.column, c.field, c.method])).toEqual([
      ["Item #", "sku", "alias"],
      ["supplier", "supplier", "exact"],
      ["Price", "price", "exact"],
      ["Price ", null, "unresolved"],
      ["Notes", null, "unresolved"],
    ]);
    expect(columns[3]!.nearest).toEqual({ field: "price", score: 1 });
    expect(columns[4]!.extrasKey).toBe("Notes");
  });

  it("a learned rule maps a heading the ladder can't", () => {
    const columns = mapColumns(target, ["Selling at"], [{ kind: "column_alias", field: "", fromNormalized: "sellingat", to: "price" }]);
    expect(columns[0]).toMatchObject({ field: "price", method: "learned", confidence: 1 });
  });
});

describe("checkTable: every failure grouped by its signature", () => {
  it("a thousand rows with the same unknown value are ONE issue group", async () => {
    const lines = ["SKU,Supplier,Price,Grade"];
    for (let i = 0; i < 1000; i += 1) lines.push(`SKU-${i},Basin Textiles,10.00,Deluxe`);
    const { headers, rows } = rowsOf(lines.join("\n"));
    const lookups: string[] = [];
    const result = await checkTable({ target: stockTarget(hostStore(), { refLookups: lookups }), headers, rows, ctx });
    const enums = result.issues.filter((i) => i.kind === "unknown_enum");
    expect(enums).toHaveLength(1);
    expect(enums[0]!.rowIndexes).toHaveLength(1000);
    expect(enums[0]!.message).toContain('"Deluxe"');
    expect(enums[0]!.guidance).toContain("Premium, Standard, Clearance");
    expect(result.rows.every((r) => r.blocked)).toBe(true);
    // The host's lookup ran once for the one distinct supplier, not a thousand times.
    expect(lookups).toEqual(["Basin Textiles"]);
  });

  it("dates written one way are one group, whatever the digits", async () => {
    const { headers, rows } = rowsOf(
      "SKU,Supplier,Price,Restock date\nA,Basin Textiles,1,12/31/2024\nB,Basin Textiles,1,1/5/2024\nC,Basin Textiles,1,2024-02-01\nD,Basin Textiles,1,Jan 5 2024\n",
    );
    const result = await checkTable({ target: stockTarget(hostStore()), headers, rows, ctx });
    const bad = result.issues.filter((i) => i.kind === "invalid_type");
    expect(bad).toHaveLength(2);
    expect(bad.find((i) => i.rowIndexes.length === 2)!.context.examples).toEqual(["12/31/2024", "1/5/2024"]);
    expect(result.rows[2]!.values["restock_on"]).toBe("2024-02-01");
  });

  it("checks every type, resolves refs and aliases, and records extras", async () => {
    const { headers, rows } = rowsOf('Item #,Supplier,Price,Restock date,Grade,Active,Notes\nA,copperline goods,"$1,234",,clr,yes,call first\n');
    const result = await checkTable({ target: stockTarget(hostStore()), headers, rows, ctx });
    expect(result.issues).toEqual([]);
    expect(result.rows[0]).toMatchObject({
      rowKey: "A",
      blocked: false,
      values: { sku: "A", supplier: "sup_2", price: 123400, grade: "clearance", active: true, restock_on: null },
      extras: { Notes: "call first" },
    });
  });

  it("a required field with no column blocks the whole file; an empty required cell blocks its row", async () => {
    const { headers, rows } = rowsOf("SKU,Price\nA,1\nB,\n");
    const result = await checkTable({ target: stockTarget(hostStore()), headers, rows, ctx });
    const column = result.issues.find((i) => i.kind === "missing_required" && i.scope === "column");
    expect(column).toMatchObject({ field: "supplier", severity: "batch_blocking", rowIndexes: [] });
    const cell = result.issues.find((i) => i.kind === "missing_required" && i.scope === "cell");
    expect(cell).toMatchObject({ field: "price", rowIndexes: [1] });
    expect(result.rows.every((r) => r.blocked)).toBe(true);
  });

  it("duplicate keys block every copy", async () => {
    const { headers, rows } = rowsOf("SKU,Supplier,Price\nA,Basin Textiles,1\nA,Basin Textiles,2\nB,Basin Textiles,3\n");
    const result = await checkTable({ target: stockTarget(hostStore()), headers, rows, ctx });
    const dup = result.issues.find((i) => i.kind === "duplicate_key")!;
    expect(dup.rowIndexes).toEqual([0, 1]);
    expect(dup.guidance).toContain("rows 2, 3");
    expect(result.rows.map((r) => r.blocked)).toEqual([true, true, false]);
  });

  it("unknown columns: kept, raised, or dropped, as the target says", async () => {
    const text = "SKU,Supplier,Price,Restock date,Grade,Active,Notes\nA,Basin Textiles,1,,,,hi\n";
    const { headers, rows } = rowsOf(text);
    const keep = await checkTable({ target: stockTarget(hostStore(), { extras: "keep" }), headers, rows, ctx });
    expect(keep.issues).toEqual([]);
    expect(keep.rows[0]!.extras).toEqual({ Notes: "hi" });
    const propose = await checkTable({ target: stockTarget(hostStore(), { extras: "propose" }), headers, rows, ctx });
    expect(propose.issues).toMatchObject([{ kind: "unknown_column", column: "Notes", severity: "warning" }]);
    expect(propose.rows[0]!.blocked).toBe(false);
    const ignore = await checkTable({ target: stockTarget(hostStore(), { extras: "ignore" }), headers, rows, ctx });
    expect(ignore.issues).toEqual([]);
    expect(ignore.rows[0]!.extras).toEqual({});
  });

  it("a column that matches nothing, while a field still lacks one, is an unmapped column", async () => {
    const { headers, rows } = rowsOf("SKU,Supplier,Selling at\nA,Basin Textiles,10\n");
    const result = await checkTable({ target: stockTarget(hostStore()), headers, rows, ctx });
    expect(result.issues.map((i) => i.kind).sort()).toEqual(["missing_required", "unmapped_column"]);
    expect(result.issues.find((i) => i.kind === "unmapped_column")!.context.examples).toEqual(["10"]);
  });

  it("a batch invariant: at most 3 options per product, and a product over it keeps only its own rows out", async () => {
    const { headers, rows } = rowsOf(
      "Product,Position,Option,Value\nP1,1,Color,Sage\nP1,2,Size,M\nP2,1,Color,Sand\nP2,2,Size,L\nP2,3,Material,Canvas\nP2,4,Style,Crew\n",
    );
    const result = await checkTable({ target: optionsTarget(hostStore()), headers, rows, ctx: { ...ctx, targetKey: "product_options" } });
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({ kind: "invariant_violation", scope: "batch", severity: "batch_blocking", rowIndexes: [2, 3, 4, 5], rawValue: "P2" });
    expect(result.issues[0]!.message).toBe("P2: 4 options (color, size, material, style); a product has at most 3.");
    expect(result.rows.map((r) => r.blocked)).toEqual([false, false, true, true, true, true]);
  });

  it("a row invariant runs only on rows whose values passed", async () => {
    const target = defineIntakeTarget({
      key: "trips",
      label: "Trips",
      commitMode: "partial",
      fields: [
        { key: "start", label: "Start", type: "date", required: true },
        { key: "end", label: "End", type: "date", required: true },
      ],
      invariants: [
        { key: "order", scope: "row", label: "End is after start", fields: ["start", "end"], check: (v) => (String(v["end"]) < String(v["start"]) ? "it ends before it starts" : null) },
      ],
      commit: async () => undefined,
    });
    const { headers, rows } = rowsOf("Start,End\n2024-01-02,2024-01-01\n2024-01-01,2024-01-05\nnope,2024-01-01\n");
    const result = await checkTable({ target, headers, rows, ctx: { ...ctx, targetKey: "trips" } });
    const broken = result.issues.find((i) => i.kind === "invariant_violation")!;
    expect(broken.rowIndexes).toEqual([0]);
    expect(broken.message).toBe("End is after start: it ends before it starts");
    expect(result.issues.find((i) => i.kind === "invalid_type")!.rowIndexes).toEqual([2]);
  });

  it("the options check skips a product with a row whose own values failed (that row's issue comes first)", () => {
    const check = atMostThreeOptions();
    const row = (rowIndex: number, option: string | null, hasCellIssues = false) => ({ rowIndex, line: rowIndex + 2, values: { product: "P", option }, hasCellIssues });
    expect(check.check([row(0, "color"), row(1, "size"), row(2, "material"), row(3, null, true), row(4, "style")])).toEqual([]);
    expect(check.check([row(0, "color"), row(1, "size"), row(2, "material"), row(3, "style")])).toHaveLength(1);
  });

  it("an accepted fix applies on every later check: a remap, a value, a transform", async () => {
    const { headers, rows } = rowsOf("SKU,Supplier,Selling at,Grade,Restock date\nA,Basin Textiles,10,Deluxe,31/12/2024\n");
    const target = stockTarget(hostStore());
    const before = await checkTable({ target, headers, rows, ctx });
    const dateSig = before.issues.find((i) => i.kind === "invalid_type")!.signature;
    const after = await checkTable({
      target,
      headers,
      rows,
      ctx,
      fixes: [
        { proposal: { kind: "remap_column", column: "Selling at", field: "price" }, signature: "x", source: "human" },
        { proposal: { kind: "map_value", field: "grade", raw: "Deluxe", value: "premium" }, signature: "y", source: "ai" },
        { proposal: { kind: "transform", field: "restock_on", transform: "parse_date", params: { format: "DD/MM/YYYY" } }, signature: dateSig, source: "ai" },
      ],
    });
    expect(after.issues).toEqual([]);
    expect(after.columns.find((c) => c.column === "Selling at")).toMatchObject({ field: "price", method: "human" });
    expect(after.rows[0]).toMatchObject({ fixed: true, values: { price: 1000, grade: "premium", restock_on: "2024-12-31" } });
  });
});

describe("describeProposal: one plain sentence, counted in words", () => {
  const target = stockTarget(hostStore());
  const run = (rows?: readonly number[]) =>
    describeProposal({ kind: "transform", field: "restock_on", transform: "parse_date", params: { format: "DD/MM/YYYY" }, ...(rows ? { rows } : {}) }, target);

  it("names 1 row and 2 rows the way a person would, never \"row(s)\"", () => {
    expect(run([4])).toBe('Run parse_date {"format":"DD/MM/YYYY"} on Restock date in 1 row.');
    expect(run([4, 7])).toBe('Run parse_date {"format":"DD/MM/YYYY"} on Restock date in 2 rows.');
    // A transform for every row names no count at all.
    expect(run()).toBe('Run parse_date {"format":"DD/MM/YYYY"} on Restock date.');
    expect(run([])).toBe('Run parse_date {"format":"DD/MM/YYYY"} on Restock date.');
  });
});
