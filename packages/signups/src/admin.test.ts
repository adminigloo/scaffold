import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { exportSubscribersCsv, listSubscribers, signupStats } from "./admin.js";
import { createTestDb, type TestDb } from "./__tests__/pglite.js";
import { suppress } from "./suppression.js";

describe("admin data", () => {
  let testDb: TestDb;

  beforeEach(async () => {
    testDb = await createTestDb();
    await testDb.db.insert(testDb.tables.subscribers).values([
      { email: "a@example.com", source: "home", sourcePath: "/" },
      { email: "b@example.com", source: "blog", sourcePath: "/blog/1" },
      { email: "c@example.com", source: "home", sourcePath: "/" },
    ]);
    await suppress(testDb.db, testDb.tables, "c@example.com", { reason: "bounced" });
  });

  afterEach(async () => {
    await testDb.close();
  });

  it("signupStats counts total, reachable (not suppressed) and by-source", async () => {
    const stats = await signupStats(testDb.db, testDb.tables, new Date());
    expect(stats.total).toBe(3);
    expect(stats.reachable).toBe(2);
    expect([...stats.bySource].sort((a, b) => a.source.localeCompare(b.source))).toEqual([
      { source: "blog", count: 1 },
      { source: "home", count: 2 },
    ]);
  });

  it("listSubscribers filters by source, search and reachableOnly, and marks suppressed rows", async () => {
    const bySource = await listSubscribers(testDb.db, testDb.tables, { source: "home" });
    expect(bySource.total).toBe(2);

    const search = await listSubscribers(testDb.db, testDb.tables, { search: "b@" });
    expect(search.rows.map((r) => r.email)).toEqual(["b@example.com"]);

    const reachableOnly = await listSubscribers(testDb.db, testDb.tables, { reachableOnly: true });
    expect(reachableOnly.rows.map((r) => r.email).sort()).toEqual(["a@example.com", "b@example.com"]);

    const all = await listSubscribers(testDb.db, testDb.tables, {});
    const suppressedRow = all.rows.find((r) => r.email === "c@example.com");
    expect(suppressedRow?.suppressed).toBe(true);
    const activeRow = all.rows.find((r) => r.email === "a@example.com");
    expect(activeRow?.suppressed).toBe(false);
  });

  it("exportSubscribersCsv writes a header row and one line per subscriber, RFC 4180 quoted", async () => {
    const csv = await exportSubscribersCsv(testDb.db, testDb.tables, {});
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe("email,source,source_path,created_at,last_signed_up_at,unsubscribed_at,suppressed");
    expect(lines).toHaveLength(4); // header + 3 rows
    const row = lines.find((line) => line.startsWith("c@example.com"));
    expect(row).toContain(",yes");
  });

  it("exportSubscribersCsv writes a value a spreadsheet would run as a formula as text instead", async () => {
    // Both columns a visitor can reach: an address may legally start with "-"
    // or "+", and the page they signed up on is whatever the host passed in.
    await testDb.db.insert(testDb.tables.subscribers).values([
      { email: "-2+3@example.com", source: "home", sourcePath: '=HYPERLINK("https://evil.example","open")' },
      { email: "+1@example.com", source: "home", sourcePath: "@SUM(1+1)" },
      { email: "d@example.com", source: "home", sourcePath: "\t=1+1" },
      { email: "e@example.com", source: "home", sourcePath: "-1+1" },
    ]);
    const csv = await exportSubscribersCsv(testDb.db, testDb.tables, {});
    const lines = csv.split("\r\n");
    const line = (email: string) => lines.find((row) => row.startsWith(email) || row.startsWith(`'${email}`)) ?? "";

    // A leading ' makes the cell text, then RFC 4180 quoting as before.
    expect(line("-2+3@example.com").startsWith(`'-2+3@example.com,home,"'=HYPERLINK(""https://evil.example"",""open"")",`)).toBe(true);
    expect(line("+1@example.com").startsWith("'+1@example.com,home,'@SUM(1+1),")).toBe(true);
    expect(line("d@example.com").startsWith("d@example.com,home,'\t=1+1,")).toBe(true);
    expect(line("e@example.com").startsWith("e@example.com,home,'-1+1,")).toBe(true);
    // An ordinary row is untouched.
    expect(line("a@example.com").startsWith("a@example.com,home,/,")).toBe(true);
  });

  it("exportSubscribersCsv honors reachableOnly", async () => {
    const csv = await exportSubscribersCsv(testDb.db, testDb.tables, { reachableOnly: true });
    expect(csv).not.toContain("c@example.com");
  });
});
