import { describe, expect, it } from "vitest";
import {
  assertMetadataFits,
  assertNapConsistent,
  assertNoBannedClaims,
  assertTitlesFit,
  checkNapConsistency,
  descriptionFits,
  expectNoBannedClaims,
  expectTitlesFit,
  metadataFits,
  titleFits,
  type NapCanonical,
} from "../testing.js";

/**
 * Modeled on google-setup.test.ts's "one name and address, everywhere a
 * search engine compares them" (129-187) and "the retitled pages fit a
 * search result" (197-219) — generalized so a second project's own vitest
 * suite can run the same checks with no app-specific knowledge baked in.
 */

const CANONICAL: NapCanonical = {
  name: "Acme Glass",
  address: "500 Main St, Springfield, UT 84000",
  phone: "(801) 555-0100",
};

describe("checkNapConsistency", () => {
  it("passes when every surface carries the canonical name, address and phone exactly", () => {
    const result = checkNapConsistency(CANONICAL, [
      { name: "footer", content: "Acme Glass · 500 Main St, Springfield, UT 84000 · (801) 555-0100" },
      { name: "Organization JSON-LD", content: JSON.stringify({ "@type": "Organization", name: CANONICAL.name, address: CANONICAL.address, telephone: CANONICAL.phone }) },
    ]);
    expect(result).toEqual({ ok: true, checkedSurfaces: 2, mismatches: [] });
  });

  it("reports a surface missing the phone, by name and field", () => {
    const result = checkNapConsistency(CANONICAL, [{ name: "/privacy", content: "Acme Glass, 500 Main St, Springfield, UT 84000" }]);
    expect(result.ok).toBe(false);
    expect(result.mismatches).toEqual([{ surface: "/privacy", field: "phone", expected: CANONICAL.phone }]);
  });

  it("reports a surface that carries a DIFFERENT address as a mismatch too (not an exact match)", () => {
    const result = checkNapConsistency(CANONICAL, [{ name: "old footer", content: "Acme Glass, 500 Main Street, Springfield, UT 84000, (801) 555-0100" }]);
    expect(result.mismatches).toEqual([{ surface: "old footer", field: "address", expected: CANONICAL.address }]);
  });

  it("only checks the fields a surface declares, when it declares them (a surface that never shows a phone)", () => {
    const result = checkNapConsistency(CANONICAL, [{ name: "/about teaser", content: "Visit Acme Glass at 500 Main St, Springfield, UT 84000.", fields: ["name", "address"] }]);
    expect(result.ok).toBe(true);
  });

  it("never checks a field the canonical never set (no phone published)", () => {
    const noPhone: NapCanonical = { name: "Acme Glass", address: "500 Main St, Springfield, UT 84000" };
    const result = checkNapConsistency(noPhone, [{ name: "footer", content: "Acme Glass, 500 Main St, Springfield, UT 84000" }]);
    expect(result).toEqual({ ok: true, checkedSurfaces: 1, mismatches: [] });
  });

  it("checks every surface, not just the first", () => {
    const result = checkNapConsistency(CANONICAL, [
      { name: "footer", content: "nothing here" },
      { name: "/contact", content: "nothing here either" },
    ]);
    expect(result.mismatches.map((m) => m.surface)).toEqual(["footer", "footer", "footer", "/contact", "/contact", "/contact"]);
  });
});

describe("assertNapConsistent", () => {
  it("does nothing when the result is ok", () => {
    expect(() => assertNapConsistent({ ok: true, checkedSurfaces: 1, mismatches: [] })).not.toThrow();
  });

  it("throws a readable message naming the surface and field", () => {
    const result = checkNapConsistency(CANONICAL, [{ name: "/legal", content: "Acme Glass" }]);
    expect(() => assertNapConsistent(result)).toThrow(/\/legal.*"address"/s);
    expect(() => assertNapConsistent(result)).toThrow(/"phone"/s);
  });
});

describe("titleFits", () => {
  it("passes a short title with the brand", () => {
    const result = titleFits("Shower Doors | Acme Glass", { brand: "| Acme Glass" });
    expect(result).toEqual({ ok: true, title: "Shower Doors | Acme Glass", length: 25, max: 60, hasBrand: true, issues: [] });
  });

  it("fails a title over 60 characters, as a client app's 69-character home title did", () => {
    const long = "Shower Doors, Mirrors & Glass Installation in Utah | Acme Glass";
    const result = titleFits(long);
    expect(result.ok).toBe(false);
    expect(result.length).toBe(long.length);
    expect(result.issues[0]).toContain(`${long.length} characters`);
  });

  it("fails a title missing the required brand suffix", () => {
    const result = titleFits("Shower Doors", { brand: "| Acme Glass" });
    expect(result.ok).toBe(false);
    expect(result.hasBrand).toBe(false);
    expect(result.issues).toContain('the title does not include the brand "| Acme Glass"');
  });

  it("fails an empty title", () => {
    expect(titleFits("").ok).toBe(false);
    expect(titleFits(null).ok).toBe(false);
    expect(titleFits(undefined).ok).toBe(false);
  });

  it("resolves Next's Metadata title shape ({ absolute }) the way generateMetadata/metadata exports it", () => {
    expect(titleFits({ absolute: "Shower Doors | Acme Glass" }).title).toBe("Shower Doors | Acme Glass");
    expect(titleFits({ default: "Shower Doors" }).title).toBe("Shower Doors");
  });

  it("skips the brand check when no brand is given", () => {
    expect(titleFits("Shower Doors").hasBrand).toBeNull();
  });
});

describe("descriptionFits", () => {
  it("passes a description within the default 50-155 range", () => {
    const text = "Acme Glass installs frameless shower doors and mirrors across Utah County, measured and fitted by hand.";
    expect(descriptionFits(text)).toEqual({ ok: true, description: text, length: text.length, min: 50, max: 155, issues: [] });
  });

  it("fails a description under the minimum", () => {
    const result = descriptionFits("Too short.");
    expect(result.ok).toBe(false);
    expect(result.issues[0]).toContain("under the 50-character minimum");
  });

  it("fails a description over the maximum", () => {
    const result = descriptionFits("x".repeat(200));
    expect(result.ok).toBe(false);
    expect(result.issues[0]).toContain("over the 155-character limit");
  });

  it("fails an empty or missing description", () => {
    expect(descriptionFits("").ok).toBe(false);
    expect(descriptionFits(null).ok).toBe(false);
    expect(descriptionFits(undefined).ok).toBe(false);
  });

  it("takes custom min/max", () => {
    expect(descriptionFits("A short one.", { min: 5, max: 20 }).ok).toBe(true);
  });
});

describe("metadataFits", () => {
  it("passes a page whose title and description both fit", () => {
    const result = metadataFits({
      title: { absolute: "Shower Doors | Acme Glass" },
      description: "Acme Glass installs frameless shower doors and mirrors across Utah County, measured and fitted by hand.",
    });
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it("collects issues from both title and description", () => {
    const result = metadataFits({ title: "", description: "" });
    expect(result.ok).toBe(false);
    expect(result.issues).toEqual(["the title is empty", "the description is empty"]);
  });

  it("passes options through to each", () => {
    const result = metadataFits({ title: "Doors", description: "A short one." }, { title: { brand: "Acme" }, description: { min: 5, max: 20 } });
    expect(result.title.ok).toBe(false); // no brand
    expect(result.description.ok).toBe(true);
  });
});

describe("assertMetadataFits", () => {
  it("does nothing when ok", () => {
    expect(() => assertMetadataFits(metadataFits({ title: { absolute: "Doors | Acme" }, description: "A description long enough to pass the default fifty character minimum easily." }))).not.toThrow();
  });

  it("throws a readable message listing every issue", () => {
    expect(() => assertMetadataFits(metadataFits({ title: "", description: "" }), "/services")).toThrow(/\/services doesn't fit[\s\S]*title is empty[\s\S]*description is empty/);
  });
});

/**
 * Modeled on a hiking site's page-titles.test.ts (one it.each for length and
 * brand, a second for uniqueness) and a puzzle site's seed-posts.test.ts, now
 * as one reusable check instead of two hand-written ones per project.
 */
describe("expectTitlesFit", () => {
  it("passes a batch of short, unique, already-rendered titles", () => {
    expect(expectTitlesFit(["Home | Acme", "Pricing | Acme", "Contact | Acme"])).toEqual([]);
  });

  it("checks the WHOLE rendered title against `max`, suffix included, from raw titles", () => {
    const offenders = expectTitlesFit(["x".repeat(55)], { suffix: " | Acme Glass" });
    expect(offenders).toHaveLength(1);
    expect(offenders[0]!.issues[0]).toContain(`${55 + " | Acme Glass".length} characters with the suffix`);
  });

  it("passes a raw title that fits once the suffix is added", () => {
    expect(expectTitlesFit(["Pricing"], { suffix: " | Acme Glass" })).toEqual([]);
  });

  it("reports two titles that render the same, each naming the other", () => {
    const offenders = expectTitlesFit({ "/a": "Sunset Cliffs", "/b": "Sunset Cliffs", "/c": "Different" });
    expect(offenders.map((o) => o.key)).toEqual(["/a", "/b"]);
    expect(offenders[0]!.issues).toEqual(["is the same title as /b"]);
    expect(offenders[1]!.issues).toEqual(["is the same title as /a"]);
  });

  it("ignores case and surrounding whitespace for the uniqueness check", () => {
    expect(expectTitlesFit([" Sunset Cliffs ", "sunset cliffs"])).toHaveLength(2);
  });

  it("skips the uniqueness check when asked", () => {
    expect(expectTitlesFit(["Same", "Same"], { unique: false })).toEqual([]);
  });

  it("reports an empty title", () => {
    expect(expectTitlesFit(["", "Fine"])[0]!.issues).toEqual(["the title is empty"]);
  });

  it("takes a plain array (keyed by index) or a record (keyed by name)", () => {
    expect(expectTitlesFit(["x".repeat(61)])[0]!.key).toBe("0");
    expect(expectTitlesFit({ "/pricing": "x".repeat(61) })[0]!.key).toBe("/pricing");
  });
});

describe("assertTitlesFit", () => {
  it("does nothing when every title fits and is unique", () => {
    expect(() => assertTitlesFit(["Home | Acme", "Pricing | Acme"])).not.toThrow();
  });

  it("throws a readable message naming the offending key and title", () => {
    expect(() => assertTitlesFit({ "/pricing": "x".repeat(61) }, {}, "page titles")).toThrow(/page titles: 1 title doesn't fit[\s\S]*\/pricing \("x+"\)/);
  });
});

/** Modeled on a hiking site's llms-claims.test.ts: a project's own banned-phrase list, checked against text it renders. */
describe("expectNoBannedClaims", () => {
  it("passes text that names none of the banned phrases", () => {
    expect(expectNoBannedClaims("Illustrated hiking trail cards.", ["gpx", "turn-by-turn", "colorado"])).toEqual({ ok: true, matches: [] });
  });

  it("finds a banned phrase, case-insensitively, with its position", () => {
    const result = expectNoBannedClaims("Export a GPX file for your watch.", ["gpx"]);
    expect(result.ok).toBe(false);
    expect(result.matches).toEqual([{ phrase: "gpx", index: 9 }]);
  });

  it("finds every banned phrase present, not just the first", () => {
    const result = expectNoBannedClaims("Made in Colorado with turn-by-turn directions.", ["colorado", "turn-by-turn"]);
    expect(result.matches.map((m) => m.phrase)).toEqual(["colorado", "turn-by-turn"]);
  });

  it("ignores a phrase that never matches", () => {
    expect(expectNoBannedClaims("", ["anything"])).toEqual({ ok: true, matches: [] });
  });
});

describe("assertNoBannedClaims", () => {
  it("does nothing when nothing matches", () => {
    expect(() => assertNoBannedClaims("Illustrated hiking trail cards.", ["gpx"])).not.toThrow();
  });

  it("throws a readable message naming the phrase", () => {
    expect(() => assertNoBannedClaims("Export a GPX file.", ["gpx"], "llms-full.txt")).toThrow(/llms-full\.txt states a claim[\s\S]*"gpx"/);
  });
});
