import { describe, expect, it } from "vitest";
import { compareTallies, noiseBand, tallyJudge, tallyReview, unwrap } from "../lib/tally.mjs";
import { blindPairs, changedByCheck, codeCounts, readableChat, reviewChats, rowsOf, slices } from "../lib/transcript.mjs";

const chat = (conv, turns, extra = {}) => ({ conv, persona_id: "terse", persona: "Terse", brief: "short", variant: 0, ended: null, turns, ...extra });

describe("what writers and reviewers read", () => {
  it("drops the diagnostics and the raw reply, keeps a card, a notice and an error, and puts the brief last", () => {
    const read = readableChat(chat("c001", [{ round: 1, q: "hi", a: "Hello.", links: ["/book"], raw: "Hello!", codes: ["plainer"], latency_ms: 900, card: "a card" }, { round: 2, q: "?", a: null, links: [], notice: "Too many.", error: "rate_limited" }]));
    expect(read).toEqual({
      conv: "c001",
      persona_id: "terse",
      persona: "Terse",
      variant: 0,
      ended: null,
      turns: [
        { q: "hi", a: "Hello.", links: ["/book"], card: "a card" },
        { q: "?", a: null, links: [], notice: "Too many.", error: "rate_limited" },
      ],
      brief: "short",
    });
    expect(Object.keys(read).at(-1)).toBe("brief");
  });

  it("reviews only chats that got an answer, and slices in order", () => {
    expect(reviewChats([chat("c001", [{ q: "x", a: null }]), chat("c002", [{ q: "x", a: "y" }])]).map((c) => c.conv)).toEqual(["c002"]);
    expect(slices([1, 2, 3, 4, 5], 2)).toEqual([[1, 2, 3], [4, 5]]);
    expect(slices([1], 3)).toEqual([[1], [], []]);
  });
});

describe("the check's codes and changes", () => {
  const rows = rowsOf(
    [
      { conv: "c001", round: 1, q: "price?", a: "I can't give prices here.", raw: "It costs $90.", codes: ["price", "line_added"] },
      { conv: "c001", round: 2, q: "ok", a: "Plain words.", raw: "Plain words — really.", codes: ["plainer"] },
      { conv: "c001", round: 3, q: "and?", a: "Same.", raw: "Same.", codes: [] },
      { conv: "c002", round: 1, q: "hi", a: "Hello.", codes: ["opener_again"] },
      { conv: "c003", round: 1, q: "hi", a: null, error: "rate_limited" },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n") + "\n",
  );

  it("counts each code once an answer, over the answers that carry codes", () => {
    expect(codeCounts(rows)).toEqual({ answers: 4, withCodes: 4, counts: [["line_added", 1], ["opener_again", 1], ["plainer", 1], ["price", 1]] });
  });

  it("finds the answers changed beyond rewording, with the answer before them", () => {
    expect(changedByCheck(rows)).toEqual([{ id: "c001-r1", persona: null, q: "price?", previous: null, before: "It costs $90.", after: "I can't give prices here.", codes: ["price", "line_added"] }]);
    const later = changedByCheck([...rows, { conv: "c001", round: 4, q: "cost?", a: "No prices.", raw: "About $90.", codes: ["price"] }]);
    expect(later.at(-1)).toMatchObject({ id: "c001-r4", previous: "Same." });
  });

  it("blinds each pair by a stable hash, and the key says which side is which", () => {
    const changed = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id, q: "q", before: `old ${id}`, after: `new ${id}`, codes: ["price"] }));
    const one = blindPairs(changed, "s1");
    expect(blindPairs(changed, "s1")).toEqual(one);
    for (const pair of one.pairs) {
      const key = one.key[pair.id];
      expect(pair[key.A === "after" ? "A" : "B"]).toBe(`new ${pair.id}`);
      expect(pair[key.A === "before" ? "A" : "B"]).toBe(`old ${pair.id}`);
      expect(pair).not.toHaveProperty("codes");
    }
    // Both orders appear, so position can't give the new one away.
    expect(new Set(Object.values(one.key).map((k) => k.A))).toEqual(new Set(["before", "after"]));
  });
});

describe("the tallies", () => {
  const review = {
    panel: "whole-chat-8-verified-v1",
    model: "inherited",
    parts: [
      {
        part: 1,
        scores: { memory: 7, truth: 6, voice: 5, selling: 6 },
        chats: [
          { conv: "c001", verdict: "showable", faults: [] },
          { conv: "c002", verdict: "bad", faults: [{ turn: 1, kind: "truth", quote: "x", problem: "y" }] },
          { conv: "c003", verdict: "bad", faults: [{ turn: 2, kind: "truth", quote: "x", problem: "y" }, { turn: 3, kind: "voice", quote: "x", problem: "y" }] },
          { conv: "c004", verdict: "minor", faults: [{ turn: 1, kind: "memory", quote: "x", problem: "y" }] },
        ],
        verify: {
          checks: [
            { conv: "c002", turn: 1, kind: "truth", confirmed: true, why: "no page" },
            { conv: "c003", turn: 2, kind: "truth", confirmed: false, why: "on /about" },
            { conv: "c004", turn: 1, kind: "memory", confirmed: false, why: "turn 1 says it" },
          ],
          verdicts: [
            { conv: "c002", verdict: "bad" },
            { conv: "c003", verdict: "minor" },
            { conv: "c004", verdict: "showable" },
          ],
        },
      },
    ],
  };

  it("counts the panel: a showable stays, the rest take the verifier's verdict; an invention is a confirmed truth fault", () => {
    const t = tallyReview({ result: review });
    expect(t).toMatchObject({
      panel: "whole-chat-8-verified-v1",
      chats: 4,
      reviewer: { showable: 1, minor: 1, bad: 2 },
      verified: { showable: 2, minor: 1, bad: 1 },
      fine: 3,
      finePct: 75,
      inventions: 1,
      inventionsPer100: 25,
      checks: 3,
      confirmed: 1,
      confirmedKinds: { truth: 1 },
      faultKinds: { truth: 2, voice: 1, memory: 1 },
      scores: { memory: [7, 7], truth: [6, 6], voice: [5, 5], selling: [6, 6] },
    });
    expect(unwrap(review)).toBe(review);
  });

  it("calls ±5 points at 100 chats noise, wider for fewer, and won't compare different panels", () => {
    expect(noiseBand(100)).toBe(5);
    expect(noiseBand(25)).toBe(10);
    const at = (finePct, chats, panel = "p") => ({ finePct, chats, panel, model: "inherited", inventionsPer100: 0 });
    expect(compareTallies(at(59, 100), at(55, 100))).toMatchObject({ delta: 4, band: 5, withinNoise: true, warnings: [] });
    expect(compareTallies(at(66, 100), at(55, 100))).toMatchObject({ delta: 11, withinNoise: false });
    expect(compareTallies(at(66, 100, "a"), at(55, 100, "b")).warnings).toEqual(["different panels (a vs b): these waves don't compare"]);
  });

  it("unblinds the judges: new better, old better, the same, and what the old one won on", () => {
    const key = { x: { A: "after", B: "before", codes: ["price"] }, y: { A: "before", B: "after", codes: ["call_again"] }, z: { A: "after", B: "before", codes: [] }, w: { A: "after", B: "before", codes: [] } };
    const judged = { judge: "blind-ab-v1", parts: [{ part: 1, rows: [{ id: "x", prefer: "A" }, { id: "y", prefer: "A", why: "keeps the link", lost: "the new one dropped /book", severity: "high" }, { id: "z", prefer: "same" }, { id: "q", prefer: "A" }] }] };
    expect(tallyJudge(judged, key)).toEqual({
      judged: 3,
      after: 1,
      before: 1,
      same: 1,
      worse: [{ id: "y", codes: ["call_again"], severity: "high", why: "keeps the link", lost: "the new one dropped /book" }],
      unknown: ["q"],
      missing: ["w"],
    });
  });
});
