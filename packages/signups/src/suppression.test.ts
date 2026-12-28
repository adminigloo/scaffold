import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./__tests__/pglite.js";
import { isSuppressed, suppress } from "./suppression.js";

describe("isSuppressed / suppress", () => {
  let testDb: TestDb;

  beforeEach(async () => {
    testDb = await createTestDb();
  });

  afterEach(async () => {
    await testDb.close();
  });

  it("is false for an address never suppressed", async () => {
    expect(await isSuppressed(testDb.db, testDb.tables, "sam@example.com")).toBe(false);
  });

  it("is true, normalized, after suppress()", async () => {
    await suppress(testDb.db, testDb.tables, "Sam@Example.com", { reason: "unsubscribed", method: "link" });
    expect(await isSuppressed(testDb.db, testDb.tables, "sam@EXAMPLE.com")).toBe(true);
  });

  it("is idempotent — suppressing twice keeps the first reason", async () => {
    await suppress(testDb.db, testDb.tables, "sam@example.com", { reason: "unsubscribed", method: "link" });
    await suppress(testDb.db, testDb.tables, "sam@example.com", { reason: "bounced" });
    const rows = await testDb.db
      .select({ reason: testDb.tables.emailSuppressions.reason })
      .from(testDb.tables.emailSuppressions)
      .where(eq(testDb.tables.emailSuppressions.email, "sam@example.com"));
    expect(rows).toEqual([{ reason: "unsubscribed" }]);
  });

  it("sets subscribers.unsubscribedAt for display, best-effort, when the address is a known subscriber", async () => {
    await testDb.db.insert(testDb.tables.subscribers).values({ email: "sam@example.com", source: "home" });
    await suppress(testDb.db, testDb.tables, "sam@example.com", { reason: "unsubscribed", method: "one-click" });
    const rows = await testDb.db
      .select({ unsubscribedAt: testDb.tables.subscribers.unsubscribedAt })
      .from(testDb.tables.subscribers)
      .where(eq(testDb.tables.subscribers.email, "sam@example.com"));
    expect(rows[0]?.unsubscribedAt).not.toBeNull();
  });

  it("never fails when the address isn't a known subscriber yet", async () => {
    await expect(suppress(testDb.db, testDb.tables, "never-signed-up@example.com", { reason: "bounced" })).resolves.toBeUndefined();
  });
});
