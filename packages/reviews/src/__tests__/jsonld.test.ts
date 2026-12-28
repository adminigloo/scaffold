import { describe, expect, it } from "vitest";
import { productReviewJsonLd, type ReviewJsonLdRow } from "../jsonld.js";

function row(over: Partial<ReviewJsonLdRow> = {}): ReviewJsonLdRow {
  return { rating: 5, status: "approved", isTest: false, body: "Loved it.", reviewerName: "Jane Doe", createdAt: "2026-11-01T00:00:00.000Z", ...over };
}

describe("productReviewJsonLd", () => {
  it("returns {} with no rows at all", () => {
    expect(productReviewJsonLd([])).toEqual({});
  });

  it("returns {} when every row is pending, rejected, hidden or a test", () => {
    const rows = [row({ status: "pending" }), row({ status: "rejected" }), row({ status: "hidden" }), row({ isTest: true })];
    expect(productReviewJsonLd(rows)).toEqual({});
  });

  it("returns only aggregateRating when the approved rows have no text", () => {
    const rows = [row({ body: null }), row({ body: "   " })];
    const result = productReviewJsonLd(rows);
    expect(result.aggregateRating).toEqual({ value: 5, count: 2, countOf: "review" });
    expect(result.reviews).toBeUndefined();
  });

  it("returns aggregateRating and reviews once at least one approved row has text", () => {
    const rows = [row({ rating: 5 }), row({ rating: 3, body: null })];
    const result = productReviewJsonLd(rows);
    expect(result.aggregateRating).toEqual({ value: 4, count: 2, countOf: "review" });
    expect(result.reviews).toHaveLength(1);
    expect(result.reviews![0]).toMatchObject({ author: "Jane D.", rating: 5, body: "Loved it." });
  });

  it("never counts a test or unapproved row toward the average", () => {
    const rows = [row({ rating: 5 }), row({ rating: 1, isTest: true }), row({ rating: 1, status: "rejected" })];
    expect(productReviewJsonLd(rows).aggregateRating).toEqual({ value: 5, count: 1, countOf: "review" });
  });

  it("rounds the average to one decimal", () => {
    const rows = [row({ rating: 5 }), row({ rating: 4 }), row({ rating: 4 })];
    expect(productReviewJsonLd(rows).aggregateRating!.value).toBe(4.3);
  });

  it("caps the sampled reviews at `limit` (default 5)", () => {
    const rows = Array.from({ length: 8 }, (_, i) => row({ rating: 5, body: `Review number ${i}` }));
    expect(productReviewJsonLd(rows).reviews).toHaveLength(5);
    expect(productReviewJsonLd(rows, { limit: 2 }).reviews).toHaveLength(2);
  });

  it("includes datePublished only when createdAt is given and parses", () => {
    const withDate = productReviewJsonLd([row({ createdAt: "2026-11-01T00:00:00.000Z" })]);
    expect(withDate.reviews![0]!.datePublished).toBe("2026-11-01");
    const withoutDate = productReviewJsonLd([row({ createdAt: null })]);
    expect(withoutDate.reviews![0]!.datePublished).toBeUndefined();
  });

  it("falls back to a generic author when the reviewer left no usable name", () => {
    const result = productReviewJsonLd([row({ reviewerName: "" })]);
    expect(result.reviews![0]!.author).toBe("Verified customer");
  });
});
