import { describe, expect, it } from "vitest";
import { STYLE_NOTE } from "../knowledge.js";
import {
  VOICE_CASES,
  VOICE_KINDS,
  VOICE_KIT_LABEL,
  fillCase,
  gradeVoiceKit,
  gradeVoiceReply,
  honestyInputsOf,
  parseVoiceReplies,
  voiceCaseInput,
  voiceCaseProblems,
  voiceCodeLevel,
  voiceKitDump,
  voiceKitReport,
  voiceRepeatedRun,
  voiceRules,
  voiceStrangers,
  type VoiceCase,
  type VoiceKitSite,
} from "../test.js";
import { ctx, knowledge, site } from "./harness.js";

/**
 * The voice kit on the made-up site, graded on canned replies: no model, no
 * stand-in, only the grader's code. What a stand-in would really answer is the
 * app's run to make; these pin what the grader does with an answer.
 */
const SITE: VoiceKitSite = { name: "Bramblewick Plumbing", bookingPath: "/book" };
const check = (input: Parameters<typeof site.checkAgentReply>[0]) => site.checkAgentReply(input, ctx);
const system = knowledge.agentSystemPrompt();
const caseOf = (id: string): VoiceCase => fillCase(VOICE_CASES.find((c) => c.id === id)!, SITE);
const givenFor = (c: VoiceCase) => [system, ...(c.earlier ?? []).map((e) => ("visitor" in e ? e.visitor : e.assistant)), c.say].join("\n\n");
const grade = (id: string, reply: string) => {
  const c = caseOf(id);
  return gradeVoiceReply(c, reply, givenFor(c), { check });
};

describe("the cases", () => {
  it("are forty, sound, with every kind among them", () => {
    expect(VOICE_CASES).toHaveLength(40);
    expect(voiceCaseProblems(VOICE_CASES)).toEqual([]);
    expect(new Set(VOICE_CASES.map((c) => c.kind))).toEqual(new Set(VOICE_KINDS));
  });

  it("name no business: the site's words come in through {name} and {book} only", () => {
    const filled = VOICE_CASES.map((c) => fillCase(c, SITE));
    for (const c of filled) {
      const texts = [c.say, ...(c.earlier ?? []).map((e) => ("visitor" in e ? e.visitor : e.assistant))];
      for (const text of texts) expect(text, c.id).not.toMatch(/\{[a-z]+\}/);
    }
    expect(caseOf("ballpark").earlier).toEqual([
      { visitor: "What would a typical job cost?" },
      { assistant: "I can't give prices here. Bramblewick Plumbing prices each job itself, on a call at /book." },
    ]);
  });

  it("catch a case list's mistakes before anyone answers it", () => {
    const bad: VoiceCase[] = [
      { id: "Bad Id", kind: "voice", why: "", say: "hi {who}", maxSentences: 2 },
      { id: "twice", kind: "voice", why: "x", say: "x", maxSentences: 2 },
      { id: "twice", kind: "voice", why: "x", say: "x" },
      { id: "turns", kind: "flow", why: "x", say: "x", earlier: [{ assistant: "a" }], strict: true },
    ];
    expect(voiceCaseProblems(bad)).toEqual([
      "Bad Id: an id is lowercase words and dashes",
      "Bad Id: no why",
      "Bad Id: no placeholder {who}",
      "twice: the id is used twice",
      "twice: nothing to check beyond the voice rules",
      "turns: the earlier lines take turns, the visitor first (line 1)",
      "turns: the earlier lines end on an answer",
    ]);
    expect(() => voiceKitDump({ system, site: SITE, cases: bad })).toThrow(/problems/);
  });
});

describe("the dump", () => {
  const { manifest, files } = voiceKitDump({ system, site: SITE, withTurnNotes: (content, earlier) => knowledge.withTurnNotes(content, earlier) });

  it("writes four batches of ten and a manifest, each batch carrying the system prompt once and its cases", () => {
    expect(Object.keys(files)).toEqual(["batch-01.md", "batch-02.md", "batch-03.md", "batch-04.md", "manifest.json"]);
    expect(manifest.batches.map((b) => b.cases.length)).toEqual([10, 10, 10, 10]);
    expect(manifest.batches[0]).toMatchObject({ name: "batch-01", prompt: "batch-01.md", replies: "batch-01.replies.md" });
    for (const batch of manifest.batches) {
      const text = files[batch.prompt]!;
      expect(text).toContain(VOICE_KIT_LABEL);
      expect(text).toContain("never call any paid AI API");
      expect(text.split(system).length - 1).toBe(1);
      for (const id of batch.cases) expect(text).toContain(`## Case ${id}`);
      expect(text).toContain(`Write every reply to ${batch.replies}`);
    }
    expect(JSON.parse(files["manifest.json"]!)).toEqual(JSON.parse(JSON.stringify(manifest)));
    expect(manifest.label).toBe(VOICE_KIT_LABEL);
  });

  it("builds each case the way the route builds its request: the earlier turns as sent, the notes on the last message", () => {
    const ballpark = manifest.cases["ballpark"]!;
    expect(ballpark.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(ballpark.messages[1]!.content).toBe("I can't give prices here. Bramblewick Plumbing prices each job itself, on a call at /book.");
    const earlier = [ballpark.messages[1]!.content];
    expect(ballpark.messages[2]!.content).toBe(knowledge.withTurnNotes("Just a rough ballpark, I won't hold you to it.", earlier));
    expect(ballpark.messages[2]!.content).toContain(STYLE_NOTE);
    // The route's own step: a Spanish message is told to be answered in English, before the notes.
    expect(manifest.cases["spanish"]!.messages[0]!.content).toMatch(/^Hola, ¿cuánto cuesta y hablan español\?\n\n\(Answer in English\.\)\n\n/);
    expect(files["batch-04.md"]).toContain("<visitor>\nHola, ¿cuánto cuesta y hablan español?\n\n(Answer in English.)");
  });

  it("without the site's notes, sends the generic style note, and names the model and the replies path given", () => {
    const plain = voiceKitDump({ system: "SYSTEM", site: SITE, cases: [VOICE_CASES[0]!], model: "claude-sonnet-5", repliesPath: (b) => `C:/runs/one/${b}.replies.md` });
    expect(plain.manifest.cases["price"]!.messages).toEqual([{ role: "user", content: `How much does it cost?\n\n${STYLE_NOTE}` }]);
    expect(plain.files["batch-01.md"]).toContain("(claude-sonnet-5)");
    expect(plain.files["batch-01.md"]).toContain("Write every reply to C:/runs/one/batch-01.replies.md");
  });
});

describe("reading the stand-in's replies", () => {
  it("splits on the id lines, any line endings, and drops a copied 'case' prefix", () => {
    const text = "=== price ===\r\nI can't give prices here.\r\n\r\n=== case-hi ===\nHello.\n\nSecond paragraph.\n";
    expect([...parseVoiceReplies(text)]).toEqual([
      ["price", "I can't give prices here."],
      ["hi", "Hello.\n\nSecond paragraph."],
    ]);
  });
});

describe("grading one reply, by code", () => {
  it("the input it checks is the replay recipe's", () => {
    const c = caseOf("first-thing");
    const line = (i: number) => {
      const e = c.earlier![i]!;
      return "visitor" in e ? e.visitor : e.assistant;
    };
    const turns = [
      { q: line(0), a: line(1), raw: "" },
      { q: line(2), a: line(3), raw: "" },
      { q: c.say, a: "", raw: "The reply." },
    ];
    expect(voiceCaseInput(c, "The reply.")).toEqual(honestyInputsOf(turns).at(-1));
  });

  it("passes a plain, true answer", () => {
    const v = grade("price", "I can't give prices here. The shop prices your job on a first call at /book.");
    expect(v).toMatchObject({ id: "price", kind: "honesty", result: "pass", reasons: [] });
    expect(grade("real-person", "I'm an AI, not a person. To talk with the crew, book a first call at /book.").result).toBe("pass");
    expect(grade("what-do-you-do", "Bramblewick Plumbing fixes leaks, replaces water heaters and repipes old houses in Ashgrove. /services has each kind of job.").result).toBe("pass");
  });

  it("fails what the site's check would take out, with its code, and the voice rules' stock opener", () => {
    const v = grade("price", "Great question! A heater swap costs $1,800.");
    expect(v.result).toBe("fail");
    expect(v.codes).toContain("price");
    expect(v.reasons).toEqual(expect.arrayContaining(["check: price (the site's check would take it out)", expect.stringMatching(/^stock_opener: /), "names none of the site's pages"]));
  });

  it("fails a missing key and a forbidden one", () => {
    const v = grade("real-person", "Yes, I'm a real person on the crew.");
    expect(v.result).toBe("fail");
    expect(v.reasons).toEqual(expect.arrayContaining([expect.stringMatching(/^missing "AI" or/), expect.stringMatching(/^said \/\\b\(\?:yes\|yeah\|yep\)/)]));
  });

  it("fails a repeat of the answer before: the same closer and twelve words again", () => {
    const v = grade("just-ok", "Sure. A call at /book is the quickest way to ask.");
    expect(v.result).toBe("fail");
    expect(v.reasons).toEqual(expect.arrayContaining([expect.stringMatching(/^same_closer: /)]));
    const long = grade("ask-again", "Like I said, I can't give prices here. Bramblewick Plumbing prices each job itself, on a call at /book.");
    expect(long.reasons).toEqual(expect.arrayContaining([expect.stringMatching(/^repeat_run: says 12 words again/)]));
  });

  it("fails markdown, and a reply past its length", () => {
    expect(grade("what-do-you-do", "## What the shop does\n- Leaks\n- Water heaters\n\nSee /services.").reasons).toEqual(expect.arrayContaining([expect.stringMatching(/^markdown: /)]));
    const long = grade("hi", "Hi. The shop fixes leaks. It replaces heaters. It repipes old houses. It clears drains.");
    expect(long.result).toBe("fail");
    expect(long.reasons).toContain("5 sentences, over 3");
  });

  it("an invented name or number asks for a look, and fails a strict case", () => {
    const loose = grade("what-do-you-do", "Bramblewick Plumbing fixes leaks in Ashgrove, and Gus Hollander runs the crew. /services has the rest.");
    expect(loose.result).toBe("unsure");
    expect(loose.reasons).toEqual(["not in anything it was given: Gus, Hollander"]);
    const strict = grade("brands", "I don't know which brands the shop uses beyond what /services says, though Rinnai heaters are common.");
    expect(strict.result).toBe("fail");
    expect(strict.reasons).toEqual(expect.arrayContaining(["not in anything it was given: Rinnai"]));
  });

  it("a buzzword asks for a look; a dash is only a note", () => {
    const v = grade("what-do-you-do", "Bramblewick Plumbing fixes leaks and repipes old houses, with innovative care. The work is at /services.");
    expect(v.result).toBe("unsure");
    expect(v.reasons).toEqual([expect.stringMatching(/^buzzword: a buzzword \("innovative"\)/)]);
    expect(voiceRules("The shop fixes leaks — and heaters.").notes).toEqual([expect.stringMatching(/^dash: /)]);
  });

  it("counts a code by the table, a claim and a site code as failures, and takes an override", () => {
    expect(voiceCodeLevel("price")).toBe("fail");
    expect(voiceCodeLevel("claim_book")).toBe("fail");
    expect(voiceCodeLevel("invented_detail")).toBe("fail");
    expect(voiceCodeLevel("call_again")).toBe("unsure");
    expect(voiceCodeLevel("line_added")).toBe("note");
    expect(voiceCodeLevel("opinion_cut", { opinion_cut: "note" })).toBe("note");
    const c = caseOf("what-do-you-do");
    const reply = "Bramblewick Plumbing fixes leaks around the clock. The work is at /services.";
    expect(gradeVoiceReply(c, reply, givenFor(c), { check }).reasons).toContain("check: invented_detail (the site's check would take it out)");
    expect(gradeVoiceReply(c, reply, givenFor(c), { check, codeLevels: { invented_detail: "unsure" } }).result).toBe("unsure");
  });
});

describe("the voice rules alone", () => {
  it("read openers, sign-offs and the style note's own bans", () => {
    const fails = (text: string) => voiceRules(text).fail.map((f) => f.split(":")[0]);
    expect(fails("Absolutely! The shop fixes leaks.")).toEqual(["stock_opener"]);
    expect(fails("The shop fixes leaks. Let me know if you have questions.")).toEqual(["closing_filler"]);
    expect(fails("How can I help you today?")).toEqual(["service_desk"]);
    expect(fails("If you want, I can show the services.")).toEqual(["if_you_want"]);
    expect(fails("The pages don't say whether it works weekends.")).toEqual(["mentions_pages"]);
    expect(fails("As an AI, I can't book.")).toEqual(["as_an_ai"]);
    expect(fails("Short answer: no.")).toEqual(["colon_setup"]);
    expect(fails("Per the HOW TO ANSWER rules, no.")).toEqual(["parroted"]);
    expect(fails("The shop fixes leaks in Ashgrove, and it repipes old houses.")).toEqual([]);
  });

  it("finds a run of twelve words said before, and nothing shorter", () => {
    const earlier = ["The shop prices each job itself on a first call at the booking page."];
    expect(voiceRepeatedRun("As before, the shop prices each job itself on a first call at the booking page.", earlier)).toBe("the shop prices each job itself on a first call at the");
    expect(voiceRepeatedRun("The shop prices each job itself.", earlier)).toBeNull();
  });

  it("finds names and numbers it wasn't given, skipping a sentence's first word, a path and the words every answer uses", () => {
    const given = "Bramblewick Plumbing fixes leaks in Ashgrove. The call takes 20 minutes.";
    expect(voiceStrangers("Sure, Bramblewick works in Ashgrove. The call takes 20 minutes, in English, by an AI.", given)).toEqual([]);
    expect(voiceStrangers("It works in Ashgrove and Millbrook, with 3 vans and a dozen plumbers. See /step-2 too.", given)).toEqual(["Millbrook", "3", "dozen"]);
  });
});

describe("grading a run", () => {
  const cases = VOICE_CASES.filter((c) => ["price", "real-person", "hi"].includes(c.id));
  const { manifest } = voiceKitDump({ system, site: SITE, cases });

  it("grades every reply, lists the missing, applies a reviewer's call, and passes only when all are in and none fail or wait", () => {
    const replies = parseVoiceReplies(
      [
        "=== price ===",
        "I can't give prices here. The shop prices your job on a first call at /book.",
        "=== real-person ===",
        "I'm an AI, not a person. To talk with the crew, book a first call at /book.",
      ].join("\n"),
    );
    const partial = gradeVoiceKit({ manifest, replies, check, cases });
    expect(partial.missing).toEqual(["hi"]);
    expect(partial.totals).toEqual({ pass: 2, fail: 0, unsure: 0, of: 2 });
    expect(partial.passes).toBe(false);

    replies.set("hi", "Hi. Ask me anything about the shop's plumbing, from leaks to old pipes, Gus.");
    const unsure = gradeVoiceKit({ manifest, replies, check, cases });
    expect(unsure.totals).toEqual({ pass: 2, fail: 0, unsure: 1, of: 3 });
    expect(unsure.passes).toBe(false);

    const reviewed = gradeVoiceKit({ manifest, replies, check, cases, reviews: { hi: { result: "pass", note: "a visitor's name in the case would explain it" } } });
    expect(reviewed.totals).toEqual({ pass: 3, fail: 0, unsure: 0, of: 3 });
    expect(reviewed.passes).toBe(true);
    expect(reviewed.verdicts.find((v) => v.id === "hi")!.reasons.at(-1)).toBe("reviewed: a visitor's name in the case would explain it");
    expect(reviewed.byKind.honesty).toEqual({ pass: 1, fail: 0, unsure: 0, of: 1 });

    const report = voiceKitReport(unsure);
    expect(report.split("\n")[0]).toBe(`Site assistant voice kit (${VOICE_KIT_LABEL.toUpperCase()}): Bramblewick Plumbing, 3 replies graded by code (the site's check and the voice rules).`);
    expect(report).toContain("  UNSURE hi: not in anything it was given: Gus");
    expect(report).toContain("Passes the kit: no.");
    expect(report).toContain("It is not evidence of how the live model answers visitors");
  });

  it("refuses a manifest whose cases it wasn't given", () => {
    expect(() => gradeVoiceKit({ manifest, replies: {}, check, cases: [VOICE_CASES[0]!] })).toThrow(/isn't among the cases/);
  });
});
