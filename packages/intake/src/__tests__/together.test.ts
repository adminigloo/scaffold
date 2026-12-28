import { afterEach, describe, expect, it } from "vitest";
import { checkTable, type CheckRow } from "../check.js";
import { parseCsv } from "../csv.js";
import { selectCommitRows } from "../deferred.js";
import { createIntake } from "../engine.js";
import type { IntakeRowStatus } from "../types.js";
import { closeAll, csv, freshDb, hostStore, STOCK_HEADERS, stockTarget, tenant, VARIANT_HEADERS, variantsTarget } from "./fixtures.js";

afterEach(closeAll);

const ctx = { tenantId: "t1", targetKey: "product_variants", uploadId: null };

function rowsOf(text: string): { headers: string[]; rows: CheckRow[] } {
  const table = parseCsv(text);
  return {
    headers: [...table.headers],
    rows: table.rows.map((cells, rowIndex) => ({ rowIndex, line: table.lines[rowIndex]!, raw: Object.fromEntries(table.headers.map((h, i) => [h, cells[i] ?? ""])) })),
  };
}

/** One product with a broken variant (line 3), one product that is fine, with sizes the field's own transforms tidy. */
const MIXED = csv(VARIANT_HEADERS, ["P1", "V1", "m", "10.00"], ["P1", "V2", "L", "abc"], ["P2", "V1", " s ", "12.000000"]);

describe("commitTogether: a product's rows go in whole", () => {
  it("a broken variant holds its siblings without raising an issue of their own", async () => {
    const { headers, rows } = rowsOf(MIXED);
    const result = await checkTable({ target: variantsTarget(hostStore()), headers, rows, ctx });
    expect(result.issues.map((i) => [i.kind, i.rowIndexes])).toEqual([["invalid_type", [1]]]);
    expect(result.rows[0]).toMatchObject({ blocked: true, heldBy: [3], signatures: [] });
    expect(result.rows[1]).toMatchObject({ blocked: true, heldBy: [] });
    expect(result.rows[2]).toMatchObject({ blocked: false, heldBy: [], values: { price: 1200, size: "S" } });
  });

  it("commits whole products only; the fix list says what a held row waits for; a correction brings the whole product in", async () => {
    const db = await freshDb();
    const store = hostStore();
    const intake = createIntake({ db, targets: [variantsTarget(store)] });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_variants", csv: MIXED });
    expect(upload.counts).toMatchObject({ ok: 1, issue: 2, held: 1, tidied: 2 });
    const [held] = await intake.listRows({ tenantId: t, uploadId: upload.id });
    expect(held).toMatchObject({ line: 2, status: "issue", heldBy: [3], issueSignatures: [] });

    const committed = await intake.commitUpload({ tenantId: t, uploadId: upload.id });
    expect(committed).toMatchObject({ committed: 1, deferred: 2 });
    expect(store.calls.map((c) => c.map((r) => r.rowKey))).toEqual([["P2\u001fV1"]]);

    const exported = parseCsv(await intake.exportDeferredCsv({ tenantId: t, uploadId: upload.id }));
    expect(exported.rows.map((r) => [r[1], r[4], r[5], r[6]])).toEqual([
      ["V1", "2", "", "Nothing to fix on this row; it waits for line 3 of the same product."],
      ["V2", "3", '"abc" isn\'t an amount written with a decimal point (Price).', "Write Price as an amount like 1234.56 in your file, then upload the corrections."],
    ]);

    // Only V2 is corrected, but V1 waited for it: the product goes in whole.
    const corrected = await intake.reuploadCorrections({ tenantId: t, uploadId: upload.id, csv: csv(VARIANT_HEADERS, ["P1", "V2", "L", "11.00"]) });
    expect(corrected).toMatchObject({ replaced: 1, commit: { committed: 2 }, upload: { status: "committed", counts: { committed: 3, held: 0 } } });
    expect(store.calls[1]!.map((r) => r.rowKey)).toEqual(["P1\u001fV1", "P1\u001fV2"]);
  });

  it("selectCommitRows: whole groups only, `only` widened to its groups, rows with no group alone", () => {
    const row = (id: string, product: string | null, status: IntakeRowStatus) => ({ id, status, values: product === null ? null : { product } });
    const rows = [
      row("a", "P1", "ok"),
      row("b", "P1", "issue"),
      row("c", "P2", "ok"),
      row("d", "P2", "fixed"),
      row("e", null, "ok"),
      row("f", "P3", "committed"),
      row("g", "P3", "ok"),
      row("h", "P4", "excluded"),
      row("i", "P4", "ok"),
    ];
    const target = { commitTogether: { field: "product", noun: "product" } };
    const ids = (list: readonly { id: string }[]) => list.map((r) => r.id);
    expect(ids(selectCommitRows(target, rows))).toEqual(["c", "d", "e", "g", "i"]);
    expect(ids(selectCommitRows(target, rows, new Set(["c"])))).toEqual(["c", "d"]);
    expect(ids(selectCommitRows(target, rows, new Set(["a"])))).toEqual([]);
    expect(ids(selectCommitRows(target, rows, new Set(["e"])))).toEqual(["e"]);
    expect(ids(selectCommitRows({ commitTogether: null }, rows, new Set(["c"])))).toEqual(["c"]);
  });
});

describe("source lines on table input", () => {
  it("guidance and the fix list name the lines the reader gave, which may repeat", async () => {
    const db = await freshDb();
    const intake = createIntake({ db, targets: [stockTarget(hostStore())] });
    const t = tenant();
    const upload = await intake.upload({
      tenantId: t,
      targetKey: "product_stock",
      table: { headers: STOCK_HEADERS.slice(0, 3), rows: [["S1", "Basin Textiles", "1"], ["S1", "Basin Textiles", "2"], ["S2", "Basin Textiles", "x"]], lines: [14, 15, 20] },
    });
    const issues = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    expect(issues.find((i) => i.kind === "duplicate_key")!.guidance).toContain("rows 14, 15");
    expect((await intake.listRows({ tenantId: t, uploadId: upload.id })).map((r) => r.line)).toEqual([14, 15, 20]);
    const exported = parseCsv(await intake.exportDeferredCsv({ tenantId: t, uploadId: upload.id }));
    expect(exported.rows.map((r) => r[3])).toEqual(["14", "15", "20"]);

    await expect(
      intake.upload({ tenantId: t, targetKey: "product_stock", table: { headers: ["SKU"], rows: [["S1"], ["S2"]], lines: [3] } }),
    ).rejects.toMatchObject({ type: "INVALID_INPUT" });
  });

  it("a line two waiting rows share can't name either in a correction: the key decides, or nothing does", async () => {
    const db = await freshDb();
    const intake = createIntake({ db, targets: [variantsTarget(hostStore())] });
    const t = tenant();
    const upload = await intake.upload({
      tenantId: t,
      targetKey: "product_variants",
      table: { headers: VARIANT_HEADERS, rows: [["P1", "V1", "", "x"], ["P1", "V2", "", "y"]], lines: [7, 7] },
    });
    const fix = (variant: string) => `${VARIANT_HEADERS.join(",")},_row\nP1,${variant},,5.00,7\n`;
    // A key naming no row, on a shared line: not guessed onto either row.
    expect(await intake.reuploadCorrections({ tenantId: t, uploadId: upload.id, csv: fix("V9") })).toMatchObject({ replaced: 0, unmatched: [2] });
    // A key that names a row matches it.
    const keyed = await intake.reuploadCorrections({ tenantId: t, uploadId: upload.id, csv: fix("V2") });
    expect(keyed).toMatchObject({ replaced: 1, unmatched: [] });
    const rows = await intake.listRows({ tenantId: t, uploadId: upload.id });
    expect(rows.map((r) => [r.rowKey, r.values?.["price"] ?? null])).toEqual([
      ["P1\u001fV1", null],
      ["P1\u001fV2", 500],
    ]);
  });
});
