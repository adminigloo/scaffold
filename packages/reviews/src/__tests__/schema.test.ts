import { getTableName } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./pglite.js";
import { DEFAULT_REVIEWS_PREFIX, defineReviewsTables, reviews, reviewsTables } from "../schema.js";

describe("defineReviewsTables", () => {
  it("names the default-prefix table plainly `reviews`", () => {
    expect(DEFAULT_REVIEWS_PREFIX).toBe("");
    expect(getTableName(reviews)).toBe("reviews");
    expect(getTableName(reviewsTables.reviews)).toBe("reviews");
  });

  it("gives every table and index a prefix", () => {
    const t = defineReviewsTables({ prefix: "aig_" });
    expect(t.prefix).toBe("aig_");
    expect(getTableName(t.reviews)).toBe("aig_reviews");
  });

  it("rejects a prefix that isn't lower-case letters, digits and underscores", () => {
    expect(() => defineReviewsTables({ prefix: "Aig" })).toThrow(/lower-case/);
    expect(() => defineReviewsTables({ prefix: "1aig" })).toThrow(/lower-case/);
    expect(() => defineReviewsTables({ prefix: "aig-" })).toThrow(/lower-case/);
  });

  it("rejects a prefix over 32 characters", () => {
    expect(() => defineReviewsTables({ prefix: "a".repeat(33) })).toThrow(/32 characters/);
  });
});

describe("the reviews table, for real", () => {
  let t: TestDb;
  afterEach(async () => {
    await t?.close();
  });

  it("refuses a rating outside 1-5", async () => {
    t = await createTestDb();
    const insert = (rating: number) => t.db.insert(reviews).values({ tenantId: "co1", rating, reviewerName: "Jane Doe" });
    await expect(insert(0)).rejects.toThrow();
    await expect(insert(6)).rejects.toThrow();
    await expect(insert(1)).resolves.toBeDefined();
    await expect(insert(5)).resolves.toBeDefined();
  });

  it("refuses a status outside the known four", async () => {
    t = await createTestDb();
    await expect(t.db.insert(reviews).values({ tenantId: "co1", rating: 5, reviewerName: "Jane Doe", status: "published" as never })).rejects.toThrow();
  });

  it("defaults status to pending, isTest and featured to false", async () => {
    t = await createTestDb();
    const [row] = await t.db.insert(reviews).values({ tenantId: "co1", rating: 5, reviewerName: "Jane Doe" }).returning();
    expect(row!.status).toBe("pending");
    expect(row!.isTest).toBe(false);
    expect(row!.featured).toBe(false);
    expect(row!.orderId).toBeNull();
    expect(row!.userId).toBeNull();
  });

  it("requires a reviewer name", async () => {
    t = await createTestDb();
    await expect(t.db.insert(reviews).values({ tenantId: "co1", rating: 5 } as never)).rejects.toThrow();
  });
});
