import { describe, expect, it } from "vitest";
import { hasEnoughQuotes, MIN_REVIEW_QUOTES, QUOTE_MAX_CHARS, shortName, shortQuote, toReviewQuotes, type ReviewQuoteSourceRow } from "../quotes.js";

function row(over: Partial<ReviewQuoteSourceRow> = {}): ReviewQuoteSourceRow {
  return { id: "r1", rating: 5, body: "Great service, would buy again.", status: "approved", isTest: false, orderId: "order-1", reviewerName: "Jane Doe", ...over };
}

describe("shortQuote", () => {
  it("returns text under the limit unchanged, whitespace collapsed", () => {
    expect(shortQuote("  Great   service.  ")).toBe("Great service.");
  });

  it("cuts at a word boundary, never mid-word", () => {
    const text = "This product changed how our whole team gets through a Tuesday afternoon, every single week, without fail.";
    const result = shortQuote(text, 40);
    expect(result.length).toBeLessThanOrEqual(41); // the "…" can push it one over 40
    expect(result.endsWith("…")).toBe(true);
    expect(text.startsWith(result.slice(0, -1))).toBe(true);
    // Never cuts mid-word: the character right before "…" is not immediately followed by more letters in the source.
    const kept = result.slice(0, -1).replace(/[\s,;:.\-–—]+$/, "");
    expect(text.slice(kept.length, kept.length + 1)).toMatch(/^(\s|$)/);
  });

  it("falls back to a hard cut only when there is no good word boundary", () => {
    const text = "a".repeat(200);
    const result = shortQuote(text, QUOTE_MAX_CHARS);
    expect(result.endsWith("…")).toBe(true);
    expect(result.length).toBe(QUOTE_MAX_CHARS);
  });

  it("strips trailing punctuation before the ellipsis", () => {
    const result = shortQuote("one two three, four five,", 20);
    expect(result).not.toMatch(/,…$/);
  });
});

describe("shortName", () => {
  it("shortens a full name to first name and last initial", () => {
    expect(shortName("jane doe")).toBe("Jane D.");
  });

  it("keeps a single name as is, capitalized", () => {
    expect(shortName("jane")).toBe("Jane");
  });

  it("uses the last word as the initial when there are more than two", () => {
    expect(shortName("mary anne smith")).toBe("Mary S.");
  });

  it("returns empty for nothing", () => {
    expect(shortName(null)).toBe("");
    expect(shortName("   ")).toBe("");
  });
});

describe("hasEnoughQuotes", () => {
  it("is false below the minimum, true at and above it", () => {
    expect(hasEnoughQuotes([])).toBe(false);
    expect(hasEnoughQuotes([1])).toBe(false);
    expect(hasEnoughQuotes([1, 2])).toBe(true);
    expect(hasEnoughQuotes([1], 1)).toBe(true);
  });
});

describe("toReviewQuotes", () => {
  it("excludes anything not approved", () => {
    const rows = [row({ status: "pending" }), row({ id: "r2", status: "approved" })];
    expect(toReviewQuotes(rows, { minimum: 1 })).toHaveLength(1);
  });

  it("excludes test reviews even when approved", () => {
    const rows = [row({ isTest: true }), row({ id: "r2" })];
    expect(toReviewQuotes(rows, { minimum: 1 })).toHaveLength(1);
  });

  it("excludes reviews with no body text", () => {
    const rows = [row({ body: null }), row({ id: "r2", body: "   " }), row({ id: "r3" })];
    expect(toReviewQuotes(rows, { minimum: 1 })).toHaveLength(1);
  });

  it("returns [] below the minimum, even with one real qualifying review", () => {
    const rows = [row()];
    expect(toReviewQuotes(rows)).toEqual([]);
  });

  it("returns quotes once the minimum is met, in the rows' own order", () => {
    const rows = [row({ id: "r1" }), row({ id: "r2" })];
    const quotes = toReviewQuotes(rows);
    expect(quotes.map((q) => q.id)).toEqual(["r1", "r2"]);
  });

  it("never returns more than `limit`", () => {
    const rows = [row({ id: "r1" }), row({ id: "r2" }), row({ id: "r3" })];
    expect(toReviewQuotes(rows, { limit: 2 })).toHaveLength(2);
  });

  it("isVerifiedBuyer is exactly Boolean(orderId)", () => {
    const rows = [row({ id: "r1", orderId: "o1" }), row({ id: "r2", orderId: null })];
    const quotes = toReviewQuotes(rows, { minimum: 1 });
    expect(quotes.find((q) => q.id === "r1")!.isVerifiedBuyer).toBe(true);
    expect(quotes.find((q) => q.id === "r2")!.isVerifiedBuyer).toBe(false);
  });

  it("shortens the quote text and the name", () => {
    const longBody = "word ".repeat(80).trim();
    const rows = [row({ id: "r1", body: longBody, reviewerName: "constance abernathy" }), row({ id: "r2" })];
    const [first] = toReviewQuotes(rows, { minimum: 1 });
    expect(first!.quote.length).toBeLessThanOrEqual(QUOTE_MAX_CHARS + 1);
    expect(first!.name).toBe("Constance A.");
  });

  it("respects a caller-supplied minimum, matching MIN_REVIEW_QUOTES by default", () => {
    expect(MIN_REVIEW_QUOTES).toBe(2);
    const rows = [row({ id: "r1" }), row({ id: "r2" }), row({ id: "r3" })];
    expect(toReviewQuotes(rows, { minimum: 3 })).toHaveLength(3);
    expect(toReviewQuotes(rows.slice(0, 2), { minimum: 3 })).toEqual([]);
  });
});
