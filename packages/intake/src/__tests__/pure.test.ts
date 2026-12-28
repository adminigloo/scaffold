import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { buildEscalationPrompt, escalationCandidates, escalationSamples } from "../ai.js";
import { checkTable, mapColumns, type CheckRow } from "../check.js";
import { parseCsv } from "../csv.js";
import { buildDeferredCsv } from "../deferred.js";
import { createIntake } from "../engine.js";
import * as pure from "../pure.js";
import { verifyFix } from "../verify.js";
import { closeAll, csv, fakeProvider, freshDb, hostStore, STOCK_HEADERS, stockTarget, tenant } from "./fixtures.js";

afterEach(closeAll);

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ctx = { tenantId: "t1", targetKey: "product_stock", uploadId: null };

function rowsOf(text: string): { headers: string[]; rows: CheckRow[] } {
  const table = parseCsv(text);
  return {
    headers: [...table.headers],
    rows: table.rows.map((cells, rowIndex) => ({ rowIndex, line: table.lines[rowIndex]!, raw: Object.fromEntries(table.headers.map((h, i) => [h, cells[i] ?? ""])) })),
  };
}

/** Every module `entry` loads at run time (type-only imports are erased, so they don't count). */
function runtimeGraph(entry: string): Map<string, string[]> {
  const seen = new Map<string, string[]>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    const text = readFileSync(join(SRC, file), "utf8");
    const specifiers = [...text.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+"([^"]+)";/gms)].map((m) => m[1]!);
    seen.set(file, specifiers);
    for (const s of specifiers) if (s.startsWith("./")) visit(s.slice(2).replace(/\.js$/, ".ts"));
  };
  visit(entry);
  return seen;
}

describe("@adminigloo/intake/pure", () => {
  it("loads no drizzle, no engine and no tables", () => {
    const graph = runtimeGraph("pure.ts");
    const all = [...graph.values()].flat();
    expect(all.filter((s) => s.startsWith("drizzle-orm"))).toEqual([]);
    expect([...graph.keys()].sort()).not.toContain("engine.ts");
    expect([...graph.keys()]).not.toContain("schema.ts");
    expect(typeof pure.checkTable).toBe("function");
    expect(typeof pure.verifyFix).toBe("function");
    expect(typeof pure.buildDeferredCsv).toBe("function");
  });
});

const FILE = csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "31/12/2024", "Deluxe", ""], ["B", "Basin Textiles", "2", "", "Deluxe", "yes"], ["C", "Copperline Goods", "x", "", "", ""]);

describe("verifyFix: the re-check as a pure function", () => {
  it("passes a right fix and refuses a wrong one with the checker's words", async () => {
    const target = stockTarget(hostStore());
    const { headers, rows } = rowsOf(FILE);
    const check = { target, headers, rows, ctx };
    const before = await checkTable({ ...check, fixes: [] });
    const grade = before.issues.find((i) => i.kind === "unknown_enum")!;
    const date = before.issues.find((i) => i.field === "restock_on")!;
    const right = await verifyFix({ check, fixes: [], issue: grade, proposal: { kind: "map_value", field: "grade", raw: "Deluxe", value: "premium" }, source: "ai", before });
    expect(right).toMatchObject({ ok: true, fix: { signature: grade.signature, source: "ai" } });
    const wrong = await verifyFix({ check, fixes: [], issue: date, proposal: { kind: "transform", field: "restock_on", transform: "parse_date", params: { format: "MM/DD/YYYY" } }, source: "human" });
    expect(wrong).toMatchObject({ ok: false, reason: expect.stringContaining("still there") });
  });
});

describe("the walkthrough's pieces equal the engine's", () => {
  it("escalationCandidates + escalationSamples + buildEscalationPrompt make the engine's prompts, byte for byte", async () => {
    const db = await freshDb();
    const fake = fakeProvider(() => JSON.stringify({ kind: "cannot_fix", sourceFixInstructions: "Fix it in the file." }), { delayMs: 0 });
    const intake = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: fake, maxConcurrency: 1 } });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: FILE });
    await intake.escalateIssues({ tenantId: t, uploadId: upload.id, mayUseAi: true });

    const target = stockTarget(hostStore());
    const { headers, rows } = rowsOf(FILE);
    const result = await checkTable({ target, headers, rows, ctx });
    const mapped = new Set(mapColumns(target, headers).flatMap((c) => (c.field ? [c.field] : [])));
    const candidates = escalationCandidates(target, result.issues, mapped);
    const prompts = candidates.map(({ issue, allow }) => buildEscalationPrompt(target, issue, allow, escalationSamples(issue, rows, 3, headers)));
    expect(prompts.length).toBeGreaterThan(1);
    expect(fake.prompts).toEqual(prompts);
  });

  it("buildDeferredCsv writes the engine's fix list, byte for byte", async () => {
    const db = await freshDb();
    const intake = createIntake({ db, targets: [stockTarget(hostStore())] });
    const t = tenant();
    const upload = await intake.upload({ tenantId: t, targetKey: "product_stock", csv: FILE });
    const fromEngine = await intake.exportDeferredCsv({ tenantId: t, uploadId: upload.id });

    const { headers, rows } = rowsOf(FILE);
    const result = await checkTable({ target: stockTarget(hostStore()), headers, rows, ctx });
    const byIndex = new Map(rows.map((r) => [r.rowIndex, r] as const));
    const waiting = result.rows.filter((r) => r.blocked).map((r) => ({ line: r.line, raw: byIndex.get(r.rowIndex)!.raw, issueSignatures: r.signatures, heldBy: r.heldBy }));
    expect(buildDeferredCsv(headers, waiting, result.issues)).toBe(fromEngine);
  });
});
