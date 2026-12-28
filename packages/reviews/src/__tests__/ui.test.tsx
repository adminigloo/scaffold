import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HomeReviewQuotes, InlineReviewQuote } from "../ui.js";
import type { ReviewQuote } from "../quotes.js";

function quote(over: Partial<ReviewQuote> = {}): ReviewQuote {
  return { id: "q1", quote: "Would buy again.", name: "Jane D.", rating: 5, isVerifiedBuyer: true, ...over };
}

describe("HomeReviewQuotes", () => {
  it("renders nothing below the threshold — no placeholder, no empty state", () => {
    expect(renderToStaticMarkup(<HomeReviewQuotes quotes={[]} />)).toBe("");
    expect(renderToStaticMarkup(<HomeReviewQuotes quotes={[quote()]} />)).toBe("");
  });

  it("renders the quotes once the threshold is met", () => {
    const html = renderToStaticMarkup(<HomeReviewQuotes quotes={[quote({ id: "q1" }), quote({ id: "q2", name: "John S.", isVerifiedBuyer: false })]} />);
    expect(html).toContain("Would buy again.");
    expect(html).toContain("Jane D.");
    expect(html).toContain("John S.");
    expect(html).toContain("Verified buyer");
  });

  it("never shows Verified buyer for a quote that isn't tied to an order", () => {
    const html = renderToStaticMarkup(<HomeReviewQuotes quotes={[quote({ id: "q1", isVerifiedBuyer: false }), quote({ id: "q2", isVerifiedBuyer: false })]} />);
    expect(html).not.toContain("Verified buyer");
  });

  it("shows at most `max` quotes", () => {
    const quotes = [quote({ id: "q1" }), quote({ id: "q2" }), quote({ id: "q3" }), quote({ id: "q4" })];
    const html = renderToStaticMarkup(<HomeReviewQuotes quotes={quotes} max={2} />);
    const matches = html.match(/class="airv-card"/g) ?? [];
    expect(matches.length).toBe(2);
  });

  it("links to the reviews page only when given an href", () => {
    const quotes = [quote({ id: "q1" }), quote({ id: "q2" })];
    expect(renderToStaticMarkup(<HomeReviewQuotes quotes={quotes} />)).not.toContain("<a ");
    expect(renderToStaticMarkup(<HomeReviewQuotes quotes={quotes} reviewsHref="#reviews" />)).toContain('href="#reviews"');
  });
});

describe("InlineReviewQuote", () => {
  it("renders nothing below the threshold", () => {
    expect(renderToStaticMarkup(<InlineReviewQuote quotes={[]} />)).toBe("");
    expect(renderToStaticMarkup(<InlineReviewQuote quotes={[quote()]} />)).toBe("");
  });

  it("renders only the first quote once the threshold is met", () => {
    const quotes = [quote({ id: "q1", quote: "First one." }), quote({ id: "q2", quote: "Second one." })];
    const html = renderToStaticMarkup(<InlineReviewQuote quotes={quotes} />);
    expect(html).toContain("First one.");
    expect(html).not.toContain("Second one.");
  });

  it("a custom minimum is honoured", () => {
    expect(renderToStaticMarkup(<InlineReviewQuote quotes={[quote()]} minimum={1} />)).toContain("Would buy again.");
  });
});
