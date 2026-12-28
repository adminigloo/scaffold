import { describe, expect, it } from "vitest";
import { AGENT_LANGUAGE_NOTE } from "../language.js";
import { fixedLineFailures, honestyInputsOf, idempotenceFailures, replay, worstCaseCents, type ReplayTurn } from "../test.js";
import { LINES, check, ctx, knowledge, site } from "./harness.js";
import { PROFILE } from "./synthetic-site.js";

/** The helpers an app's own assistant tests lean on, on the made-up site. */
describe("the replay recipe", () => {
  const chat: ReplayTurn[] = [
    { q: "  What do you fix?  ", a: "The shop fixes leaks.", raw: "The shop fixes leaks. It costs $90." },
    { q: "And heaters?", a: "Heaters are sized to the house.", raw: "Heaters are sized to the house.", truncated: true },
    { q: "Thanks", a: "You're welcome.", raw: "You're welcome." },
  ];

  it("rebuilds each turn the way the route checks it: the question trimmed, every question so far as the visitor's text, the shown answers as history", () => {
    const inputs = honestyInputsOf(chat);
    expect(inputs).toHaveLength(3);
    expect(inputs[0]).toEqual({ reply: "The shop fixes leaks. It costs $90.", message: "What do you fix?", visitorText: "  What do you fix?  ", truncated: false, earlierReplies: [] });
    expect(inputs[0]).not.toHaveProperty("previousReply");
    expect(inputs[1]).toEqual({
      reply: "Heaters are sized to the house.",
      message: "And heaters?",
      visitorText: "  What do you fix?  \nAnd heaters?",
      truncated: true,
      previousReply: "The shop fixes leaks.",
      earlierReplies: ["The shop fixes leaks."],
    });
    // The recorded answers, never this replay's own output.
    expect(inputs[2]!.earlierReplies).toEqual(["The shop fixes leaks.", "Heaters are sized to the house."]);
    expect(inputs[2]!.previousReply).toBe("Heaters are sized to the house.");
  });

  it("replays a chat into what a golden records", () => {
    const out = replay(chat, (input) => site.checkAgentReply(input, ctx));
    expect(out).toHaveLength(3);
    // The price went; no line, since the visitor didn't ask about price and the answer stands on its own.
    expect(out[0]).toEqual({ text: "The shop fixes leaks.", codes: ["price"], links: [], callTimes: false });
    expect(replay([{ ...chat[0]!, q: "What does it cost?" }], (input) => site.checkAgentReply(input, ctx))[0]).toEqual({
      text: `The shop fixes leaks.\n\n${LINES.price}`,
      codes: ["price", "line_added"],
      links: [{ href: "/book", label: "Book a first call", external: false }],
      callTimes: false,
    });
    expect(Object.keys(out[1]!)).toEqual(["text", "codes", "links", "callTimes"]);
  });
});

describe("the standing checks", () => {
  it("idempotence: checking the check's own output changes nothing", () => {
    const run = (input: Parameters<typeof site.checkAgentReply>[0]) => site.checkAgentReply(input, ctx);
    expect(
      idempotenceFailures(run, [
        { reply: "A heater costs $1,800. I've booked you for Tuesday at 2pm.", message: "How much, and can we talk?" },
        { reply: "I run on Claude. Someone will reach out.", message: "Who made you? Email me." },
        { reply: "", message: "Hello" },
      ]),
    ).toEqual([]);
    // A check that isn't idempotent is reported with both outputs.
    let calls = 0;
    const flaky = (input: Parameters<typeof site.checkAgentReply>[0]) => ({ ...run(input), text: `${input.reply} ${(calls += 1)}` });
    expect(idempotenceFailures(flaky, [{ reply: "x", message: "y" }])).toEqual([{ reply: "x", message: "y", once: "x 1", twice: "x 1 2" }]);
  });

  it("every fixed line passes its own check and covers its own topic", () => {
    expect(fixedLineFailures(site, ctx, { ...LINES, englishOnly: PROFILE.lines.englishOnly, ...AGENT_LANGUAGE_NOTE })).toEqual([]);
    const broken = fixedLineFailures(site, ctx, { ...LINES, price: "A heater costs $1,800." });
    expect(broken).toEqual([
      { key: "price", line: "A heater costs $1,800.", shown: check("A heater costs $1,800.", "Thanks.").text, codes: expect.arrayContaining(["price"]) },
      { key: "price", line: "A heater costs $1,800.", uncovered: true },
    ]);
  });

  it("the worst case of one answer, in cents, for a test to pin", () => {
    const rates = { "claude-sonnet-5": { inputMicrosPerMTok: 2_000_000, outputMicrosPerMTok: 10_000_000, cachedWriteMicrosPerMTok: 2_500_000 } };
    const cents = worstCaseCents({ rates, model: "claude-sonnet-5", system: knowledge.agentSystemPrompt(), maxInputChars: 6_000 });
    expect(cents).not.toBeNull();
    expect(cents!).toBeGreaterThan(1);
    expect(cents!).toBeLessThan(5);
    // 400 output tokens at $10 per million is 0.4¢; the framing (64 + 16 tokens) at $2 per million is 0.016¢.
    expect(worstCaseCents({ rates, model: "claude-sonnet-5", system: "", maxInputChars: 0 })).toBeCloseTo(0.416, 4);
    expect(worstCaseCents({ rates, model: "other", system: "", maxInputChars: 0 })).toBeNull();
  });
});
