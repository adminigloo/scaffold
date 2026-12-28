import { afterEach, describe, expect, it } from "vitest";
import {
  approveReview,
  countReviewsByStatus,
  createReview,
  getReview,
  hideReview,
  listReviewQuotes,
  listReviews,
  rejectReview,
  ReviewsError,
  setReviewFeatured,
} from "../reviews.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";

describe("createReview", () => {
  let t: TestDb;
  afterEach(async () => {
    await t?.close();
  });

  it("starts pending, and keeps what was given", async () => {
    t = await createTestDb();
    const co = tenant();
    const row = await createReview(t.db, co, { rating: 5, title: "Great!", body: "Would buy again.", reviewerName: "Jane Doe", orderId: "o1" });
    expect(row.status).toBe("pending");
    expect(row.tenantId).toBe(co);
    expect(row.title).toBe("Great!");
    expect(row.orderId).toBe("o1");
    expect(row.isTest).toBe(false);
  });

  it("refuses an out-of-range rating", async () => {
    t = await createTestDb();
    await expect(createReview(t.db, tenant(), { rating: 0, reviewerName: "Jane" })).rejects.toThrow(ReviewsError);
    await expect(createReview(t.db, tenant(), { rating: 6, reviewerName: "Jane" })).rejects.toThrow(ReviewsError);
  });

  it("refuses an empty reviewer name", async () => {
    t = await createTestDb();
    await expect(createReview(t.db, tenant(), { rating: 5, reviewerName: "   " })).rejects.toThrow(ReviewsError);
  });

  it("refuses an empty tenant id", async () => {
    t = await createTestDb();
    await expect(createReview(t.db, "", { rating: 5, reviewerName: "Jane" })).rejects.toThrow(ReviewsError);
  });
});

describe("getReview and listReviews: tenant isolation", () => {
  let t: TestDb;
  afterEach(async () => {
    await t?.close();
  });

  it("another tenant's review is not found, exactly like one that doesn't exist", async () => {
    t = await createTestDb();
    const a = tenant();
    const b = tenant();
    const theirs = await createReview(t.db, a, { rating: 5, reviewerName: "Jane" });
    expect(await getReview(t.db, b, theirs.id)).toBeNull();
    expect(await getReview(t.db, a, theirs.id)).not.toBeNull();
  });

  it("lists only this tenant's reviews, newest first", async () => {
    t = await createTestDb();
    const a = tenant();
    const b = tenant();
    await createReview(t.db, a, { rating: 5, reviewerName: "A1" });
    await createReview(t.db, a, { rating: 4, reviewerName: "A2" });
    await createReview(t.db, b, { rating: 3, reviewerName: "B1" });
    const { reviews } = await listReviews(t.db, a);
    expect(reviews).toHaveLength(2);
    expect(reviews.every((r) => r.tenantId === a)).toBe(true);
    expect(reviews[0]!.reviewerName).toBe("A2"); // created last, newest first
  });

  it("filters to one status", async () => {
    t = await createTestDb();
    const a = tenant();
    const pending = await createReview(t.db, a, { rating: 5, reviewerName: "P" });
    const toApprove = await createReview(t.db, a, { rating: 5, reviewerName: "Q" });
    await approveReview(t.db, a, toApprove.id);
    const { reviews: pendingOnly } = await listReviews(t.db, a, { status: "pending" });
    expect(pendingOnly.map((r) => r.id)).toEqual([pending.id]);
    const { reviews: approvedOnly } = await listReviews(t.db, a, { status: "approved" });
    expect(approvedOnly.map((r) => r.id)).toEqual([toApprove.id]);
  });

  it("pages with a cursor, never repeating or skipping a row", async () => {
    t = await createTestDb();
    const a = tenant();
    for (let i = 0; i < 5; i += 1) await createReview(t.db, a, { rating: 5, reviewerName: `R${i}` });
    const first = await listReviews(t.db, a, { limit: 2 });
    expect(first.reviews).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = await listReviews(t.db, a, { limit: 2, cursor: first.nextCursor });
    expect(second.reviews).toHaveLength(2);
    const seenIds = [...first.reviews, ...second.reviews].map((r) => r.id);
    expect(new Set(seenIds).size).toBe(4);
    const third = await listReviews(t.db, a, { limit: 2, cursor: second.nextCursor });
    expect(third.reviews).toHaveLength(1);
    expect(third.nextCursor).toBeNull();
  });
});

describe("moderation transitions", () => {
  let t: TestDb;
  afterEach(async () => {
    await t?.close();
  });

  it("approveReview sets status, moderatedBy/At, and clears any rejection reason", async () => {
    t = await createTestDb();
    const a = tenant();
    const created = await createReview(t.db, a, { rating: 5, reviewerName: "Jane" });
    await rejectReview(t.db, a, created.id, "staff-1", "spam");
    const approved = await approveReview(t.db, a, created.id, "staff-2");
    expect(approved!.status).toBe("approved");
    expect(approved!.moderatedBy).toBe("staff-2");
    expect(approved!.moderatedAt).not.toBeNull();
    expect(approved!.rejectionReason).toBeNull();
  });

  it("rejectReview keeps the reason", async () => {
    t = await createTestDb();
    const a = tenant();
    const created = await createReview(t.db, a, { rating: 1, reviewerName: "Jane" });
    const rejected = await rejectReview(t.db, a, created.id, "staff-1", "Looks fake.");
    expect(rejected!.status).toBe("rejected");
    expect(rejected!.rejectionReason).toBe("Looks fake.");
  });

  it("hideReview hides an approved review", async () => {
    t = await createTestDb();
    const a = tenant();
    const created = await createReview(t.db, a, { rating: 5, reviewerName: "Jane" });
    await approveReview(t.db, a, created.id);
    const hidden = await hideReview(t.db, a, created.id, "staff-1");
    expect(hidden!.status).toBe("hidden");
  });

  it("setReviewFeatured toggles featured and stamps/clears featuredAt", async () => {
    t = await createTestDb();
    const a = tenant();
    const created = await createReview(t.db, a, { rating: 5, reviewerName: "Jane" });
    const on = await setReviewFeatured(t.db, a, created.id, true, "staff-1");
    expect(on!.featured).toBe(true);
    expect(on!.featuredAt).not.toBeNull();
    const off = await setReviewFeatured(t.db, a, created.id, false, "staff-1");
    expect(off!.featured).toBe(false);
    expect(off!.featuredAt).toBeNull();
  });

  it("every transition on another tenant's review returns null and changes nothing", async () => {
    t = await createTestDb();
    const a = tenant();
    const b = tenant();
    const theirs = await createReview(t.db, a, { rating: 5, reviewerName: "Jane" });
    expect(await approveReview(t.db, b, theirs.id)).toBeNull();
    expect(await rejectReview(t.db, b, theirs.id)).toBeNull();
    expect(await hideReview(t.db, b, theirs.id)).toBeNull();
    expect(await setReviewFeatured(t.db, b, theirs.id, true)).toBeNull();
    expect((await getReview(t.db, a, theirs.id))!.status).toBe("pending");
  });
});

describe("countReviewsByStatus", () => {
  let t: TestDb;
  afterEach(async () => {
    await t?.close();
  });

  it("counts only this tenant's reviews of that status", async () => {
    t = await createTestDb();
    const a = tenant();
    const b = tenant();
    await createReview(t.db, a, { rating: 5, reviewerName: "A1" });
    await createReview(t.db, a, { rating: 5, reviewerName: "A2" });
    await createReview(t.db, b, { rating: 5, reviewerName: "B1" });
    expect(await countReviewsByStatus(t.db, a, "pending")).toBe(2);
    expect(await countReviewsByStatus(t.db, a, "approved")).toBe(0);
    expect(await countReviewsByStatus(t.db, b, "pending")).toBe(1);
  });
});

describe("listReviewQuotes", () => {
  let t: TestDb;
  afterEach(async () => {
    await t?.close();
  });

  it("is empty for a tenant with no reviews at all", async () => {
    t = await createTestDb();
    expect(await listReviewQuotes(t.db, tenant())).toEqual([]);
  });

  it("is empty below the threshold even with one real approved review", async () => {
    t = await createTestDb();
    const a = tenant();
    const only = await createReview(t.db, a, { rating: 5, body: "Wonderful.", reviewerName: "Jane Doe" });
    await approveReview(t.db, a, only.id);
    expect(await listReviewQuotes(t.db, a)).toEqual([]);
  });

  it("returns quotes once two qualify, another tenant's rows never mixed in", async () => {
    t = await createTestDb();
    const a = tenant();
    const b = tenant();
    const r1 = await createReview(t.db, a, { rating: 5, body: "Wonderful experience all around.", reviewerName: "Jane Doe", orderId: "o1" });
    const r2 = await createReview(t.db, a, { rating: 4, body: "Pretty good, would recommend.", reviewerName: "John Smith" });
    await approveReview(t.db, a, r1.id);
    await approveReview(t.db, a, r2.id);
    const other = await createReview(t.db, b, { rating: 5, body: "Not theirs.", reviewerName: "Other Person" });
    await approveReview(t.db, b, other.id);

    const quotes = await listReviewQuotes(t.db, a);
    expect(quotes).toHaveLength(2);
    expect(quotes.map((q) => q.quote)).not.toContain("Not theirs.");
    const verified = quotes.find((q) => q.name === "Jane D.");
    expect(verified!.isVerifiedBuyer).toBe(true);
    const unverified = quotes.find((q) => q.name === "John S.");
    expect(unverified!.isVerifiedBuyer).toBe(false);
  });

  it("orders featured first, then rating, then newest — and never counts pending, rejected, hidden or test rows", async () => {
    t = await createTestDb();
    const a = tenant();
    const low = await createReview(t.db, a, { rating: 3, body: "It was fine, nothing special.", reviewerName: "Low Rater" });
    const high = await createReview(t.db, a, { rating: 5, body: "Absolutely fantastic purchase.", reviewerName: "High Rater" });
    const featured = await createReview(t.db, a, { rating: 2, body: "Featured despite a low score.", reviewerName: "Featured One" });
    const pending = await createReview(t.db, a, { rating: 5, body: "Still waiting on this one.", reviewerName: "Pending Person" });
    const rejected = await createReview(t.db, a, { rating: 5, body: "This got rejected.", reviewerName: "Rejected Person" });
    const test = await createReview(t.db, a, { rating: 5, body: "A staff test send.", reviewerName: "Test Person", isTest: true });
    await approveReview(t.db, a, low.id);
    await approveReview(t.db, a, high.id);
    await approveReview(t.db, a, featured.id);
    await setReviewFeatured(t.db, a, featured.id, true);
    await rejectReview(t.db, a, rejected.id);
    await approveReview(t.db, a, test.id); // approved but still a test: never counted
    void pending;

    const quotes = await listReviewQuotes(t.db, a, { limit: 10 });
    expect(quotes.map((q) => q.name)).toEqual(["Featured O.", "High R.", "Low R."]);
  });
});
