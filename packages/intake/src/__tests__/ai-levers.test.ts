import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { allowListFor, buildEscalationPrompt, checkAgainstAllowList, escalationCandidates, HOW_TO_CHOOSE_RULE, INTAKE_SYSTEM_PROMPT, PROMPT_LIMITS, type EscalationIssue } from "../ai.js";
import { checkTable, describeProposal, type CheckRow } from "../check.js";
import { parseCsv } from "../csv.js";
import { buildDeferredCsv } from "../deferred.js";
import { createIntake } from "../engine.js";
import { editDistance, FUZZY_THRESHOLD, isNearSpelling, jaroWinkler, resolveLadder } from "../ladder.js";
import { meetsConfidence, parseProposal } from "../proposals.js";
import { intakeEvents } from "../schema.js";
import { defineIntakeTarget, type IntakeField, type IntakeTargetDefinition } from "../target.js";
import { CLOSE_SPELLING_WORDS, withoutRowNumbers } from "../words.js";
import { closeAll, fakeProvider, freshDb, hostStore, STOCK_HEADERS, stockTarget, SUPPLIERS, tenant, csv as csvOf, type ProblemSeen } from "./fixtures.js";

afterEach(closeAll);

/**
 * THE AI LEVERS (0.3): what a host can tell the model, what it hears back,
 * and the close-spelling rules for a short closed list. Every model here is
 * the scripted fake from fixtures.ts; nothing calls a real AI API.
 */

const ctx = { tenantId: "t1", targetKey: "jobs", uploadId: null };
const base = { commitMode: "partial" as const, commit: async () => undefined };

function rowsOf(text: string): { headers: string[]; rows: CheckRow[] } {
  const table = parseCsv(text);
  return {
    headers: [...table.headers],
    rows: table.rows.map((cells, rowIndex) => ({ rowIndex, line: table.lines[rowIndex]!, raw: Object.fromEntries(table.headers.map((h, i) => [h, cells[i] ?? ""])) })),
  };
}

/** A shade dealer's job steps, in the order the work goes. */
const STEPS = [
  { value: "lead", label: "Lead", description: "First call or inquiry; windows not measured yet." },
  { value: "measured", label: "Measured", description: "Windows measured; no quote sent yet." },
  { value: "quoted", label: "Quoted", description: "Quote sent; waiting for the client's yes." },
  { value: "ordered", label: "Ordered", description: "Client said yes; shades ordered from the supplier, not in yet." },
  { value: "received", label: "Received", description: "Shades in from the supplier; not installed yet.", aliases: ["in stock", "arrived", "recibido"] },
  { value: "installed", label: "Installed", description: "Shades are up; not billed yet." },
  { value: "invoiced", label: "Invoiced", description: "Billed; not paid yet." },
  { value: "paid", label: "Paid", description: "Paid in full." },
];

const HOW_TO_CHOOSE = [
  "Pick the step this job has most likely reached, from its words and the rest of the row.",
  "Done, Complete, Completed, Finished: installed, unless the words say invoiced or billed (invoiced) or paid (paid).",
  "In progress, Active, Upcoming: ordered.",
  "Late, Past due install: received.",
  "Requires invoicing, Ready to bill: installed.",
  "Archived: paid.",
  "Needs quote, Waiting on quote: measured. On hold: lead, unless its words name a later step.",
  "Cancelled, Lost, Declined, No sale: the job didn't go ahead; answer leave_out.",
  "Answer cannot_fix otherwise only when the words give no clue how far the job got.",
];

function jobsDefinition(status: Partial<IntakeField> = {}): IntakeTargetDefinition {
  return {
    ...base,
    key: "jobs",
    label: "Past jobs",
    rowKey: "job",
    fields: [
      { key: "job", label: "Job", type: "string", required: true },
      { key: "status", label: "Status", type: "enum", enumValues: STEPS, ...status } as IntakeField,
      { key: "address", label: "Address", type: "string" },
    ],
  };
}
const jobs = (status: Partial<IntakeField> = {}) => defineIntakeTarget(jobsDefinition(status));
const JOB_HEADERS = ["Job", "Status", "Address"];

function enumIssue(value: string, rowIndexes: readonly number[] = [9]): EscalationIssue {
  return {
    signature: `unknown_enum:status:${value.toLowerCase()}`,
    kind: "unknown_enum",
    scope: "cell",
    column: "Status",
    field: "status",
    rawValue: value,
    rowIndexes,
    message: `"${value}" isn't one of the choices for Status.`,
    guidance: `Change "${value}" to one of the choices, in your file, then upload the corrections.`,
    context: { examples: [value] },
  };
}

type Sent = ProblemSeen;

describe("#19 a close spelling on a closed list is a NEAR spelling", () => {
  const candidates = STEPS.map((s) => ({ id: s.value, names: [s.value, s.label], aliases: s.aliases ?? [] }));

  it("edit distance counts a swap of two neighbours as one, and stops early past its limit", () => {
    expect(editDistance("measured", "mesured")).toBe(1);
    expect(editDistance("received", "recieved")).toBe(1);
    expect(editDistance("archived", "received")).toBe(3);
    expect(editDistance("archived", "received", 2)).toBe(3);
    expect(editDistance("a".repeat(5000), "paid", 2)).toBe(3);
    expect(editDistance("", "abc")).toBe(3);
  });

  it("\"Archived\" is similar to Received's alias \"Arrived\" by Jaro-Winkler, but no near spelling of it", () => {
    // One dealer app's staging file: Received answers to "arrived", and Jaro-Winkler put "Archived" at 0.895.
    expect(jaroWinkler("archived", "arrived")).toBeGreaterThanOrEqual(FUZZY_THRESHOLD);
    expect(editDistance("archived", "arrived")).toBe(2);
    expect(isNearSpelling("Archived", "Arrived")).toBe(false);
    expect(isNearSpelling("Archived", "Received")).toBe(false);
    expect(isNearSpelling("Instald", "Installed")).toBe(true);
    expect(isNearSpelling("Ordred", "Ordered")).toBe(true);
    expect(isNearSpelling("Payed", "Paid")).toBe(false);
    expect(resolveLadder("Archived", { candidates })).toMatchObject({ id: "received", method: "fuzzy" });
    const near = resolveLadder("Archived", { candidates, near: true });
    expect(near).toMatchObject({ id: null, method: "unresolved", runnerUp: { id: "received" } });
  });

  it('"Mesured" and "Measured - waiting on quote" are still Measured; a text naming two steps is neither', () => {
    expect(resolveLadder("Mesured", { candidates, near: true })).toMatchObject({ id: "measured", method: "fuzzy" });
    expect(resolveLadder("Measured - waiting on quote", { candidates, near: true })).toMatchObject({ id: "measured", method: "fuzzy" });
    expect(isNearSpelling("Measured - waiting on quote", "Measured")).toBe(true);
    expect(resolveLadder("Measured, not quoted yet", { candidates, near: true }).id).toBeNull();
  });

  it("is an enum's default; fuzzyRule \"similar\" keeps 0.2's rule, and a ref keeps it unless asked", async () => {
    const file = rowsOf(csvOf(JOB_HEADERS, ["J1", "Archived", ""], ["J2", "Mesured", ""], ["J3", "Measured - waiting on quote", ""]));
    const near = await checkTable({ target: jobs(), ...file, ctx });
    expect(near.rows.map((r) => r.values["status"])).toEqual([null, "measured", "measured"]);
    expect(near.issues[0]).toMatchObject({ kind: "unknown_enum", rawValue: "Archived", context: { nearest: { id: "received" } } });
    const similar = await checkTable({ target: jobs({ fuzzyRule: "similar" }), ...file, ctx });
    expect(similar.rows.map((r) => r.values["status"])).toEqual(["received", "measured", "measured"]);

    // A ref is unchanged unless it asks for "near".
    const supplierCtx = { tenantId: "t1", targetKey: "product_stock", uploadId: null };
    const stock = rowsOf(csvOf(STOCK_HEADERS, ["A", "Basin Textile Company", "1.00", "", "", ""]));
    const similarRef = await checkTable({ target: stockTarget(hostStore()), ...stock, ctx: supplierCtx });
    expect(similarRef.rows[0]!.values["supplier"]).toBe("sup_1");
    const definition = (field: Partial<IntakeField>) =>
      defineIntakeTarget({ ...base, key: "s", label: "S", fields: [{ key: "supplier", label: "Supplier", type: "ref", resolveRef: async () => SUPPLIERS, ...field } as IntakeField] });
    const nearRef = await checkTable({ target: definition({ fuzzyRule: "near" }), headers: ["Supplier"], rows: [{ rowIndex: 0, line: 2, raw: { Supplier: "Basin Textile Company" } }], ctx: supplierCtx });
    expect(nearRef.rows[0]!.values["supplier"]).toBeNull();
    expect((await checkTable({ target: definition({ fuzzyRule: "near" }), headers: ["Supplier"], rows: [{ rowIndex: 0, line: 2, raw: { Supplier: "Basin Textils" } }], ctx: supplierCtx })).rows[0]!.values["supplier"]).toBe("sup_1");
  });

  it("a field may set its own bar (fuzzyThreshold)", async () => {
    const file = rowsOf(csvOf(JOB_HEADERS, ["J1", "Mesured", ""]));
    expect((await checkTable({ target: jobs({ fuzzyThreshold: 0.99 }), ...file, ctx })).rows[0]!.values["status"]).toBeNull();
    expect((await checkTable({ target: jobs({ fuzzyThreshold: 0.9 }), ...file, ctx })).rows[0]!.values["status"]).toBe("measured");
  });

  it("a target that misuses the new settings is refused at start-up", () => {
    const string = (extra: Record<string, unknown>) => () =>
      defineIntakeTarget({ ...base, key: "x", label: "X", fields: [{ key: "name", label: "Name", type: "string", ...extra } as IntakeField] });
    expect(string({ fuzzyThreshold: 0.9 })).toThrow(/only an enum or ref field has a fuzzyThreshold/);
    expect(string({ fuzzyRule: "near" })).toThrow(/only an enum or ref field has a fuzzyRule/);
    expect(string({ offerLeaveOut: true })).toThrow(/only an enum or ref field can offer leave_out/);
    expect(() => jobs({ fuzzyThreshold: 0 })).toThrow(/fuzzyThreshold is a number above 0, at most 1/);
    expect(() => jobs({ fuzzyThreshold: 1.5 })).toThrow(/at most 1/);
    expect(() => jobs({ fuzzyRule: "loose" as "near" })).toThrow(/fuzzyRule is "near" or "similar"/);
    expect(() => jobs({ aiGuidance: "pick one" as unknown as string[] })).toThrow(/aiGuidance is a list of sentences/);
  });
});

describe("#8 a close spelling held for a person is worded by what it is close to", () => {
  const suggestTarget = () =>
    defineIntakeTarget({
      ...base,
      key: "jobs",
      label: "Past jobs",
      rowKey: "job",
      fuzzyColumns: "suggest",
      fields: [
        { key: "job", label: "Job", type: "string", required: true },
        { key: "status", label: "Status", type: "enum", fuzzy: "suggest", enumValues: STEPS },
        { key: "supplier", label: "Supplier", type: "ref", fuzzy: "suggest", resolveRef: async () => SUPPLIERS },
        { key: "notes", label: "Notes", type: "string" },
      ],
    });
  const FILE = csvOf(["Job", "Status", "Supplier", "Notse"], ["J1", "Mesured", "Basin Textils", "x"]);

  async function explanations(words?: Parameters<typeof createIntake>[0]["words"]) {
    const db = await freshDb();
    const intake = createIntake({ db, targets: [suggestTarget()], ...(words ? { words } : {}) });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "jobs", csv: FILE });
    const issues = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    const of = (kind: string) => issues.find((i) => i.kind === kind)?.proposal?.explanation;
    return { column: of("unmapped_column"), enum: of("unknown_enum"), ref: of("unknown_ref") };
  }

  it("a choice is close to one of the choices, a record is a record you have, a heading is a name", async () => {
    expect(await explanations()).toEqual({
      column: "A close spelling of an existing name; it waits for your OK.",
      enum: "Its wording is close to one of the choices; it waits for your OK.",
      ref: "A close spelling of a record you have; it waits for your OK.",
    });
    expect(CLOSE_SPELLING_WORDS.enum).toBe("Its wording is close to one of the choices; it waits for your OK.");
  });

  it("the host's own words win, as a sentence or made from the field", async () => {
    expect(
      await explanations({ closeSpelling: { ref: (field) => `A close spelling of a ${field.label.toLowerCase()} you have; it waits for your OK.`, enum: "Close to a job step; it waits for your OK." } }),
    ).toEqual({
      column: CLOSE_SPELLING_WORDS.column,
      enum: "Close to a job step; it waits for your OK.",
      ref: "A close spelling of a supplier you have; it waits for your OK.",
    });
    const db = await freshDb();
    expect(() => createIntake({ db, targets: [suggestTarget()], words: { closeSpelling: { status: "x" } as never } })).toThrow(/has no "status"/);
  });
});

describe("#19 a close spelling a person says no to goes to the AI", () => {
  const target = () => jobs({ fuzzy: "suggest" });

  it("the suggestion goes, the problem stays open and AI-eligible, and the same spelling isn't offered again", async () => {
    const db = await freshDb();
    const fake = fakeProvider((p) => JSON.stringify({ kind: "map_value", field: "status", raw: p.problem.value, value: "lead", confidence: "medium", explanation: "Mesured here was a lead." }));
    const intake = createIntake({ db, targets: [target()], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "jobs", csv: csvOf(JOB_HEADERS, ["J1", "Mesured", ""]) });
    const [held] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    expect(held).toMatchObject({ status: "open", proposal: { source: "code", value: "measured" } });
    expect(await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true })).toMatchObject({ eligible: 0, calls: 0 });

    const no = await intake.rejectProposal({ tenantId: t, issueId: held!.id, userId: "u1" });
    expect(no.issue).toMatchObject({ status: "open", proposal: null, decidedBy: "u1", context: { declined: { id: "measured" }, nearest: { id: "measured" } } });
    expect(no.issue.context.suggestion).toBeUndefined();
    expect(no.issue.message).toBe('"Mesured" isn\'t one of the choices for Status.');
    // Pure selection agrees: no proposal, open, so the AI may be asked.
    const open = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    expect(escalationCandidates(target(), open.map((i) => ({ ...i, hasProposal: i.proposal !== null })), new Set(["job", "status"]))).toHaveLength(1);
    // A re-check doesn't bring the suggestion back.
    await intake.recheck({ tenantId: t, uploadId: upload.id });
    expect((await intake.listIssues({ tenantId: t, uploadId: upload.id }))[0]).toMatchObject({ status: "open", proposal: null, context: { declined: { id: "measured" } } });

    const asked = await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });
    expect(asked).toMatchObject({ eligible: 1, calls: 1, outcomes: { applyable: 1 } });
    const sent = JSON.parse(fake.prompts[0]!.user) as Sent;
    expect(sent.problem.personRejected).toBe("measured");
    expect((await intake.listIssues({ tenantId: t, uploadId: upload.id }))[0]!.proposal).toMatchObject({ source: "ai", value: "lead", confidence: "medium" });

    const events = await db.select().from(intakeEvents).where(and(eq(intakeEvents.uploadId, upload.id), eq(intakeEvents.type, "proposal_rejected")));
    expect(events[0]!.detail).toMatchObject({ source: "code", declined: "measured" });
  });

  it("rejecting the AI's own suggestion is unchanged: it stays, and the group isn't asked again", async () => {
    const db = await freshDb();
    const fake = fakeProvider((p) => JSON.stringify({ kind: "map_value", field: "status", raw: p.problem.value, value: "paid" }));
    const intake = createIntake({ db, targets: [jobs()], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "jobs", csv: csvOf(JOB_HEADERS, ["J1", "Archived", ""]) });
    await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });
    const [issue] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    const no = await intake.rejectProposal({ tenantId: t, issueId: issue!.id });
    expect(no.issue).toMatchObject({ status: "rejected", proposal: { source: "ai", value: "paid" } });
    expect((await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true })).eligible).toBe(0);
  });
});

describe("#13 what the host tells the model", () => {
  it("(a) each choice's description is sent as `means`, within a budget", () => {
    const target = jobs();
    const issue = enumIssue("Done");
    const allow = allowListFor(target, issue, new Set())!;
    const sent = JSON.parse(buildEscalationPrompt(target, issue, allow, []).user) as Sent;
    expect(sent.allowed.choices).toEqual(STEPS.map((s) => ({ value: s.value, label: s.label, means: s.description })));

    // Long descriptions are clipped, and a long list stops carrying them once the budget is spent.
    const many = Array.from({ length: 200 }, (_, i) => ({ value: `c${i}`, label: `C${i}`, description: "x".repeat(500) }));
    const wide = defineIntakeTarget({ ...base, key: "w", label: "W", fields: [{ key: "status", label: "Status", type: "enum", enumValues: many }] });
    const choices = (JSON.parse(buildEscalationPrompt(wide, issue, allowListFor(wide, issue, new Set())!, []).user) as Sent).allowed.choices!;
    expect(choices[0]!.means).toHaveLength(PROMPT_LIMITS.meansChars);
    const meansChars = choices.reduce((n, c) => n + (c.means?.length ?? 0), 0);
    expect(meansChars).toBeLessThanOrEqual(PROMPT_LIMITS.meansTotalChars);
    expect(choices.at(-1)!.means).toBeUndefined();
  });

  it("(b) the field's aiGuidance is sent as howToChoose with that field's problems only, with a rule to follow it", () => {
    const target = jobs({ aiGuidance: HOW_TO_CHOOSE });
    const issue = enumIssue("Done");
    const prompt = buildEscalationPrompt(target, issue, allowListFor(target, issue, new Set())!, []);
    expect((JSON.parse(prompt.user) as Sent).howToChoose).toEqual(HOW_TO_CHOOSE);
    expect(prompt.system).toBe(`${INTAKE_SYSTEM_PROMPT}\n${HOW_TO_CHOOSE_RULE}`);

    const other: EscalationIssue = { ...enumIssue("x"), kind: "unmapped_column", field: null, column: "Crew", rawValue: "Crew", signature: "unmapped_column:crew" };
    const plain = buildEscalationPrompt(target, other, allowListFor(target, other, new Set(["job", "status"]))!, []);
    expect((JSON.parse(plain.user) as Sent).howToChoose).toBeUndefined();
    expect(plain.system).toBe(INTAKE_SYSTEM_PROMPT);

    const long = jobs({ aiGuidance: Array.from({ length: 40 }, () => "y".repeat(900)) });
    const clipped = (JSON.parse(buildEscalationPrompt(long, issue, allowListFor(long, issue, new Set())!, []).user) as Sent).howToChoose!;
    expect(clipped).toHaveLength(PROMPT_LIMITS.guidanceLines);
    expect(clipped[0]).toHaveLength(PROMPT_LIMITS.guidanceLineChars);
  });

  it("(c) the host's context ends the system rules, through the engine too", async () => {
    const target = jobs();
    const issue = enumIssue("Done");
    const context = "This business is a window shade dealer. A person sees every fix you suggest and must press Accept before it is used.";
    const prompt = buildEscalationPrompt(target, issue, allowListFor(target, issue, new Set())!, [], { context });
    expect(prompt.system).toBe(`${INTAKE_SYSTEM_PROMPT}\n${context}`);
    expect(buildEscalationPrompt(target, issue, allowListFor(target, issue, new Set())!, [], { context: "z".repeat(5000) }).system).toHaveLength(
      INTAKE_SYSTEM_PROMPT.length + 1 + PROMPT_LIMITS.contextChars,
    );

    const db = await freshDb();
    const fake = fakeProvider(() => JSON.stringify({ kind: "cannot_fix", sourceFixInstructions: "Write a step." }));
    const intake = createIntake({ db, targets: [target], ai: { provider: fake, context } });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "jobs", csv: csvOf(JOB_HEADERS, ["J1", "Done", ""]) });
    await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });
    expect(fake.prompts[0]!.system.endsWith(context)).toBe(true);
    expect(() => createIntake({ db, targets: [target], ai: { provider: fake, context: 5 as unknown as string } })).toThrow(/ai.context/);
  });

  it("the guided prompt stays small: a dealer's eight steps, nine rules and a context line add under 2,000 characters", () => {
    const issue = enumIssue("Done");
    const plainTarget = defineIntakeTarget({ ...jobsDefinition(), fields: jobsDefinition().fields.map((f) => (f.key === "status" ? { ...f, enumValues: STEPS.map(({ value, label }) => ({ value, label })) } : f)) });
    const guided = jobs({ aiGuidance: HOW_TO_CHOOSE });
    const samples = [{ rowIndex: 9, line: 11, raw: { Job: "J1", Status: "Done", Address: "1597 N Redwood Ln" } }];
    const size = (p: { system: string; user: string }) => p.system.length + p.user.length;
    const plain = size(buildEscalationPrompt(plainTarget, issue, allowListFor(plainTarget, issue, new Set())!, samples));
    const full = size(
      buildEscalationPrompt(guided, issue, allowListFor(guided, issue, new Set())!, samples, { context: "This business is a window shade dealer; a person accepts every fix." }),
    );
    expect(full - plain).toBeGreaterThan(0);
    expect(full - plain).toBeLessThan(2_000);
  });
});

describe("#13 (d) the model's confidence", () => {
  it("is read leniently, kept on the suggestion and in the event, and never a reason to refuse an answer", async () => {
    expect(parseProposal({ kind: "map_value", field: "status", raw: "Done", value: "installed", confidence: " High " })).toMatchObject({ confidence: "high" });
    expect(parseProposal({ kind: "map_value", field: "status", raw: "Done", value: "installed", confidence: "certain" })).not.toHaveProperty("confidence");
    expect(parseProposal({ kind: "map_value", field: "status", raw: "Done", value: "installed", confidence: 7 })).not.toHaveProperty("confidence");
    expect(meetsConfidence(undefined, "low")).toBe(true);
    expect(meetsConfidence(undefined, "medium")).toBe(false);
    expect(meetsConfidence("high", "medium")).toBe(true);

    const db = await freshDb();
    const fake = fakeProvider((p) => JSON.stringify({ kind: "map_value", field: "status", raw: p.problem.value, value: "installed", confidence: "HIGH", explanation: "Done means the shades are up." }));
    const intake = createIntake({ db, targets: [jobs()], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "jobs", csv: csvOf(JOB_HEADERS, ["J1", "Done", ""]) });
    await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });
    const [issue] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    expect(issue).toMatchObject({ status: "ai_proposed", proposal: { value: "installed", confidence: "high", applyable: true } });
    const [event] = await db.select().from(intakeEvents).where(and(eq(intakeEvents.uploadId, upload.id), eq(intakeEvents.type, "ai_call")));
    expect(event!.detail).toMatchObject({ outcome: "applyable", confidence: "high" });
    expect(fake.prompts[0]!.system).toContain('"confidence": "high", "medium" or "low"');
    const accepted = await intake.acceptProposal({ tenantId: t, issueId: issue!.id });
    expect(accepted.issue.applied?.proposal).toMatchObject({ value: "installed", confidence: "high" });
  });

  it("below the host's floor (or not said, with a floor set) a suggestion becomes cannot_fix", async () => {
    const db = await freshDb();
    const said: Record<string, string | undefined> = { Done: "low", Finished: undefined, Complete: "medium" };
    const fake = fakeProvider((p) =>
      JSON.stringify({ kind: "map_value", field: "status", raw: p.problem.value, value: "installed", ...(said[p.problem.value!] ? { confidence: said[p.problem.value!] } : {}) }),
    );
    const intake = createIntake({ db, targets: [jobs()], ai: { provider: fake, minConfidence: "medium" } });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "jobs", csv: csvOf(JOB_HEADERS, ["J1", "Done", ""], ["J2", "Finished", ""], ["J3", "Complete", ""]) });
    const result = await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });
    expect(result.outcomes).toEqual({ downgraded: 2, applyable: 1 });
    const issues = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    const by = (value: string) => issues.find((i) => i.rawValue === value)!;
    expect(by("Done")).toMatchObject({ status: "needs_source_fix", proposal: { kind: "cannot_fix", applyable: false, downgradedFrom: { value: "installed", confidence: "low" } } });
    expect(by("Done").proposal!.reason).toBe("The AI wasn't sure enough of its suggestion (it said low), so it wasn't used.");
    expect(by("Finished").proposal!.reason).toBe("The AI wasn't sure enough of its suggestion (it didn't say how sure it was), so it wasn't used.");
    expect(by("Complete")).toMatchObject({ status: "ai_proposed", proposal: { applyable: true, confidence: "medium" } });
    expect(() => createIntake({ db, targets: [jobs()], ai: { provider: fake, minConfidence: "sure" as "high" } })).toThrow(/ai.minConfidence/);
  });
});

describe("#13 (e) leave_out: rows that aren't going ahead, left out only on a person's yes", () => {
  it("is offered only on a field that asks for it", () => {
    const issue = enumIssue("Cancelled");
    expect(allowListFor(jobs(), issue, new Set())!.kinds).toEqual(["map_value", "new_enum_value", "cannot_fix"]);
    expect(allowListFor(jobs({ offerLeaveOut: true }), issue, new Set())!.kinds).toEqual(["map_value", "new_enum_value", "leave_out", "cannot_fix"]);
    expect(allowListFor(jobs({ offerLeaveOut: true, allowNewValues: false }), issue, new Set())!.kinds).toEqual(["map_value", "leave_out", "cannot_fix"]);
    const answer = { kind: "leave_out" as const, field: "status", raw: "cancelled", explanation: "The job didn't go ahead." };
    expect(checkAgainstAllowList(answer, allowListFor(jobs(), issue, new Set())!, jobs())).toMatchObject({ ok: false });
    expect(checkAgainstAllowList(answer, allowListFor(jobs({ offerLeaveOut: true }), issue, new Set())!, jobs({ offerLeaveOut: true }))).toEqual({
      ok: true,
      proposal: { kind: "leave_out", field: "status", raw: "Cancelled", explanation: "The job didn't go ahead." },
    });
    expect(describeProposal(answer, jobs())).toBe('Leave out the rows whose Status is "cancelled": they aren\'t going ahead.');
  });

  it("the AI's leave_out waits; Accept leaves exactly those rows out and the rest go in", async () => {
    const db = await freshDb();
    const fake = fakeProvider((p) => JSON.stringify({ kind: "leave_out", field: "status", raw: p.problem.value, confidence: "high", explanation: "The job didn't go ahead." }));
    const intake = createIntake({ db, targets: [jobs({ offerLeaveOut: true })], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "jobs", csv: csvOf(JOB_HEADERS, ["J1", "Cancelled", ""], ["J2", "Paid", ""], ["J3", "cancelled", ""]) });
    expect(upload.counts).toMatchObject({ ok: 1, issue: 2 });
    expect((await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true })).outcomes).toEqual({ applyable: 1 });
    const [issue] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    expect(issue).toMatchObject({ status: "ai_proposed", proposal: { kind: "leave_out", applyable: true, confidence: "high" } });
    // Nothing is left out yet.
    expect((await intake.listRows({ tenantId: t, uploadId: upload.id, status: "excluded" })).length).toBe(0);

    const yes = await intake.acceptProposal({ tenantId: t, issueId: issue!.id });
    expect(yes.upload).toMatchObject({ status: "ready", counts: { ok: 1, excluded: 2, issue: 0, blockingIssues: 0 } });
    expect(yes.issue).toMatchObject({ status: "resolved", applied: { proposal: { kind: "leave_out" }, rows: [0, 2] } });
    const events = await db.select().from(intakeEvents).where(and(eq(intakeEvents.uploadId, upload.id), eq(intakeEvents.type, "rows_excluded")));
    expect(events[0]!.detail).toMatchObject({ rowIndexes: [0, 2], count: 2, issueId: issue!.id });
  });
});

describe("#13 (f) row numbers", () => {
  it("a sample row carries the file's line (or nothing), never the 0-based row, unless the fix itself names rows", () => {
    const target = jobs();
    const issue = enumIssue("Done");
    const allow = allowListFor(target, issue, new Set())!;
    const sent = JSON.parse(buildEscalationPrompt(target, issue, allow, [{ rowIndex: 9, line: 11, raw: { Status: "Done" } }, { rowIndex: 3, raw: { Status: "Done" } }]).user) as Sent;
    expect(sent.sampleRows).toEqual([{ line: 11, cells: { Status: "Done" } }, { cells: { Status: "Done" } }]);
    const named = JSON.parse(buildEscalationPrompt(target, issue, { ...allow, kinds: ["transform", "cannot_fix"], rows: [9] }, [{ rowIndex: 9, line: 11, raw: { Status: "Done" } }]).user) as Sent;
    expect(named.sampleRows).toEqual([{ row: 9, cells: { Status: "Done" } }]);
    expect(INTAKE_SYSTEM_PROMPT).toMatch(/Never write a row or line number in your words/);
  });

  it("the engine sends lines: line 2 for the file's first row", async () => {
    const db = await freshDb();
    const fake = fakeProvider(() => JSON.stringify({ kind: "cannot_fix", sourceFixInstructions: "Change the status in row 0 to Installed." }));
    const intake = createIntake({ db, targets: [jobs()], ai: { provider: fake } });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "jobs", csv: csvOf(JOB_HEADERS, ["J1", "Done", ""]) });
    await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });
    expect((JSON.parse(fake.prompts[0]!.user) as Sent).sampleRows).toEqual([{ line: 2, cells: { Status: "Done", Job: "J1", Address: "" } }]);
    // The model cited a row anyway: the words a person reads don't.
    const [issue] = await intake.listIssues({ tenantId: t, uploadId: upload.id });
    expect(describeProposal(issue!.proposal!, jobs())).toBe("Change the status to Installed.");
    const fixList = await intake.exportDeferredCsv({ tenantId: t, uploadId: upload.id });
    expect(fixList).toContain("Change the status to Installed.");
    expect(fixList).not.toContain("row 0");
  });

  it("only a model's own words are cleaned: a person's, and the checker's line numbers, are kept", () => {
    const issue = (proposal: Record<string, unknown>) => ({ signature: "s", message: "m", guidance: "Correct rows 7, 9 so that it passes.", proposal: proposal as { kind: string } });
    const csv = (proposal: Record<string, unknown>) => buildDeferredCsv(["A"], [{ line: 7, raw: { A: "x" }, issueSignatures: ["s"] }], [issue(proposal)]);
    expect(csv({ kind: "cannot_fix", sourceFixInstructions: "Fix it in row 6.", source: "ai" })).toContain("Fix it.");
    expect(csv({ kind: "cannot_fix", sourceFixInstructions: "Fix it in row 6.", source: "human" })).toContain("Fix it in row 6.");
    expect(csv({ kind: "cannot_fix", sourceFixInstructions: "Correct rows 7, 9 so that it passes. (It named row 3.)", source: "ai", reason: "It named row 3." })).toContain("Correct rows 7, 9");
    expect(describeProposal({ kind: "cannot_fix", sourceFixInstructions: "Fix line 7.", source: "human" } as never, jobs())).toBe("Fix line 7.");
  });
});

describe("withoutRowNumbers (ported from an earlier app's tested version)", () => {
  it("takes out the two the live test showed (row 7 for line 9, row 13 for line 15)", () => {
    expect(withoutRowNumbers('Change the Status value in row 7 from "Done" to one of the allowed values: Lead, Measured, Quoted, Ordered, Received, Installed, Invoiced, or Paid.')).toBe(
      'Change the Status value from "Done" to one of the allowed values: Lead, Measured, Quoted, Ordered, Received, Installed, Invoiced, or Paid.',
    );
    expect(withoutRowNumbers('Change the Status value in row 13 from "past due install" to Received.')).toBe('Change the Status value from "past due install" to Received.');
  });

  it("takes out the other ways a row or line gets cited", () => {
    expect(withoutRowNumbers("In row 7, change the status to Installed.")).toBe("Change the status to Installed.");
    expect(withoutRowNumbers("On line 9 change the status to Installed.")).toBe("Change the status to Installed.");
    expect(withoutRowNumbers("Row 7: write one of the eight steps.")).toBe("Write one of the eight steps.");
    expect(withoutRowNumbers("Write a step (rows 3 and 5).")).toBe("Write a step.");
    expect(withoutRowNumbers("The job was cancelled, so leave it out on rows 3, 5 and 9 of your file.")).toBe("The job was cancelled, so leave it out in your file.");
    expect(withoutRowNumbers("Change the Status to Installed in row 13.")).toBe("Change the Status to Installed.");
    expect(withoutRowNumbers("Write the status for row #4 as Paid. Then upload it again.")).toBe("Write the status as Paid. Then upload it again.");
  });

  it("leaves words with no row number alone", () => {
    for (const text of [
      "Done usually means the shades are up, and nothing here says it was billed.",
      "Write the number of windows, like 12.",
      "A row of 12 windows on line items is fine.",
      "Row 7 is the one to fix.",
      'Change "past due  install" to Received.',
      'The value "TBD ?" names no step.',
      "Write Hold , then call.",
      "Step one: fix it.\nStep two: upload it.",
    ]) {
      expect(withoutRowNumbers(text)).toBe(text);
    }
  });

  it("takes a list of rows out whole, however it is written", () => {
    expect(withoutRowNumbers("Leave these out in rows 3, 5, and 9.")).toBe("Leave these out.");
    expect(withoutRowNumbers("Leave these out in rows 3, 5, or 9 of your file.")).toBe("Leave these out in your file.");
    expect(withoutRowNumbers("Done. In rows 3, 5, and 9, change it to Installed.")).toBe("Done. Change it to Installed.");
    expect(withoutRowNumbers("Leave these rows out (rows 3, 5, and 9), then upload.")).toBe("Leave these rows out, then upload.");
    expect(withoutRowNumbers("Leave these out in rows 10 to 12 of the import.")).toBe("Leave these out in your file.");
    expect(withoutRowNumbers("Leave it out, (rows 3 and 5).")).toBe("Leave it out.");
  });

  it("mends the spacing only where a row number was taken out, and says a row's own without its number", () => {
    expect(withoutRowNumbers('Change "TBD ?" in row 7 to Lead.')).toBe('Change "TBD ?" to Lead.');
    expect(withoutRowNumbers("Write a step (row 3), then upload.")).toBe("Write a step, then upload.");
    expect(withoutRowNumbers("(Row 3) Change it to Lead.")).toBe("Change it to Lead.");
    expect(withoutRowNumbers("Change row 7's status to Installed.")).toBe("Change this row's status to Installed.");
    expect(withoutRowNumbers("Row 7's status says Done, so read it as Installed.")).toBe("This row's status says Done, so read it as Installed.");
  });

  it('leaves an address\'s line alone ("line 2 of the address", "the line 2 field")', () => {
    for (const text of [
      "Address 2 usually holds the unit, which goes on line 2 of the address.",
      "QuickBooks puts the street on line 2 of the bill-to.",
      "The blind shipped on line 5 of the invoice.",
      "Put the unit in the line 2 field.",
      "Put the street on line 1 and the unit on line 2 of the address.",
      "Unit numbers on line 2 belong in Street line 2.",
    ]) {
      expect(withoutRowNumbers(text)).toBe(text);
    }
    expect(withoutRowNumbers("The address has the unit on line 2; change the status in row 7.")).toBe("The address has the unit on line 2; change the status.");
  });

  it("stays quick on a long list of numbers (no runaway backtracking)", () => {
    for (const text of [
      `Row 1${", 1".repeat(700)} x`,
      `Change it (row 1${", 1".repeat(700)} x`,
      `Fix it in row 1${", 1".repeat(700)}'s job.`,
      `in row 1${" , 2".repeat(700)}x`,
      `on line 1${" and 2".repeat(700)} of the address field.`,
      `${"in row 1 ".repeat(2000)}`,
    ]) {
      const started = performance.now();
      withoutRowNumbers(text);
      expect(performance.now() - started).toBeLessThan(250);
    }
  });
});
