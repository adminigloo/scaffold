import { afterEach, describe, expect, it } from "vitest";
import { parseCsv } from "../csv.js";
import { createIntake } from "../engine.js";
import { IntakeError, parseIntakeError } from "../errors.js";
import { closeAll, csv, fakeProvider, freshDb, hostStore, OPTION_HEADERS, optionsTarget, STOCK_HEADERS, stockTarget, tenant, type ProblemSeen } from "./fixtures.js";

afterEach(closeAll);

describe("remember: a fix accepted once is a rule, and the next upload needs no AI", () => {
  it("value and column rules make the second upload resolve deterministically with zero AI calls", async () => {
    const db = await freshDb();
    const fake = fakeProvider((p: ProblemSeen) =>
      p.problem.kind === "unmapped_column"
        ? JSON.stringify({ kind: "remap_column", column: p.problem.column, field: "price" })
        : JSON.stringify({ kind: "map_value", field: "grade", raw: p.problem.value, value: "premium" }),
    );
    const intake = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: fake } });
    const t = tenant();
    const file = csv(["SKU", "Supplier", "Selling at", "Grade"], ["A", "Basin Textiles", "10", "Deluxe"], ["B", "Copperline Goods", "20", "Deluxe"]);

    const first = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: file, userId: "u1" });
    expect(first.status).toBe("needs_review");
    const escalated = await intake.escalateIssues({ tenantId: t, uploadId: first.id, mayUseAi: true });
    expect(escalated).toMatchObject({ calls: 2, outcomes: { applyable: 2 } });
    const proposals = (await intake.listIssues({ tenantId: t, uploadId: first.id })).filter((i) => i.status === "ai_proposed");
    expect(proposals).toHaveLength(2);
    for (const issue of proposals) {
      const accepted = await intake.acceptProposal({ tenantId: t, issueId: issue.id, remember: true, userId: "u1" });
      expect(accepted.remembered).toBe(true);
    }
    expect((await intake.getUpload({ tenantId: t, uploadId: first.id }))!.status).toBe("ready");
    const rules = await intake.listRules({ tenantId: t });
    expect(rules.map((r) => [r.kind, r.field, r.fromNormalized, r.to, r.source]).sort()).toEqual([
      ["column_alias", "", "sellingat", "price", "ai_accepted"],
      ["value_alias", "grade", "deluxe", "premium", "ai_accepted"],
    ]);

    const second = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: file });
    expect(second.status).toBe("ready");
    expect(second.counts).toMatchObject({ ok: 2, issue: 0, openIssues: 0 });
    const detail = await intake.getUpload({ tenantId: t, uploadId: second.id });
    expect(detail!.columns.find((c) => c.column === "Selling at")).toMatchObject({ field: "price", method: "learned" });
    const again = await intake.escalateIssues({ tenantId: t, uploadId: second.id, mayUseAi: true });
    expect(again).toMatchObject({ eligible: 0, calls: 0 });
    expect(fake.calls()).toBe(2);

    // Another company learned nothing from this one.
    const other = await intake.upload({ tenantId: tenant(), targetKey: "product_stock", csv: file });
    expect(other.status).toBe("needs_review");
  });

  it("a person's own fix is checked against the same closed list and re-checked the same way", async () => {
    const db = await freshDb();
    const intake = createIntake({ db, targets: [stockTarget(hostStore())] });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "Deluxe", ""]) });
    const [issue] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    await expect(
      intake.acceptProposal({ tenantId: t, issueId: issue!.id, proposal: { kind: "map_value", field: "grade", raw: "Deluxe", value: "diamond" } }),
    ).rejects.toMatchObject({ type: "INVALID_PROPOSAL" });
    await expect(intake.acceptProposal({ tenantId: t, issueId: issue!.id, proposal: { kind: "run_sql" } })).rejects.toMatchObject({ type: "INVALID_PROPOSAL" });
    const ok = await intake.acceptProposal({
      tenantId: t,
      issueId: issue!.id,
      proposal: { kind: "map_value", field: "grade", raw: "Deluxe", value: "standard" },
      remember: true,
      userId: "u2",
    });
    expect(ok.issue).toMatchObject({ status: "resolved", decidedBy: "u2", applied: { source: "human" } });
    expect((await intake.listRules({ tenantId: t }))[0]).toMatchObject({ source: "human", to: "standard", createdBy: "u2" });
  });
});

describe("partial commit: good rows go in, the rest wait; corrections bring them in", () => {
  it("defers the bad rows, exports them with how-to-fix, and a corrected file commits them idempotently", async () => {
    const db = await freshDb();
    const store = hostStore();
    const intake = createIntake({ db, targets: [stockTarget(store)] });
    const t = tenant();
    const upload = await intake.upload({
      tenantId: t,
      targetKey: "product_stock",
      fileName: "march.csv",
      csv: csv(
        STOCK_HEADERS,
        ["SKU-1", "Basin Textiles", "10.00", "2024-03-01", "Premium", "yes"],
        ["SKU-2", "Copperline Goods", "20.00", "2024-03-02", "Standard", "no"],
        ["SKU-3", "Juniper Supply", "30.00", "2024-03-03", "Outlet", "no"],
        ["SKU-4", "Basin Textiles", "", "2024-03-04", "Premium", "no"],
      ),
    });
    expect(upload.counts).toMatchObject({ ok: 2, issue: 2 });

    const committed = await intake.commitUpload({ tenantId: t, uploadId: upload.id, userId: "u1" });
    expect(committed).toMatchObject({ committed: 2, deferred: 2, upload: { status: "partially_committed", counts: { committed: 2, deferred: 2 } } });
    expect(store.calls).toHaveLength(1);
    expect(store.calls[0]!.map((r) => r.rowKey)).toEqual(["SKU-1", "SKU-2"]);
    expect(store.calls[0]![0]!.values).toEqual({ sku: "SKU-1", supplier: "sup_1", price: 1000, restock_on: "2024-03-01", grade: "premium", active: true });

    const exported = await intake.exportDeferredCsv({ tenantId: t, uploadId: upload.id });
    const table = parseCsv(exported);
    expect(table.headers).toEqual([...STOCK_HEADERS, "_row", "_issues", "_how_to_fix"]);
    expect(table.rows.map((r) => r[0])).toEqual(["SKU-3", "SKU-4"]);
    expect(table.rows[0]![7]).toContain('"Outlet" isn\'t one of the choices for Grade');
    expect(table.rows[0]![8]).toContain("Premium, Standard, Clearance");
    expect(table.rows[1]![7]).toContain("Price is empty");
    expect(table.rows[1]![8]).toContain("Fill in Price");

    // The person fixes the exported file and sends it back, helper columns and all.
    const fixed = exported.replace("Outlet", "Clearance").replace("SKU-4,Basin Textiles,,", "SKU-4,Basin Textiles,40.00,");
    const corrected = await intake.reuploadCorrections({ tenantId: t, uploadId: upload.id, csv: fixed, userId: "u1" });
    expect(corrected).toMatchObject({ replaced: 2, unmatched: [], alreadyCommitted: [], commit: { committed: 2, deferred: 0 } });
    expect(corrected.upload).toMatchObject({ status: "committed", counts: { committed: 4, deferred: 0, issue: 0 } });
    expect(store.calls).toHaveLength(2);
    expect(store.calls[1]!.map((r) => r.rowKey)).toEqual(["SKU-3", "SKU-4"]);
    expect(store.rows.size).toBe(4);

    // The same corrections again: nothing to replace, nothing written twice.
    await expect(intake.reuploadCorrections({ tenantId: t, uploadId: upload.id, csv: fixed })).rejects.toMatchObject({ type: "STATUS_CONFLICT" });
    expect(store.calls).toHaveLength(2);
  });

  it("a correction for an already-imported row is left alone, and the writer only ever sees new rows", async () => {
    const db = await freshDb();
    const store = hostStore();
    const intake = createIntake({ db, targets: [stockTarget(store)] });
    const t = tenant();
    const upload = await intake.upload({
      tenantId: t,
      targetKey: "product_stock",
      csv: csv(STOCK_HEADERS, ["SKU-1", "Basin Textiles", "10.00", "", "", ""], ["SKU-2", "Basin Textiles", "x", "", "", ""], ["SKU-3", "Basin Textiles", "y", "", "", ""]),
    });
    await intake.commitUpload({ tenantId: t, uploadId: upload.id });
    const fix = csv(STOCK_HEADERS, ["SKU-1", "Basin Textiles", "99.00", "", "", ""], ["SKU-2", "Basin Textiles", "20.00", "", "", ""], ["SKU-9", "Basin Textiles", "1", "", "", ""]);
    const result = await intake.reuploadCorrections({ tenantId: t, uploadId: upload.id, csv: fix });
    expect(result).toMatchObject({ replaced: 1, unmatched: [4], alreadyCommitted: [2], commit: { committed: 1, deferred: 1 } });
    expect(result.upload.status).toBe("partially_committed");
    expect(store.rows.get(`${t}:SKU-1`)!.values["price"]).toBe(1000);
    expect(store.calls.map((c) => c.map((r) => r.rowKey))).toEqual([["SKU-1"], ["SKU-2"]]);
  });

  it("left-out rows are never imported and never block", async () => {
    const db = await freshDb();
    const store = hostStore();
    const intake = createIntake({ db, targets: [stockTarget(store)] });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "", ""], ["B", "Basin Textiles", "bad", "", "", ""]) });
    const excluded = await intake.excludeRows({ tenantId: t, uploadId: upload.id, rowIndexes: [1] });
    expect(excluded).toMatchObject({ status: "ready", counts: { ok: 1, excluded: 1, openIssues: 0 } });
    const done = await intake.commitUpload({ tenantId: t, uploadId: upload.id });
    expect(done).toMatchObject({ committed: 1, deferred: 0, upload: { status: "committed" } });
  });
});

describe("atomic commit: all or nothing", () => {
  const overTheLimit = csv(
    OPTION_HEADERS,
    ["P1", "1", "Color", "Sage"],
    ["P1", "2", "Size", "M"],
    ["P2", "1", "Color", "Sand"],
    ["P2", "2", "Size", "L"],
    ["P2", "3", "Material", "Canvas"],
    ["P2", "4", "Style", "Crew"],
  );

  it("any blocking issue refuses the whole commit with a structured error, and nothing is written", async () => {
    const db = await freshDb();
    const store = hostStore();
    const intake = createIntake({ db, targets: [optionsTarget(store)] });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_options", csv: overTheLimit });
    expect(upload.counts).toMatchObject({ ok: 2, issue: 4, blockingIssues: 1 });

    const error = await intake.commitUpload({ tenantId: t, uploadId: upload.id }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IntakeError);
    const payload = parseIntakeError(JSON.stringify(error))!;
    expect(payload).toMatchObject({ type: "BATCH_BLOCKED", uploadId: upload.id, blockedRows: 4 });
    expect(payload.blocking).toEqual([
      expect.objectContaining({ kind: "invariant_violation", count: 4, message: "P2: 4 options (color, size, material, style); a product has at most 3." }),
    ]);
    expect(parseIntakeError(error)).toEqual(payload);
    expect(store.calls).toHaveLength(0);
    expect((await intake.getUpload({ tenantId: t, uploadId: upload.id }))!.status).toBe("needs_review");

    // The check declares no fixes, so nothing can be applied to it here: a transform is refused.
    const [issue] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    await expect(
      intake.acceptProposal({ tenantId: t, issueId: issue!.id, proposal: { kind: "transform", field: "value", transform: "to_upper", rows: [5] } }),
    ).rejects.toMatchObject({ type: "INVALID_PROPOSAL", message: expect.stringContaining("can't be fixed here") });
    // Leaving P2's fourth option out brings it under the limit; then it all goes in.
    const left = await intake.excludeRows({ tenantId: t, uploadId: upload.id, rowIndexes: [5] });
    expect(left).toMatchObject({ status: "ready", counts: { ok: 5, excluded: 1, issue: 0 } });
    const done = await intake.commitUpload({ tenantId: t, uploadId: upload.id });
    expect(done).toMatchObject({ committed: 5, upload: { status: "committed" } });
    expect(store.calls[0]!.map((r) => r.values["option"])).toEqual(["color", "size", "color", "size", "material"]);
  });
});

describe("the status claim: one commit at a time", () => {
  it("a second commit while the first runs gets STATUS_CONFLICT; a committed upload refuses another", async () => {
    const db = await freshDb();
    const store = hostStore();
    const intake = createIntake({ db, targets: [stockTarget(store)] });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "", ""]) });
    // Two commits at once: the claim (UPDATE … WHERE status IN … RETURNING) lets exactly one through.
    const raced = await Promise.allSettled([
      intake.commitUpload({ tenantId: t, uploadId: upload.id }),
      intake.commitUpload({ tenantId: t, uploadId: upload.id }),
    ]);
    const won = raced.filter((r) => r.status === "fulfilled");
    const lost = raced.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(lost[0]!.reason).toBeInstanceOf(IntakeError);
    expect(lost[0]!.reason).toMatchObject({ type: "STATUS_CONFLICT", details: { expected: ["needs_review", "ready", "partially_committed"] } });
    expect(["committing", "committed"]).toContain((lost[0]!.reason as IntakeError).details["status"]);
    expect(store.calls).toHaveLength(1);
    await expect(intake.commitUpload({ tenantId: t, uploadId: upload.id })).rejects.toMatchObject({ type: "STATUS_CONFLICT", details: { status: "committed" } });
    await expect(intake.acceptProposal({ tenantId: t, issueId: "nope" })).rejects.toMatchObject({ type: "NOT_FOUND" });
  });

  it("a writer that fails lets go: nothing is marked imported and the upload can be committed again", async () => {
    const db = await freshDb();
    const store = hostStore();
    const intake = createIntake({ db, targets: [stockTarget(store)] });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "", ""]) });
    store.fail = new Error("disk full");
    await expect(intake.commitUpload({ tenantId: t, uploadId: upload.id })).rejects.toMatchObject({ type: "COMMIT_FAILED", details: { reason: "disk full" } });
    expect((await intake.getUpload({ tenantId: t, uploadId: upload.id }))!).toMatchObject({ status: "ready", counts: { ok: 1, committed: 0 } });
    store.fail = null;
    expect((await intake.commitUpload({ tenantId: t, uploadId: upload.id })).committed).toBe(1);
  });

  it("another company's upload is not found, whatever is asked of it", async () => {
    const db = await freshDb();
    const intake = createIntake({ db, targets: [stockTarget(hostStore())] });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "Deluxe", ""]) });
    const stranger = tenant();
    expect(await intake.getUpload({ tenantId: stranger, uploadId: upload.id })).toBeNull();
    await expect(intake.commitUpload({ tenantId: stranger, uploadId: upload.id })).rejects.toMatchObject({ type: "NOT_FOUND" });
    await expect(intake.exportDeferredCsv({ tenantId: stranger, uploadId: upload.id })).rejects.toMatchObject({ type: "NOT_FOUND" });
    const [issue] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    await expect(intake.rejectProposal({ tenantId: stranger, issueId: issue!.id })).rejects.toMatchObject({ type: "NOT_FOUND" });
    expect(await intake.listUploads({ tenantId: stranger })).toEqual([]);
  });

  it("a file with no headings fails in words, and an unknown target is refused", async () => {
    const db = await freshDb();
    const intake = createIntake({ db, targets: [stockTarget(hostStore())] });
    const t = tenant();
    await expect(intake.upload({ tenantId: t, targetKey: "product_stock", csv: "1,2\n3,4\n" })).rejects.toMatchObject({ type: "PARSE_FAILED" });
    const [failed] = await intake.listUploads({ tenantId: t });
    expect(failed).toMatchObject({ status: "failed", error: expect.stringContaining("headings") });
    await expect(intake.upload({ tenantId: t, targetKey: "nope", csv: "a\n1\n" })).rejects.toMatchObject({ type: "TARGET_UNKNOWN" });
    const small = createIntake({ db, targets: [stockTarget(hostStore())], maxRows: 1 });
    await expect(small.upload({ tenantId: t, targetKey: "product_stock", csv: "SKU\nA\nB\n" })).rejects.toMatchObject({ type: "FILE_TOO_LARGE" });
  });
});
