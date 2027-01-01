import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createSiteCheck } from "../check.js";
import { createSiteKnowledge } from "../knowledge.js";
import type { SiteProfile } from "../profile.js";
import { PROFILE } from "./synthetic-site.js";
import { corpusHashes, type CorpusCheck, type CorpusFixture, type CorpusKnowledge } from "./v030-corpus.js";

/**
 * WITHOUT PUBLISHED FIGURES OR TURN NOTES, 0.4 IS 0.3.0, BYTE FOR BYTE. The fixture is what 0.3.0's own check and
 * knowledge made of the package's own test strings (v030-corpus.ts says how); this release must make the same of
 * every one, in every result, every coverage read, every request and the prompt. A site that sets neither option
 * sees no answer move, and its replay gate stays green.
 */

const fixture = JSON.parse(readFileSync(new URL("./fixtures/v030-corpus.json", import.meta.url), "utf8")) as CorpusFixture;

function run(profile: SiteProfile<boolean>) {
  const check = createSiteCheck(profile) as unknown as CorpusCheck;
  const knowledge = createSiteKnowledge(profile) as unknown as CorpusKnowledge;
  return corpusHashes(check, knowledge, fixture.replies, fixture.messages, fixture.earlier);
}

/** The replies whose hash moved, named, so a failure says which. */
function moved(now: readonly string[], then: readonly string[]): string[] {
  return now.flatMap((hash, i) => (hash === then[i] ? [] : [fixture.replies[i]!]));
}

describe("0.4 without published figures or turn notes is 0.3.0", () => {
  it("the corpus is the package's own strings, hundreds of them", () => {
    expect(fixture.replies.length).toBeGreaterThan(800);
    expect(fixture.check).toHaveLength(fixture.replies.length);
    expect(fixture.requests).toHaveLength(fixture.replies.length);
  });

  it.each([
    ["the profile as 0.3 wrote it", PROFILE],
    ["an empty publishedFigures", { ...PROFILE, check: { ...PROFILE.check, publishedFigures: [] } }],
    ["startingPriceNames with no figures", { ...PROFILE, check: { ...PROFILE.check, startingPriceNames: ["the minimum", "the upkeep floor"] } }],
    ["turnNotes that add nothing", { ...PROFILE, prompt: { ...PROFILE.prompt, turnNotes: () => [] } }],
  ] as const)("%s: every check, coverage read, request and the prompt, case for case", (_name, profile) => {
    const now = run(profile as SiteProfile<boolean>);
    expect(moved(now.check, fixture.check)).toEqual([]);
    expect(moved(now.requests, fixture.requests)).toEqual([]);
    expect(now.prompt).toBe(fixture.prompt);
  });
});

describe("with published figures, only a reply holding money or a starting price can move", () => {
  it("every reply that moves holds a sign, a digit, money in words or a starting price by name", () => {
    const withFigures: SiteProfile<boolean> = {
      ...PROFILE,
      check: { ...PROFILE.check, publishedFigures: [{ figure: "$2,500", of: ["repipes?", "starters?"] }, { figure: "$150 a month", of: ["upkeep"] }] },
    };
    const now = run(withFigures);
    const changed = moved(now.check, fixture.check);
    expect(changed.filter((reply) => !/[$€£¥\d]|\b(?:grand|thousand|hundred)\b|\b(?:starting|starter)\s+(?:price|figure|rate|cost)/i.test(reply))).toEqual([]);
    // The requests and the prompt don't read the figures at all.
    expect(moved(now.requests, fixture.requests)).toEqual([]);
    expect(now.prompt).toBe(fixture.prompt);
  });
});
