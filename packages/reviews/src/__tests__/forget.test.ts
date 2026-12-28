import { afterEach, describe, expect, it } from "vitest";
import { forgetTenant } from "../forget.js";
import { createReview, getReview } from "../reviews.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";

describe("forgetTenant", () => {
  let t: TestDb;
  afterEach(async () => {
    await t?.close();
  });

  it("deletes only the named tenant's reviews", async () => {
    t = await createTestDb();
    const a = tenant();
    const b = tenant();
    const mine = await createReview(t.db, a, { rating: 5, reviewerName: "A" });
    const theirs = await createReview(t.db, b, { rating: 4, reviewerName: "B" });

    const counts = await forgetTenant(t.db, a);
    expect(counts.reviews).toBe(1);
    expect(await getReview(t.db, a, mine.id)).toBeNull();
    expect(await getReview(t.db, b, theirs.id)).not.toBeNull();
  });

  it("refuses an empty id and the site's own (\"*\")", async () => {
    t = await createTestDb();
    await expect(forgetTenant(t.db, "")).rejects.toThrow();
    await expect(forgetTenant(t.db, "*")).rejects.toThrow();
  });

  it("returns zero, not an error, for a tenant with nothing to forget", async () => {
    t = await createTestDb();
    const counts = await forgetTenant(t.db, tenant());
    expect(counts.reviews).toBe(0);
  });
});
