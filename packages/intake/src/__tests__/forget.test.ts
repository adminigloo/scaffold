import { afterEach, describe, expect, it } from "vitest";
import { companyRowCounts, forgetReport, plantCompanyRows } from "../../../testing/src/forget.js";
import { createPgliteDb } from "../../../testing/src/pglite.js";
import { createIntake } from "../engine.js";
import { forgetTenant } from "../forget.js";
import * as schema from "../schema.js";
import { csv, fakeProvider, hostStore, STOCK_HEADERS, stockTarget } from "./fixtures.js";

/**
 * DELETE A COMPANY: `forgetTenant` takes every row this package keeps for one
 * company — uploads, rows, column maps, issue groups, events (the AI metering
 * included) and learned rules — and nothing of another company's. The tables
 * are read from the database itself (@adminigloo/testing/forget), so a table
 * added later is planted and checked without anyone remembering to list it.
 */

const A = "co_forget_a";
const B = "co_forget_b";
let close: (() => Promise<void>) | null = null;
afterEach(async () => {
  await close?.();
  close = null;
});

async function fresh() {
  const t = await createPgliteDb({ schema: { ...schema }, logQueries: false });
  close = () => t.close();
  return t.db;
}

describe("forgetTenant", () => {
  it("takes every row of one company from every table, children first, and leaves the other company's", async () => {
    const db = await fresh();
    const planted = await plantCompanyRows(db, [A, B]);
    expect(planted.companyTables.length).toBe(6);
    const before = await companyRowCounts(db, [A, B]);
    const counts = await forgetTenant(db, A);
    const report = await forgetReport(db, planted, { forgotten: A, before });
    expect(report.left, "tables still holding the forgotten company's rows").toEqual([]);
    expect(report.lost, "tables that lost the other company's rows").toEqual([]);
    for (const table of [...planted.companyTables, ...planted.childTables]) {
      expect(counts[table], table).toBeGreaterThanOrEqual(1);
    }
    const again = await forgetTenant(db, A);
    expect(Object.values(again).reduce((a, b) => a + b, 0)).toBe(0);
  });

  it("purges a real upload's whole trail — rows, issues, AI events, rules — for that company only", async () => {
    const db = await fresh();
    const fake = fakeProvider((p) => JSON.stringify({ kind: "map_value", field: "grade", raw: p.problem.value, value: "premium" }));
    const intake = createIntake({ db, targets: [stockTarget(hostStore())], ai: { provider: fake } });
    const file = csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "Deluxe", ""]);
    for (const company of [A, B]) {
      const upload = await intake.upload({ tenantId: company, targetKey: "product_stock", csv: file });
      await intake.escalateIssues({ tenantId: company, uploadId: upload.id, mayUseAi: true });
      const [issue] = await intake.listIssues({ tenantId: company, uploadId: upload.id });
      await intake.acceptProposal({ tenantId: company, issueId: issue!.id, remember: true });
    }
    const counts = await forgetTenant(db, A);
    expect(counts).toMatchObject({ intake_upload: 1, intake_row: 1, intake_rule: 1, intake_issue: 1 });
    expect(counts["intake_event"]).toBeGreaterThanOrEqual(3);
    expect(await intake.listUploads({ tenantId: A })).toEqual([]);
    expect(await intake.listRules({ tenantId: A })).toEqual([]);
    expect(await intake.listUploads({ tenantId: B })).toHaveLength(1);
    expect(await intake.listRules({ tenantId: B })).toHaveLength(1);
  });

  it("refuses the site's own rows (\"*\") and an empty id", async () => {
    const db = await fresh();
    await expect(forgetTenant(db, "*")).rejects.toThrow(/never forgotten/);
    await expect(forgetTenant(db, " ")).rejects.toThrow(/one company's id/);
  });
});
