import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { csvCell, parseCsv, toCsv, unguardCsvCell } from "../csv.js";
import { createIntake } from "../engine.js";
import { matchIntakeRoute } from "../handlers.js";
import { intakeEvents, intakeIssues, intakeUploads } from "../schema.js";
import { defineIntakeTarget } from "../target.js";
import { closeAll, csv, SUPPLIERS, fakeProvider, freshDb, hostStore, OPTION_HEADERS, optionsTarget, STOCK_HEADERS, stockTarget, tenant } from "./fixtures.js";

afterEach(closeAll);

describe("re-verify sees the whole upload, so a batch check sees whole groups", () => {
  it("a right enum fix on one row of a product is accepted, by a person and from the AI", async () => {
    const db = await freshDb();
    const store = hostStore();
    const file = csv(OPTION_HEADERS, ["P1", "1", "Color", "Sage"], ["P1", "2", "Shade", "Sand"]);

    // A person's own fix.
    const intake = createIntake({ db, targets: [optionsTarget(store)] });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_options", csv: file });
    const [issue] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    expect(issue).toMatchObject({ kind: "unknown_enum", rawValue: "Shade" });
    const accepted = await intake.acceptProposal({ tenantId: t, issueId: issue!.id, proposal: { kind: "map_value", field: "option", raw: "Shade", value: "color" } });
    expect(accepted.upload).toMatchObject({ status: "ready", counts: { blockingIssues: 0 } });

    // The AI's answer, re-checked the same way.
    const fake = fakeProvider(() => JSON.stringify({ kind: "map_value", field: "option", raw: "Shade", value: "color" }));
    const withAi = createIntake({ db, targets: [optionsTarget(store)], ai: { provider: fake } });
    const t2 = tenant();
    const second = await withAi.upload({ tenantId: t2, targetKey: "product_options", csv: file });
    expect((await withAi.escalateIssues({ tenantId: t2, uploadId: second.id, mayUseAi: true })).outcomes).toEqual({ applyable: 1 });
    const [proposed] = await withAi.listIssues({ tenantId: t2, uploadId: second.id });
    expect((await withAi.acceptProposal({ tenantId: t2, issueId: proposed!.id })).upload.status).toBe("ready");
  });

  it("a fix that takes the product over the limit is still refused, with the product's check as the reason", async () => {
    const db = await freshDb();
    const intake = createIntake({ db, targets: [optionsTarget(hostStore())] });
    const t = tenant();
    const upload = await intake.upload({
      tenantId: t,
      targetKey: "product_options",
      csv: csv(OPTION_HEADERS, ["P1", "1", "Color", "Sage"], ["P1", "2", "Size", "M"], ["P1", "3", "Material", "Canvas"], ["P1", "4", "Shade", "Sand"]),
    });
    const [issue] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    await expect(
      intake.acceptProposal({ tenantId: t, issueId: issue!.id, proposal: { kind: "map_value", field: "option", raw: "Shade", value: "style" } }),
    ).rejects.toMatchObject({ type: "INVALID_PROPOSAL", details: { reason: expect.stringContaining("P1: 4 options (color, size, material, style); a product has at most 3.") } });
    // The right choice keeps it at three, and passes the same re-check.
    const ok = await intake.acceptProposal({ tenantId: t, issueId: issue!.id, proposal: { kind: "map_value", field: "option", raw: "Shade", value: "color" } });
    expect(ok.upload.status).toBe("ready");
  });
});

describe("the export / re-upload round trip changes only what the person changed", () => {
  it("formula-guarded cells come back without the guard", () => {
    for (const value of ["+44 20 7946 0958", "-1,234.50", "=SUM(A1)", "@home", "-5", "+447946095800", "plain", "'quoted", ""]) {
      const [cell] = parseCsv(`H\r\n${csvCell(value) || '""'}\r\n`).rows[0] ?? [""];
      expect(unguardCsvCell(cell ?? "")).toBe(value);
    }
  });

  it("a phone in an extra column and a negative price with a thousands comma survive the trip untouched", async () => {
    const db = await freshDb();
    const store = hostStore();
    const intake = createIntake({ db, targets: [stockTarget(store)] });
    const t = tenant();
    const file = toCsv([
      ["SKU", "Supplier", "Price", "Grade", "Phone"],
      ["C1", "Basin Textiles", "-1,234.50", "Outlet", "+44 20 7946 0958"],
      ["C2", "Basin Textiles", "1.00", "Premium", ""],
    ]);
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: file });
    await intake.commitUpload({ tenantId: t, uploadId: upload.id });
    const exported = await intake.exportDeferredCsv({ tenantId: t, uploadId: upload.id });
    expect(exported).toContain(`'+44 20 7946 0958`);
    expect(exported).toContain(`"'-1,234.50"`);
    const corrected = await intake.reuploadCorrections({ tenantId: t, uploadId: upload.id, csv: exported.replace("Outlet", "Premium") });
    expect(corrected).toMatchObject({ replaced: 1, commit: { committed: 1 }, upload: { status: "committed" } });
    const row = store.rows.get(`${t}:C1`)!;
    expect(row.values["price"]).toBe(-123450);
    expect(row.extras).toEqual({ Phone: "+44 20 7946 0958" });
  });
});

describe("a deferred row with no key (or a bad one) can be fixed by sending the export back", () => {
  it("_row names the line when the key was empty", async () => {
    const db = await freshDb();
    const store = hostStore();
    const intake = createIntake({ db, targets: [stockTarget(store)] });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["SKU-1", "Basin Textiles", "1", "", "", ""], ["", "Copperline Goods", "2", "", "", ""]) });
    await intake.commitUpload({ tenantId: t, uploadId: upload.id });
    const exported = await intake.exportDeferredCsv({ tenantId: t, uploadId: upload.id });
    expect(parseCsv(exported).rows[0]![6]).toBe("3");
    const fixed = exported.replace(/\r\n,Copperline Goods/, "\r\nSKU-2,Copperline Goods");
    const result = await intake.reuploadCorrections({ tenantId: t, uploadId: upload.id, csv: fixed });
    expect(result).toMatchObject({ replaced: 1, unmatched: [], commit: { committed: 1 }, upload: { status: "committed" } });
    expect([...store.rows.keys()].sort()).toEqual([`${t}:SKU-1`, `${t}:SKU-2`]);
  });

  it("two rows sharing a key are each matched to their own line, and a key that names another row keeps to the key", async () => {
    const db = await freshDb();
    const store = hostStore();
    const intake = createIntake({ db, targets: [stockTarget(store)] });
    const t = tenant();
    const upload = await intake.upload({
      tenantId: t,
      targetKey: "product_stock",
      csv: csv(STOCK_HEADERS, ["SKU-5", "Basin Textiles", "1", "", "", ""], ["SKU-5", "Copperline Goods", "2", "", "", ""]),
    });
    await intake.commitUpload({ tenantId: t, uploadId: upload.id });
    const exported = await intake.exportDeferredCsv({ tenantId: t, uploadId: upload.id });
    // The second SKU-5 becomes SKU-6; the first is left as it was.
    const lines = exported.split("\r\n");
    lines[2] = lines[2]!.replace("SKU-5", "SKU-6");
    const result = await intake.reuploadCorrections({ tenantId: t, uploadId: upload.id, csv: lines.join("\r\n") });
    expect(result).toMatchObject({ replaced: 2, duplicates: [], unmatched: [] });
    // Nothing was in yet, so the correction fixed and a person imports.
    expect(result.commit).toBeNull();
    expect(result.upload).toMatchObject({ status: "ready", counts: { ok: 2 } });
    const rows = await intake.listRows({ tenantId: t, uploadId: upload.id });
    expect(rows.map((r) => [r.line, r.rowKey])).toEqual([
      [2, "SKU-5"],
      [3, "SKU-6"],
    ]);
  });
});

describe("escalation checks first, and spends nothing on what code (or nothing) needs", () => {
  it("a rule learned on another upload since the last check settles the group with no AI call", async () => {
    const db = await freshDb();
    const fake = fakeProvider(() => JSON.stringify({ kind: "map_value", field: "grade", raw: "Deluxe", value: "premium" }));
    const intake = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: fake } });
    const t = tenant();
    const file = csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "Deluxe", ""]);
    const first = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: file });
    const second = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: file });
    const [issue] = await intake.listIssues({ tenantId: t, uploadId: first.id });
    await intake.acceptProposal({ tenantId: t, issueId: issue!.id, remember: true, proposal: { kind: "map_value", field: "grade", raw: "Deluxe", value: "premium" } });
    const escalated = await intake.escalateIssues({ tenantId: t, uploadId: second.id, mayUseAi: true });
    expect(escalated).toMatchObject({ calls: 0, eligible: 0, upload: { status: "ready" } });
    expect(fake.calls()).toBe(0);
  });

  it("a warning-only group on an upload that is ready costs no call", async () => {
    const db = await freshDb();
    const fake = fakeProvider(() => JSON.stringify({ kind: "cannot_fix", sourceFixInstructions: "Remove it." }));
    const intake = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: csv(["SKU", "Supplier", "Price", "Internal ref"], ["A", "Basin Textiles", "1", "X-1"]) });
    expect(upload).toMatchObject({ status: "ready", counts: { blockingIssues: 0, openIssues: 1 } });
    const escalated = await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });
    expect(escalated).toMatchObject({ eligible: 0, calls: 0 });
    expect(fake.calls()).toBe(0);
  });

  it("a re-check that throws after the model answered still meters the call, and leaves the group open", async () => {
    const db = await freshDb();
    const down = { value: false };
    const target = defineIntakeTarget({
      key: "product_stock",
      label: "Product stock",
      commitMode: "partial",
      rowKey: "sku",
      fields: [
        { key: "sku", label: "SKU", type: "string", required: true },
        {
          key: "supplier",
          label: "Supplier",
          type: "ref",
          required: true,
          resolveRef: async () => {
            if (down.value) throw new Error("lookup db down");
            return SUPPLIERS;
          },
        },
      ],
      async commit() {},
    });
    const fake = fakeProvider(() => {
      down.value = true;
      return JSON.stringify({ kind: "remap_column", column: "Client", field: "supplier" });
    });
    const intake = createIntake({ db, targets: [target], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: csv(["SKU", "Client"], ["A", "Basin Textiles"]) });
    const escalated = await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });
    expect(escalated).toMatchObject({ calls: 1, outcomes: { error: 1 } });
    const events = await db.select().from(intakeEvents).where(and(eq(intakeEvents.uploadId, upload.id), eq(intakeEvents.type, "ai_call")));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ inputTokens: 210, outputTokens: 40, detail: { outcome: "error", error: expect.stringContaining("lookup db down") } });
    const column = (await intake.listIssues({ tenantId: t, uploadId: upload.id })).find((i) => i.kind === "unmapped_column")!;
    expect(column).toMatchObject({ status: "open", proposal: null, aiAttempts: 1 });
  });

  it("an answer never overwrites a decision a person made while the call was out", async () => {
    const db = await freshDb();
    const holder: { issueId?: string } = {};
    const fake = fakeProvider(async () => {
      await db.update(intakeIssues).set({ status: "rejected" }).where(eq(intakeIssues.id, holder.issueId!));
      return JSON.stringify({ kind: "map_value", field: "grade", raw: "Deluxe", value: "premium" });
    });
    const intake = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "Deluxe", ""]) });
    holder.issueId = (await intake.listIssues({ tenantId: t, uploadId: upload.id }))[0]!.id;
    await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });
    const [issue] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    expect(issue).toMatchObject({ status: "rejected", proposal: null, aiAttempts: 1 });
  });
});

describe("a claim whose process died is taken over after claimTimeoutMs", () => {
  it("a stuck 'checking' refuses until it's old, then any action lets it go", async () => {
    const db = await freshDb();
    let now = new Date("2026-01-01T00:00:00Z");
    const intake = createIntake({ db, targets: [stockTarget(hostStore())], now: () => now, claimTimeoutMs: 60_000 });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "", ""]) });
    // The process holding the claim was killed.
    await db.update(intakeUploads).set({ status: "checking", updatedAt: now }).where(eq(intakeUploads.id, upload.id));
    now = new Date(now.getTime() + 30_000);
    await expect(intake.recheck({ tenantId: t, uploadId: upload.id })).rejects.toMatchObject({ type: "STATUS_CONFLICT", details: { status: "checking" } });
    now = new Date(now.getTime() + 31_000);
    expect(await intake.recheck({ tenantId: t, uploadId: upload.id })).toMatchObject({ status: "ready" });
    const released = await db.select().from(intakeEvents).where(and(eq(intakeEvents.uploadId, upload.id), eq(intakeEvents.type, "claim_released")));
    expect(released).toHaveLength(1);
  });

  it("a stuck 'committing' with rows already in is let go to partially_committed, and the commit can finish", async () => {
    const db = await freshDb();
    const store = hostStore();
    let now = new Date("2026-01-01T00:00:00Z");
    const intake = createIntake({ db, targets: [stockTarget(store)], now: () => now, claimTimeoutMs: 60_000 });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "", ""], ["B", "Basin Textiles", "x", "", "", ""]) });
    await intake.commitUpload({ tenantId: t, uploadId: upload.id });
    await db.update(intakeUploads).set({ status: "committing", updatedAt: now }).where(eq(intakeUploads.id, upload.id));
    now = new Date(now.getTime() + 61_000);
    const done = await intake.commitUpload({ tenantId: t, uploadId: upload.id });
    expect(done).toMatchObject({ committed: 0, deferred: 1, upload: { status: "partially_committed" } });
  });
});

describe("row keys come from checked values", () => {
  it("'1' and '1.0' are the same position: the host's upsert sees one key", async () => {
    const db = await freshDb();
    const store = hostStore();
    const intake = createIntake({ db, targets: [optionsTarget(store)] });
    const t = tenant();
    for (const [a, b] of [
      ["1", "2"],
      ["1.0", "2.0"],
    ] as const) {
      const upload = await intake.upload({ tenantId: t, targetKey: "product_options", csv: csv(OPTION_HEADERS, ["P1", a, "Color", "Sage"], ["P1", b, "Size", "M"]) });
      await intake.commitUpload({ tenantId: t, uploadId: upload.id });
    }
    expect([...store.rows.keys()].map((k) => k.slice(t.length + 1)).sort()).toEqual(["P1\u001f1", "P1\u001f2"]);
  });
});

describe("corrections import only what they made ready, on an import already started", () => {
  it("on an upload nobody committed, a correction fixes and imports nothing", async () => {
    const db = await freshDb();
    const store = hostStore();
    const intake = createIntake({ db, targets: [stockTarget(store)] });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "", ""], ["B", "Basin Textiles", "x", "", "", ""]) });
    const result = await intake.reuploadCorrections({ tenantId: t, uploadId: upload.id, csv: csv(STOCK_HEADERS, ["B", "Basin Textiles", "2", "", "", ""]) });
    expect(result).toMatchObject({ replaced: 1, commit: null, upload: { status: "ready", counts: { ok: 2, committed: 0 } } });
    expect(store.calls).toHaveLength(0);
  });

  it("on a partly imported upload, only the corrected rows go in, and the upload stays partially_committed while rows wait", async () => {
    const db = await freshDb();
    const store = hostStore();
    const intake = createIntake({ db, targets: [stockTarget(store)] });
    const t = tenant();
    const upload = await intake.upload({
      tenantId: t,
      targetKey: "product_stock",
      csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "", ""], ["B", "Basin Textiles", "x", "", "", ""], ["C", "Basin Textiles", "y", "", "Deluxe", ""]),
    });
    await intake.commitUpload({ tenantId: t, uploadId: upload.id });
    // C's grade is fixed in the app (now ready, waiting); B is corrected by file.
    const grade = (await intake.listIssues({ tenantId: t, uploadId: upload.id })).find((i) => i.kind === "unknown_enum")!;
    const decided = await intake.acceptProposal({ tenantId: t, issueId: grade.id, proposal: { kind: "map_value", field: "grade", raw: "Deluxe", value: "premium" } });
    expect(decided.upload.status).toBe("partially_committed");
    const result = await intake.reuploadCorrections({ tenantId: t, uploadId: upload.id, csv: csv(STOCK_HEADERS, ["B", "Basin Textiles", "2", "", "", ""]) });
    expect(result.commit).toMatchObject({ committed: 1 });
    expect(store.calls.map((c) => c.map((r) => r.rowKey))).toEqual([["A"], ["B"]]);
    expect(result.upload).toMatchObject({ status: "partially_committed", counts: { committed: 2, deferred: 1 } });

    // A correction that leaves a row waiting keeps the status too.
    const again = await intake.reuploadCorrections({ tenantId: t, uploadId: upload.id, csv: csv(STOCK_HEADERS, ["C", "Basin Textiles", "still bad", "", "Deluxe", ""]) });
    expect(again).toMatchObject({ replaced: 1, commit: null, upload: { status: "partially_committed" } });
    expect((await intake.recheck({ tenantId: t, uploadId: upload.id })).status).toBe("partially_committed");
  });
});

describe("a person's decision on a group with no fix applied is one conditional write", () => {
  it("writes while the upload is reviewable and refuses while it's claimed", async () => {
    const db = await freshDb();
    const intake = createIntake({ db, targets: [stockTarget(hostStore())] });
    const t = tenant();
    const upload = await intake.upload({
      tenantId: t,
      targetKey: "product_stock",
      csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "Deluxe", ""], ["B", "Basin Textiles", "1", "", "Sample", ""]),
    });
    const issues = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    const p = issues.find((i) => i.rawValue === "Deluxe")!;
    const r = issues.find((i) => i.rawValue === "Sample")!;

    const marked = await intake.markNeedsSourceFix({ tenantId: t, issueId: p.id, instructions: "Use Premium.", userId: "u1" });
    expect(marked.issue).toMatchObject({ status: "needs_source_fix", decidedBy: "u1", proposal: { kind: "cannot_fix", sourceFixInstructions: "Use Premium.", source: "human" } });

    // Someone holds the claim (fresh, so it isn't taken over): the decision is refused and nothing is written.
    await db.update(intakeUploads).set({ status: "checking", updatedAt: new Date() }).where(eq(intakeUploads.id, upload.id));
    await expect(intake.rejectProposal({ tenantId: t, issueId: r.id })).rejects.toMatchObject({ type: "STATUS_CONFLICT", details: { status: "checking" } });
    expect((await intake.listIssues({ tenantId: t, uploadId: upload.id })).find((i) => i.id === r.id)!.status).toBe("open");
    await db.update(intakeUploads).set({ status: "needs_review" }).where(eq(intakeUploads.id, upload.id));
    const rejected = await intake.rejectProposal({ tenantId: t, issueId: r.id, note: "not now", userId: "u2" });
    expect(rejected.issue).toMatchObject({ status: "rejected", decidedBy: "u2" });
    expect(rejected.upload).toMatchObject({ status: "needs_review", counts: { issue: 2, blockingIssues: 2 } });
  });
});

describe("a transform is checked against its whole group (deliberately)", () => {
  it("one date no reading can parse keeps the group's transform out; leaving that row out lets it through", async () => {
    const db = await freshDb();
    const intake = createIntake({ db, targets: [stockTarget(hostStore())] });
    const t = tenant();
    const upload = await intake.upload({
      tenantId: t,
      targetKey: "product_stock",
      csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "12/31/2024", "", ""], ["B", "Basin Textiles", "1", "01/15/2024", "", ""], ["C", "Basin Textiles", "1", "2024/13/45", "", ""]),
    });
    const [dates] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    expect(dates).toMatchObject({ kind: "invalid_type", count: 3 });
    const fix = { kind: "transform", field: "restock_on", transform: "parse_date", params: { format: "MM/DD/YYYY" } };
    await expect(intake.acceptProposal({ tenantId: t, issueId: dates!.id, proposal: fix })).rejects.toMatchObject({
      type: "INVALID_PROPOSAL",
      details: { reason: expect.stringContaining('"2024/13/45"') },
    });
    await intake.excludeRows({ tenantId: t, uploadId: upload.id, rowIndexes: [2] });
    const accepted = await intake.acceptProposal({ tenantId: t, issueId: dates!.id, proposal: fix });
    expect(accepted.upload).toMatchObject({ status: "ready", counts: { fixed: 2, excluded: 1 } });
  });
});

describe("routes: only the table's own names", () => {
  it("constructor, toString and __proto__ are not actions", () => {
    expect(matchIntakeRoute("POST", "/x/v1/admin/uploads/abc/constructor")).toBeNull();
    expect(matchIntakeRoute("POST", "/x/v1/admin/issues/abc/toString")).toBeNull();
    expect(matchIntakeRoute("POST", "/x/v1/admin/uploads/abc/__proto__")).toBeNull();
    expect(matchIntakeRoute("POST", "/x/v1/admin/uploads/abc/commit")).toEqual({ kind: "upload-commit", id: "abc" });
  });
});
