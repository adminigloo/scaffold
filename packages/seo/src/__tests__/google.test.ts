import { describe, expect, it } from "vitest";
import { googleReviewUrl } from "../google.js";

describe("googleReviewUrl", () => {
  it("builds the review link for a real-looking Place ID", () => {
    expect(googleReviewUrl("ChIJN1t_tDeuEmsRUsoyG83frY4")).toBe("https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4");
  });

  it("trims surrounding whitespace before building the link", () => {
    expect(googleReviewUrl("  ChIJN1t_tDeuEmsRUsoyG83frY4  ")).toBe("https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4");
  });

  it("is null for a missing Place ID (null or undefined) — a business with no profile yet", () => {
    expect(googleReviewUrl(null)).toBeNull();
    expect(googleReviewUrl(undefined)).toBeNull();
  });

  it("is null for a blank Place ID", () => {
    expect(googleReviewUrl("")).toBeNull();
    expect(googleReviewUrl("   ")).toBeNull();
  });

  it("is null for a malformed Place ID: too short, or characters a Place ID never carries", () => {
    expect(googleReviewUrl("abc")).toBeNull(); // too short to be real
    expect(googleReviewUrl("has a space in it!!")).toBeNull();
    expect(googleReviewUrl("https://maps.google.com/?cid=123")).toBeNull(); // a pasted URL, not the id itself
  });
});
