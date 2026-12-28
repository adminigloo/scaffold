import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { createIntake } from "../engine.js";
import { IntakeError } from "../errors.js";
import { intakeEvents } from "../schema.js";
import { closeAll, csv, fakeProvider, freshDb, hostStore, STOCK_HEADERS, stockTarget, tenant, type ProblemSeen } from "./fixtures.js";

afterEach(closeAll);

/** An answer the fake gives: the first choice offered, whatever was asked. */
function mapToPremium(problem: ProblemSeen): string {
  return JSON.stringify({ kind: "map_value", field: problem.problem.field!.key, raw: problem.problem.value, value: "premium" });
}

describe("escalateIssues: only what failed, one call per issue group", () => {
  it("1,000 rows with the same unknown value cost ONE call, metered into intake_event", async () => {
    const db = await freshDb();
    const fake = fakeProvider(mapToPremium);
    const intake = createIntake({
      db,
      targets: [stockTarget(hostStore())],
      ai: { provider: fake, rates: { inputMicrosPerMTok: 1_000_000, outputMicrosPerMTok: 5_000_000 } },
    });
    const t = tenant();
    const rows = Array.from({ length: 1000 }, (_, i) => [`SKU-${i}`, "Basin Textiles", "10.00", "2024-01-01", "Deluxe", "no"]);
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", fileName: "big.csv", csv: csv(STOCK_HEADERS, ...rows) });
    expect(upload.status).toBe("needs_review");
    expect(upload.counts).toMatchObject({ rows: 1000, issue: 1000, openIssues: 1, blockingIssues: 1 });

    const result = await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });
    expect(fake.calls()).toBe(1);
    expect(result).toMatchObject({ mayUseAi: true, eligible: 1, calls: 1, outcomes: { applyable: 1 }, budget: { used: 1, limit: 25 } });
    // The prompt carried the closed list and a few rows, not the whole file.
    const seen = JSON.parse(fake.prompts[0]!.user) as ProblemSeen;
    expect(seen.problem).toMatchObject({ kind: "unknown_enum", value: "Deluxe", rowsAffected: 1000 });
    expect(seen.allowed.choices!.map((c) => c.value)).toEqual(["premium", "standard", "clearance"]);
    expect(seen.sampleRows).toHaveLength(3);
    expect(fake.prompts[0]!.system).toContain("Never invent one");

    const [issue] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    expect(issue).toMatchObject({ kind: "unknown_enum", count: 1000, status: "ai_proposed", aiAttempts: 1 });
    expect(issue!.proposal).toMatchObject({ kind: "map_value", value: "premium", source: "ai", applyable: true, advisory: false, model: "fake-model-1" });

    const events = await db.select().from(intakeEvents).where(and(eq(intakeEvents.uploadId, upload.id), eq(intakeEvents.type, "ai_call")));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ issueSignature: issue!.signature, model: "fake-model-1", inputTokens: 210, outputTokens: 40, costMicros: 410 });
    expect(events[0]!.ms).toBeGreaterThanOrEqual(0);
  });

  it("mayUseAi=false sends NOTHING: the fake is never called and the issues keep their own guidance", async () => {
    const db = await freshDb();
    const fake = fakeProvider(() => {
      throw new Error("the model must not be called");
    });
    const intake = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "Deluxe", ""]) });
    for (const mayUseAi of [false, "true", 1, undefined, null] as unknown[]) {
      const result = await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: mayUseAi as boolean });
      expect(result).toMatchObject({ mayUseAi: false, calls: 0, eligible: 1 });
    }
    expect(fake.calls()).toBe(0);
    const [issue] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    expect(issue).toMatchObject({ status: "open", proposal: null, aiAttempts: 0 });
    expect(issue!.guidance).toContain("Premium, Standard, Clearance");
    const off = await db.select().from(intakeEvents).where(and(eq(intakeEvents.uploadId, upload.id), eq(intakeEvents.type, "ai_off")));
    expect(off).toHaveLength(5);
    expect((await intake.getUpload({ tenantId: t, uploadId: upload.id }))!.aiCalls).toBe(0);

    // No provider at all: the same, even with mayUseAi true.
    const bare = createIntake({ db, targets: [stockTarget(hostStore())] });
    expect(await bare.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true })).toMatchObject({ mayUseAi: false, calls: 0 });
  });

  it("an answer naming an id or value that isn't on the closed list is thrown away", async () => {
    const db = await freshDb();
    const fake = fakeProvider((problem) =>
      problem.problem.kind === "unknown_ref"
        ? JSON.stringify({ kind: "map_value", field: "supplier", raw: problem.problem.value, refId: "sup_999" })
        : JSON.stringify({ kind: "map_value", field: "grade", raw: problem.problem.value, value: "deluxe" }),
    );
    const intake = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({
      tenantId: t,
      targetKey: "product_stock",
      csv: csv(STOCK_HEADERS, ["A", "Ridgeway Trading", "1", "", "Premium", ""], ["B", "Basin Textiles", "1", "", "Deluxe", ""]),
    });
    const result = await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });
    expect(fake.calls()).toBe(2);
    expect(result.outcomes).toEqual({ rejected: 2 });
    const issues = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    const ref = issues.find((i) => i.kind === "unknown_ref")!;
    expect(ref.status).toBe("needs_source_fix");
    expect(ref.proposal).toMatchObject({ kind: "cannot_fix", applyable: false, downgradedFrom: { refId: "sup_999" } });
    expect(ref.proposal!.reason).toContain('"sup_999"');
    expect((ref.proposal as { sourceFixInstructions: string }).sourceFixInstructions).toContain("Write Supplier exactly as it is on record");
    const grade = issues.find((i) => i.kind === "unknown_enum")!;
    expect(grade.proposal!.reason).toContain('"deluxe"');
    // Nothing was applied: both rows are still kept out.
    expect((await intake.getUpload({ tenantId: t, uploadId: upload.id }))!.counts).toMatchObject({ issue: 2, ok: 0 });
    // And accepting a thrown-away answer is refused.
    await expect(intake.acceptProposal({ tenantId: t, issueId: ref.id })).rejects.toMatchObject({ type: "INVALID_PROPOSAL" });
  });

  it("re-verify: a fix that doesn't make the rows pass is downgraded to cannot_fix with the validator's reason", async () => {
    const db = await freshDb();
    // US order for a file written day-first: 31/12/2024 isn't a date that way.
    const fake = fakeProvider(() => JSON.stringify({ kind: "transform", field: "restock_on", transform: "parse_date", params: { format: "MM/DD/YYYY" } }));
    const intake = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({
      tenantId: t,
      targetKey: "product_stock",
      csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "31/12/2024", "", ""], ["B", "Basin Textiles", "1", "28/02/2024", "", ""]),
    });
    const result = await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });
    expect(result.outcomes).toEqual({ downgraded: 1 });
    const [issue] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    expect(issue!.status).toBe("needs_source_fix");
    expect(issue!.proposal).toMatchObject({ kind: "cannot_fix", applyable: false, downgradedFrom: { kind: "transform", params: { format: "MM/DD/YYYY" } } });
    expect(issue!.proposal!.reason).toContain("still there");
    expect(issue!.proposal!.reason).toContain("isn't a date written MM/DD/YYYY");

    // The right format passes the same re-check and is offered as applyable.
    const right = fakeProvider(() => JSON.stringify({ kind: "transform", field: "restock_on", transform: "parse_date", params: { format: "DD/MM/YYYY" } }));
    const intake2 = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: right } });
    const again = await intake2.upload({ tenantId: t, targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["C", "Basin Textiles", "1", "31/12/2024", "", ""]) });
    expect((await intake2.escalateIssues({ tenantId: t, uploadId: again.id, mayUseAi: true })).outcomes).toEqual({ applyable: 1 });
    const [ok] = await intake2.listIssues({ tenantId: t, uploadId: again.id });
    const accepted = await intake2.acceptProposal({ tenantId: t, issueId: ok!.id });
    expect(accepted.issue.status).toBe("resolved");
    expect(accepted.upload).toMatchObject({ status: "ready", counts: { fixed: 1, issue: 0 } });
    const [row] = await intake2.listRows({ tenantId: t, uploadId: again.id });
    expect(row!.values).toMatchObject({ restock_on: "2024-12-31" });
  });

  it("a remap that turns up new failures in the column is downgraded too", async () => {
    const db = await freshDb();
    const fake = fakeProvider(() => JSON.stringify({ kind: "remap_column", column: "Selling at", field: "price" }));
    const intake = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({
      tenantId: t,
      targetKey: "product_stock",
      csv: csv(["SKU", "Supplier", "Selling at"], ["A", "Basin Textiles", "ten dollars"]),
    });
    const result = await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });
    expect(result.outcomes).toEqual({ downgraded: 1 });
    const issue = (await intake.listIssues({ tenantId: t, uploadId: upload.id })).find((i) => i.kind === "unmapped_column")!;
    expect(issue.proposal!.reason).toContain("the rows still don't pass");
    expect(issue.proposal!.reason).toContain('"ten dollars"');
  });

  it("the budget caps calls per upload; once spent, the next escalation is refused without a call", async () => {
    const db = await freshDb();
    const fake = fakeProvider(mapToPremium);
    const intake = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: fake, maxCalls: 2 } });
    const t = tenant();
    const grades = ["Deluxe", "Outlet", "Sample", "Demo", "Seconds"];
    const upload = await intake.upload({
      tenantId: t,
      targetKey: "product_stock",
      csv: csv(STOCK_HEADERS, ...grades.map((grade, i) => [`I${i}`, "Basin Textiles", "1", "", grade, ""])),
    });
    const first = await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });
    expect(first).toMatchObject({ eligible: 5, calls: 2, skippedForBudget: 3, budget: { used: 2, limit: 2 } });
    expect(fake.calls()).toBe(2);
    const issues = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    expect(issues.filter((i) => i.status === "open" && i.proposal === null)).toHaveLength(3);

    const refused = await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true }).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(IntakeError);
    expect(refused).toMatchObject({ type: "AI_BUDGET_EXCEEDED", details: { used: 2, limit: 2 } });
    expect(fake.calls()).toBe(2);
    // The refusal let go of the upload.
    expect((await intake.getUpload({ tenantId: t, uploadId: upload.id }))!.status).toBe("needs_review");
  });

  it("calls run at most maxConcurrency at once, and a slow one is abandoned at the timeout", async () => {
    const db = await freshDb();
    const fake = fakeProvider(mapToPremium, { delayMs: 30 });
    const intake = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: fake, maxConcurrency: 2 } });
    const t = tenant();
    const grades = ["Deluxe", "Outlet", "Sample", "Demo", "Seconds", "Bulk"];
    const upload = await intake.upload({
      tenantId: t,
      targetKey: "product_stock",
      csv: csv(STOCK_HEADERS, ...grades.map((grade, i) => [`I${i}`, "Basin Textiles", "1", "", grade, ""])),
    });
    const result = await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });
    expect(result.calls).toBe(6);
    expect(fake.peak()).toBe(2);

    const slow = fakeProvider(mapToPremium, { delayMs: 500 });
    const impatient = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: slow, timeoutMs: 20 } });
    const other = await impatient.upload({ tenantId: t, targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["Z", "Basin Textiles", "1", "", "Deluxe", ""]) });
    const timedOut = await impatient.escalateIssues({ tenantId: t, uploadId: other.id, mayUseAi: true });
    expect(timedOut.outcomes).toEqual({ timeout: 1 });
    const [issue] = await impatient.listIssues({ tenantId: t, uploadId: other.id });
    // Still open with no proposal: a later escalation may ask again (it costs a call from the budget).
    expect(issue).toMatchObject({ status: "open", proposal: null, aiAttempts: 1 });
  });

  it("reads an answer wrapped in prose and code fences, and treats an unreadable one as cannot_fix", async () => {
    const db = await freshDb();
    let n = 0;
    const fake = fakeProvider((problem) => {
      n += 1;
      return n === 1 ? `Sure! Here you go:\n\`\`\`json\n${mapToPremium(problem)}\n\`\`\`\nHope that helps.` : "I think it's premium, probably.";
    });
    const intake = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: fake, maxConcurrency: 1 } });
    const t = tenant();
    const upload = await intake.upload({
      tenantId: t,
      targetKey: "product_stock",
      csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "Deluxe", ""], ["B", "Basin Textiles", "1", "", "Deluxe", ""], ["C", "Basin Textiles", "1", "", "Sample", ""]),
    });
    const result = await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });
    expect(result.outcomes).toEqual({ applyable: 1, unparseable: 1 });
  });

  it("an advisory proposal (a new choice) is never applyable", async () => {
    const db = await freshDb();
    const fake = fakeProvider((problem) => JSON.stringify({ kind: "new_enum_value", field: "grade", value: "deluxe", label: problem.problem.value }));
    const intake = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "Deluxe", ""]) });
    expect((await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true })).outcomes).toEqual({ advisory: 1 });
    const [issue] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    expect(issue).toMatchObject({ status: "ai_proposed", proposal: { kind: "new_enum_value", advisory: true, applyable: false } });
    // A person may accept it (they add the choice in the app); until then the row stays out.
    const accepted = await intake.acceptProposal({ tenantId: t, issueId: issue!.id });
    expect(accepted.issue.status).toBe("accepted");
    expect(accepted.upload.counts).toMatchObject({ issue: 1, ok: 0 });
  });
});
