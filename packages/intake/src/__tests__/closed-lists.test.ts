import { afterEach, describe, expect, it } from "vitest";
import { allowListFor, buildEscalationPrompt, INTAKE_SYSTEM_PROMPT } from "../ai.js";
import { checkTable, type CheckRow } from "../check.js";
import { parseCsv } from "../csv.js";
import { createIntake } from "../engine.js";
import { defineIntakeTarget, type IntakeTargetDefinition } from "../target.js";
import { closeAll, csv, fakeProvider, freshDb, hostStore, OPTION_HEADERS, optionsTarget, STOCK_HEADERS, stockTarget, tenant, type ProblemSeen } from "./fixtures.js";

afterEach(closeAll);

const ctx = { tenantId: "t1", targetKey: "x", uploadId: null };

function rowsOf(text: string): { headers: string[]; rows: CheckRow[] } {
  const table = parseCsv(text);
  return {
    headers: [...table.headers],
    rows: table.rows.map((cells, rowIndex) => ({ rowIndex, line: table.lines[rowIndex]!, raw: Object.fromEntries(table.headers.map((h, i) => [h, cells[i] ?? ""])) })),
  };
}

const base = { commitMode: "partial" as const, commit: async () => undefined };

/** On-hand counts, where a stray minus sign is a known export habit: this target opts in to flip_sign for its own check. */
function countsTarget(): ReturnType<typeof defineIntakeTarget> {
  return defineIntakeTarget({
    ...base,
    key: "stock_counts",
    label: "Stock counts",
    rowKey: "sku",
    fields: [
      { key: "sku", label: "SKU", type: "string", required: true },
      { key: "on_hand", label: "On hand", type: "number", required: true },
    ],
    invariants: [
      {
        key: "not_below_zero",
        scope: "row",
        label: "on hand is not below zero",
        fields: ["on_hand"],
        fixTransforms: ["flip_sign"],
        check: (v) => (typeof v["on_hand"] === "number" && v["on_hand"] < 0 ? "it's below zero" : null),
      },
    ],
  });
}

describe("the system prompt and every answer shape ask for a one-sentence explanation", () => {
  it("is in the prompt the model sees, and kept on the stored suggestion", async () => {
    expect(INTAKE_SYSTEM_PROMPT).toContain('"explanation"');
    const db = await freshDb();
    const fake = fakeProvider((p: ProblemSeen) => {
      for (const shape of p.answerShapes) expect(shape).toContain('"explanation"');
      return JSON.stringify({ kind: "map_value", field: "grade", raw: p.problem.value, value: "premium", explanation: "Deluxe is this shop's word for its top grade." });
    });
    const intake = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "Deluxe", ""]) });
    await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });
    const [issue] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    expect(issue!.proposal).toMatchObject({ applyable: true, explanation: "Deluxe is this shop's word for its top grade." });
  });
});

describe("allowNewValues: false keeps a fixed list fixed", () => {
  it("offers only the existing choices, and an answer adding one is thrown away", async () => {
    const definition: IntakeTargetDefinition = {
      ...base,
      key: "listings",
      label: "Listings",
      fields: [{ key: "status", label: "Status", type: "enum", allowNewValues: false, enumValues: [{ value: "active", label: "Active" }, { value: "draft", label: "Draft" }] }],
    };
    const target = defineIntakeTarget(definition);
    const { headers, rows } = rowsOf("Status\nOut of season\n");
    const result = await checkTable({ target, headers, rows, ctx });
    const allow = allowListFor(target, result.issues[0]!, new Set(["status"]))!;
    expect(allow.kinds).toEqual(["map_value", "cannot_fix"]);

    const db = await freshDb();
    const fake = fakeProvider(() => JSON.stringify({ kind: "new_enum_value", field: "status", value: "seasonal" }));
    const intake = createIntake({ db, targets: [target], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "listings", csv: "Status\nOut of season\n" });
    expect((await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true })).outcomes).toEqual({ rejected: 1 });
    expect(() => defineIntakeTarget({ ...definition, fields: [{ key: "x", label: "X", type: "string", allowNewValues: false }] })).toThrow(/enum/);
  });
});

describe("invariant fixes are declared by the target, none by default", () => {
  it("a check with no declared fixes is never sent, and costs nothing", async () => {
    const target = optionsTarget(hostStore());
    const { headers, rows } = rowsOf("Product,Position,Option,Value\nP1,1,Color,Sage\nP1,2,Size,M\nP1,3,Material,Canvas\nP1,4,Style,Crew\n");
    const result = await checkTable({ target, headers, rows, ctx });
    expect(allowListFor(target, result.issues[0]!, new Set(["product", "position", "option", "value"]))).toBeNull();

    const db = await freshDb();
    const fake = fakeProvider(() => {
      throw new Error("the model must not be called");
    });
    const intake = createIntake({ db, targets: [optionsTarget(hostStore())], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({
      tenantId: t,
      targetKey: "product_options",
      csv: csv(OPTION_HEADERS, ["P1", "1", "Color", "Sage"], ["P1", "2", "Size", "M"], ["P1", "3", "Material", "Canvas"], ["P1", "4", "Style", "Crew"]),
    });
    expect(await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true })).toMatchObject({ eligible: 0, calls: 0 });
    expect(fake.calls()).toBe(0);
  });

  it("a declared fix is offered on the failing rows only, and a person's pick goes through the same re-check", async () => {
    const target = countsTarget();
    const { headers, rows } = rowsOf("SKU,On hand\nA,4\nB,-3\n");
    const result = await checkTable({ target, headers, rows, ctx });
    const allow = allowListFor(target, result.issues[0]!, new Set(["sku", "on_hand"]))!;
    expect(allow).toMatchObject({ kinds: ["transform", "cannot_fix"], transforms: ["flip_sign"], transformFields: ["on_hand"], rows: [1] });
    expect(JSON.parse(buildEscalationPrompt(target, result.issues[0]!, allow, []).user).allowed.rowsNote).toContain('"rows"');

    const db = await freshDb();
    const intake = createIntake({ db, targets: [target] });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "stock_counts", csv: "SKU,On hand\nA,4\nB,-3\n" });
    const [issue] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    await expect(
      intake.acceptProposal({ tenantId: t, issueId: issue!.id, proposal: { kind: "transform", field: "on_hand", transform: "flip_sign", rows: [0] } }),
    ).rejects.toMatchObject({ type: "INVALID_PROPOSAL", details: { reason: expect.stringContaining("isn't one of this problem's rows") } });
    const fixed = await intake.acceptProposal({ tenantId: t, issueId: issue!.id, proposal: { kind: "transform", field: "on_hand", transform: "flip_sign", rows: [1] } });
    expect(fixed.upload).toMatchObject({ status: "ready", counts: { ok: 1, fixed: 1 } });
    expect((await intake.listRows({ tenantId: t, uploadId: upload.id }))[1]!.values).toMatchObject({ on_hand: 3 });
  });

  it("a field's own list narrows what a fix for its unreadable values may choose; bad declarations are refused", async () => {
    const target = defineIntakeTarget({
      ...base,
      key: "prices",
      label: "Prices",
      fields: [{ key: "price", label: "Price", type: "money", fixTransforms: ["parse_money"] }],
    });
    const { headers, rows } = rowsOf("Price\n\"34,95\"\n");
    const result = await checkTable({ target, headers, rows, ctx });
    expect(allowListFor(target, result.issues[0]!, new Set(["price"]))!.transforms).toEqual(["parse_money"]);
    expect(() => defineIntakeTarget({ ...base, key: "p", label: "P", fields: [{ key: "x", label: "X", type: "money", fixTransforms: ["round" as never] }] })).toThrow(/built-in/);
    expect(() =>
      defineIntakeTarget({ ...base, key: "p", label: "P", fields: [{ key: "x", label: "X", type: "number" }], invariants: [{ key: "i", scope: "row", fixTransforms: ["flip_sign"], check: () => null }] }),
    ).toThrow(/names the fields/);
  });
});

describe("a question with no possible answer is never asked", () => {
  it("a price with real digits past the cents carries its code, and isn't sent", async () => {
    const { headers, rows } = rowsOf("SKU,Supplier,Price\nA,Basin Textiles,34.488500\nB,Basin Textiles,30.000000\n");
    const target = stockTarget(hostStore());
    const result = await checkTable({ target, headers, rows, ctx });
    const bad = result.issues.find((i) => i.kind === "invalid_type")!;
    expect(bad).toMatchObject({ rowIndexes: [0], context: { reasonCode: "too_many_decimals", reason: "has more than two decimal places" } });
    expect(result.rows[1]!.values["price"]).toBe(3000);
    expect(allowListFor(target, bad, new Set(["sku", "supplier", "price"]))).toBeNull();

    const db = await freshDb();
    const fake = fakeProvider(() => JSON.stringify({ kind: "cannot_fix", sourceFixInstructions: "Round it." }));
    const intake = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: "SKU,Supplier,Price\nA,Basin Textiles,34.488500\n" });
    expect(await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true })).toMatchObject({ eligible: 0, calls: 0 });
  });
});

describe('fuzzy: "suggest" turns a close spelling into a question for a person', () => {
  function gradesTarget(): ReturnType<typeof defineIntakeTarget> {
    return defineIntakeTarget({
      ...base,
      key: "grades",
      label: "Grades",
      rowKey: "sku",
      fields: [
        { key: "sku", label: "SKU", type: "string", required: true },
        {
          key: "grade",
          label: "Grade",
          type: "enum",
          fuzzy: "suggest",
          enumValues: [
            { value: "premium", label: "Premium" },
            { value: "standard", label: "Standard" },
          ],
        },
      ],
    });
  }

  it("the value stays open with a ready-made fix from code; the AI is never asked; a yes applies it, a no leaves it", async () => {
    const { headers, rows } = rowsOf("SKU,Grade\nA,Premum\n");
    const result = await checkTable({ target: gradesTarget(), headers, rows, ctx });
    expect(result.issues[0]).toMatchObject({ kind: "unknown_enum", context: { suggestion: { id: "premium" } } });
    expect(result.issues[0]!.message).toContain("looks like Premium");
    expect(result.rows[0]!.blocked).toBe(true);

    const db = await freshDb();
    const fake = fakeProvider(() => {
      throw new Error("the model must not be called");
    });
    const intake = createIntake({ db, targets: [gradesTarget()], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "grades", csv: "SKU,Grade\nA,Premum\n" });
    const [issue] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    expect(issue).toMatchObject({ status: "open", proposal: { kind: "map_value", raw: "Premum", value: "premium", source: "code", applyable: false } });
    expect(await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true })).toMatchObject({ eligible: 0, calls: 0 });

    const yes = await intake.acceptProposal({ tenantId: t, issueId: issue!.id, remember: true });
    expect(yes).toMatchObject({ remembered: true, issue: { status: "resolved", applied: { source: "human" } }, upload: { status: "ready" } });
    expect((await intake.listRows({ tenantId: t, uploadId: upload.id }))[0]!.values).toMatchObject({ grade: "premium" });

    // Another company says no: the row keeps waiting, the suggestion goes,
    // and the problem is open again for a person's pick or the AI (0.3).
    const other = tenant();
    const second = await intake.upload({ tenantId: other, targetKey: "grades", csv: "SKU,Grade\nA,Premum\n" });
    const [open] = await intake.listIssues({ tenantId: other, uploadId: second.id });
    const no = await intake.rejectProposal({ tenantId: other, issueId: open!.id });
    expect(no).toMatchObject({ issue: { status: "open", proposal: null, context: { declined: { id: "premium" } } }, upload: { status: "needs_review", counts: { issue: 1 } } });
  });

  it('fuzzyColumns: "suggest" holds a close heading until a person says yes', async () => {
    const definition: IntakeTargetDefinition = {
      ...base,
      key: "prices",
      label: "Prices",
      rowKey: "sku",
      fields: [
        { key: "sku", label: "SKU", type: "string", required: true },
        { key: "price", label: "Price", type: "money", required: true },
      ],
    };
    const { headers, rows } = rowsOf("SKU,Prise\nA,1.00\n");
    const taken = await checkTable({ target: defineIntakeTarget(definition), headers, rows, ctx });
    expect(taken.columns[1]).toMatchObject({ field: "price", method: "fuzzy" });
    const held = await checkTable({ target: defineIntakeTarget({ ...definition, fuzzyColumns: "suggest" }), headers, rows, ctx });
    expect(held.columns[1]).toMatchObject({ field: null, suggestion: { field: "price" } });
    expect(held.issues.map((i) => i.kind).sort()).toEqual(["missing_required", "unmapped_column"]);

    const db = await freshDb();
    const intake = createIntake({ db, targets: [defineIntakeTarget({ ...definition, fuzzyColumns: "suggest" })] });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "prices", csv: "SKU,Prise\nA,1.00\n" });
    const column = (await intake.listIssues({ tenantId: t, uploadId: upload.id })).find((i) => i.kind === "unmapped_column")!;
    expect(column.proposal).toMatchObject({ kind: "remap_column", column: "Prise", field: "price", source: "code" });
    const accepted = await intake.acceptProposal({ tenantId: t, issueId: column.id });
    expect(accepted.upload).toMatchObject({ status: "ready", counts: { ok: 1 } });

    // A no to a close heading: it is only the nearest miss now, in plain words.
    const other = tenant();
    const second = await intake.upload({ tenantId: other, targetKey: "prices", csv: "SKU,Prise\nA,1.00\n" });
    const heading = (await intake.listIssues({ tenantId: other, uploadId: second.id })).find((i) => i.kind === "unmapped_column")!;
    const no = await intake.rejectProposal({ tenantId: other, issueId: heading.id });
    expect(no.issue).toMatchObject({ status: "open", proposal: null, message: 'The column "Prise" doesn\'t match any field.', context: { declined: { id: "price" }, nearest: { id: "price" } } });
  });
});

describe("what the AI sees of a wide row", () => {
  it("the cell in question comes first, so the 25-cell cut never hides it", async () => {
    const target = defineIntakeTarget({
      ...base,
      key: "wide",
      label: "Wide",
      rowKey: "sku",
      extras: "propose",
      fields: [{ key: "sku", label: "SKU", type: "string", required: true }, ...Array.from({ length: 30 }, (_, i) => ({ key: `f${i}`, label: `F${i}`, type: "string" as const }))],
    });
    const headers = ["sku", ...Array.from({ length: 30 }, (_, i) => `f${i}`), "fit_notes"];
    const { rows } = rowsOf(csv(headers, ["A", ...Array.from({ length: 30 }, () => "x"), "Runs large"]));
    const result = await checkTable({ target, headers, rows, ctx });
    const issue = result.issues.find((i) => i.column === "fit_notes")!;
    const allow = allowListFor(target, issue, new Set(target.fields.map((f) => f.key)))!;
    const sample = JSON.parse(buildEscalationPrompt(target, issue, allow, [{ rowIndex: 0, raw: rows[0]!.raw }]).user).sampleRows[0];
    expect(Object.keys(sample.cells)).toHaveLength(25);
    expect(Object.entries(sample.cells)[0]).toEqual(["fit_notes", "Runs large"]);
  });
});

describe("a batch check's guidance", () => {
  it("names a line once when several rows were built from it", async () => {
    const target = defineIntakeTarget({
      ...base,
      key: "pairs",
      label: "Pairs",
      rowKey: "sku",
      fields: [{ key: "sku", label: "SKU", type: "string", required: true }, { key: "group", label: "Group", type: "string" }],
      invariants: [{ key: "one_per_group", scope: "batch", label: "each group has one row", fields: ["group"], check: (rows) => [{ message: "two rows in one group", rowIndexes: rows.map((r) => r.rowIndex), group: "g" }] }],
    });
    const rows: CheckRow[] = [
      { rowIndex: 0, line: 7, raw: { sku: "A", group: "g" } },
      { rowIndex: 1, line: 7, raw: { sku: "B", group: "g" } },
      { rowIndex: 2, line: 9, raw: { sku: "C", group: "g" } },
    ];
    const result = await checkTable({ target, headers: ["sku", "group"], rows, ctx });
    expect(result.issues[0]!.guidance).toBe("Correct rows 7, 9 so that each group has one row, then upload the corrections.");
  });
});
