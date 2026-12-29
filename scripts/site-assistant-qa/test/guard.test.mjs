import { describe, expect, it } from "vitest";
import { CEILINGS, DEFAULTS, estimate, estimateLines, isLocalBase, relaySettings } from "../lib/guard.mjs";

const ready = ["--wave", "w", "--base", "https://staging.example.com", "--owner-approved", "--max-cents", "100"];

describe("the relay's guard", () => {
  it("with no flags: the defaults' cost, and four refusals", () => {
    const run = relaySettings([]);
    expect(run.errors).toEqual([]);
    expect(run.cost).toEqual({ answers: 120, expectedCents: 72, worstCents: 1800 });
    expect(run.refusals).toEqual([
      expect.stringMatching(/^no --owner-approved/),
      expect.stringMatching(/^no --max-cents/),
      expect.stringMatching(/^no --base/),
      expect.stringMatching(/^no --wave/),
    ]);
    expect(estimateLines(run).join("\n")).toMatch(/Expected cost: about 72¢[\s\S]*Worst case: \$18\.00[\s\S]*Cap: none given/);
  });

  it("no default reaches 30 chats, and no flag passes the ceilings", () => {
    expect(DEFAULTS.chats).toBeLessThanOrEqual(30);
    expect(relaySettings(["--chats", String(CEILINGS.chatsPerRun + 1)]).errors).toEqual([expect.stringMatching(/--chats is at most 100 a run \(two halves of 100/)]);
    expect(relaySettings(["--rounds", "13"]).errors).toEqual(["--rounds is at most 12, not 13"]);
    expect(relaySettings(["--max-answers", "601"]).errors).toEqual(["--max-answers is at most 600, not 601"]);
    expect(relaySettings(["--concurrency", "17", "--rpm", "121"]).errors).toEqual(["--concurrency is at most 16, not 17", "--rpm is at most 120, not 121"]);
    expect(relaySettings(["--half", "3"]).errors).toEqual(["--half is at most 2, not 3"]);
    expect(relaySettings(["--chats", "2.5"]).errors).toEqual(['--chats must be a whole number, not "2.5"']);
    expect(relaySettings(["--chats"]).errors).toEqual(["--chats needs a value"]);
    expect(relaySettings(["--yes"]).errors).toEqual(["unknown flag --yes"]);
  });

  it("clamps an out-of-range flag to the nearest allowed value, so the estimate never prices a run that can't happen", () => {
    const run = relaySettings(["--chats", "99999"]);
    expect(run.settings.chats).toBe(CEILINGS.chatsPerRun);
    expect(run.clamped).toEqual([{ flag: "--chats", given: "99999", used: CEILINGS.chatsPerRun }]);
    expect(run.errors).toEqual([expect.stringMatching(/^--chats is at most 100 a run .*, not 99999$/)]);
    expect(run.cost).toEqual({ answers: 600, expectedCents: 360, worstCents: 9000 });
    const lines = estimateLines(run).join("\n");
    expect(lines).not.toContain("99999");
    expect(lines).toContain("100 chats x 6 rounds, at most 600 answers: 600 answers.");
    expect(lines).toContain("refused below and priced here at the nearest allowed value: --chats 100.");
    expect(relaySettings(["--chats", "0"]).settings.chats).toBe(1);
    expect(relaySettings(["--rounds", "0"]).errors).toEqual(["--rounds is at least 1, not 0"]);
    expect(relaySettings(["--chats", "2.5"]).clamped).toEqual([]);
    expect(relaySettings([]).clamped).toEqual([]);
    expect(estimateLines(relaySettings([])).join("\n")).not.toContain("Out of range");
  });

  it("starts only with the owner's yes, a cap, a site and a wave, and a cost under the cap", () => {
    expect(relaySettings(ready).refusals).toEqual([]);
    expect(relaySettings(ready.filter((a) => a !== "--owner-approved")).refusals).toEqual([expect.stringMatching(/^no --owner-approved/)]);
    const over = relaySettings([...ready.slice(0, 5), "--max-cents", "50"]);
    expect(over.refusals).toEqual(["the expected cost (72¢) is over --max-cents 50: fewer chats, fewer rounds or a lower --max-answers"]);
    expect(relaySettings([...ready, "--chats", "30", "--rounds", "6"]).refusals).toEqual(["the expected cost (108¢) is over --max-cents 100: fewer chats, fewer rounds or a lower --max-answers"]);
  });

  it("caps the answers, and prices them at the estimate and the booked worst case", () => {
    expect(estimate({ chats: 30, rounds: 6, maxAnswers: 100, centsPerAnswer: 0.6, worstCentsPerAnswer: 15 })).toEqual({ answers: 100, expectedCents: 60, worstCents: 1500 });
    expect(relaySettings(["--chats", "10", "--rounds", "3"]).settings.maxAnswers).toBe(30);
  });

  it("won't price a deployed site's answers at nothing, and wants https there", () => {
    expect(relaySettings([...ready, "--cents-per-answer", "0"]).errors).toEqual([expect.stringMatching(/^--cents-per-answer is at least 0\.1 against a deployed site/)]);
    expect(relaySettings(["--base", "http://staging.example.com"]).errors).toEqual(["--base must be https, unless it is this machine"]);
    expect(relaySettings(["--base", "nowhere"]).errors).toEqual([expect.stringMatching(/^--base must be a site's address/)]);
    expect(relaySettings(["--base", "http://localhost:3000", "--cents-per-answer", "0"]).errors).toEqual([]);
    expect(relaySettings(["--page", "ai"]).errors).toEqual(['--page is a path that starts with "/"']);
    expect(isLocalBase("http://site.localhost:3000")).toBe(true);
    expect(isLocalBase("https://example.com")).toBe(false);
  });
});
