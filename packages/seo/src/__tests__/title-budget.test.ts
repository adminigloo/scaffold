import { describe, expect, it } from "vitest";
import { fitTitle, isTitleTaken, titleBudget } from "../index.js";
import { site } from "./fixtures.js";

/**
 * Modeled on a hiking site's seo-copy.ts (`TITLE_BUDGET = 60 - " | <brand>".length`,
 * `trailPageTitle`'s ordered fallbacks and its sibling-name check) and
 * a puzzle site's domain/blog/post.ts (`SEO_TITLE_LEAF_MAX_CHARS = 60 -
 * BLOG_TITLE_SUFFIX.length`).
 */

describe("titleBudget", () => {
  it("is 60 minus the suffix's length, by default", () => {
    expect(titleBudget(" | Hikesite")).toBe(60 - " | Hikesite".length);
    expect(titleBudget(" | Example Co")).toBe(60 - " | Example Co".length);
  });

  it("takes a custom max", () => {
    expect(titleBudget(" | Acme", 50)).toBe(50 - " | Acme".length);
  });

  it("reads the suffix from a site, the same way brandTitle builds it", () => {
    // site.name is the fixture site's name, site.titleSeparator defaults to " | ".
    expect(titleBudget(site)).toBe(60 - ` | ${site.name}`.length);
    expect(titleBudget(site)).toBe(titleBudget(` | ${site.name}`));
  });

  it("takes a plain object with just name and titleSeparator (no full Site needed)", () => {
    expect(titleBudget({ name: "Acme Glass", titleSeparator: " — " })).toBe(60 - " — Acme Glass".length);
  });
});

describe("fitTitle", () => {
  it("picks the first candidate that fits the budget", () => {
    expect(fitTitle(["A very long descriptive title here", "Short title", "X"], 20)).toBe("Short title");
  });

  it("picks the first candidate when it already fits", () => {
    expect(fitTitle(["Fits fine"], 20)).toBe("Fits fine");
  });

  it("mirrors a hiking site's trailPageTitle fallback order: drop ' Hike', state instead of section, drop ' Trail', bare name", () => {
    const build = (name: string, where: string, hike: boolean) => `${name} (${where})${hike ? ": 3.0 mi Hike" : ": 3.0 mi"}`;
    const candidates = [
      build("Delicate Arch Trail", "Southern Utah", true), // 48 chars
      build("Delicate Arch Trail", "Southern Utah", false), // 43 chars
      build("Delicate Arch Trail", "Utah", false), // 34 chars
      build("Delicate Arch", "Utah", false), // 28 chars
    ];
    // A budget small enough that every fallback but the last is tried and rejected.
    expect(fitTitle(candidates, 40)).toBe("Delicate Arch Trail (Utah): 3.0 mi");
    // The hiking site's own budget (60 - " | Hikesite".length = 49) is roomy enough that the first candidate already fits.
    expect(fitTitle(candidates, titleBudget(" | Hikesite"))).toBe(candidates[0]);
  });

  it("returns the LAST candidate, even over budget, when none fit — a title beats no title", () => {
    expect(fitTitle(["Way too long for any reasonable budget at all"], 5)).toBe("Way too long for any reasonable budget at all");
  });

  it("throws for an empty candidate list", () => {
    expect(() => fitTitle([], 60)).toThrow(/candidates must not be empty/);
  });
});

describe("isTitleTaken", () => {
  it("is true for an exact match", () => {
    expect(isTitleTaken("Sunset Cliffs Trail", ["Sunset Cliffs Trail", "Other Trail"])).toBe(true);
  });

  it("is false when nothing matches", () => {
    expect(isTitleTaken("Sunset Cliffs", ["Sunset Cliffs Trail"])).toBe(false);
  });

  it("ignores case and surrounding whitespace", () => {
    expect(isTitleTaken("  sunset CLIFFS trail  ", ["Sunset Cliffs Trail"])).toBe(true);
  });

  it("is false for an empty, null or undefined list", () => {
    expect(isTitleTaken("Anything", [])).toBe(false);
    expect(isTitleTaken("Anything", null)).toBe(false);
    expect(isTitleTaken("Anything", undefined)).toBe(false);
  });

  it("is the hiking site's rule itself: a bare name stays bare only when a sibling already holds the ' Trail' form", () => {
    const siblingHasTrail = ["Sunset Cliffs Trail"];
    const noSibling: string[] = [];
    const displayName = (name: string, siblings: readonly string[]) => (isTitleTaken(`${name} Trail`, siblings) ? name : `${name} Trail`);
    expect(displayName("Sunset Cliffs", siblingHasTrail)).toBe("Sunset Cliffs");
    expect(displayName("Sunset Cliffs", noSibling)).toBe("Sunset Cliffs Trail");
  });
});
