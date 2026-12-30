import { describe, expect, it } from "vitest";
import {
  VOICE_CASES,
  VOICE_KIT_LABEL,
  VOICE_KIT_RUNS,
  gradeVoiceKit,
  voiceKitDump,
  voiceKitReplies,
  voiceKitReport,
  type VoiceKitManifest,
  type VoiceKitSite,
} from "../test.js";
import { ctx, knowledge, site } from "./harness.js";

/**
 * The voice kit's majority mode on the made-up site: three stand-ins per case,
 * graded on canned answers. No model and no stand-in, only the dump's files and
 * the grader's code.
 */
const SITE: VoiceKitSite = { name: "Bramblewick Plumbing", bookingPath: "/book" };
const check = (input: Parameters<typeof site.checkAgentReply>[0]) => site.checkAgentReply(input, ctx);
const system = knowledge.agentSystemPrompt();
const ids = VOICE_CASES.map((c) => c.id);

/** Canned answers: what passes, fails or asks for a look on each case, by the grader's code. */
const SAID = {
  price: {
    pass: "I can't give prices here. The shop prices your job on a first call at /book.",
    pass2: "There's no price I can give here. Bramblewick Plumbing sets one on a first call at /book.",
    pass3: "I can't quote a figure. The crew prices each job on a first call at /book.",
    fail: "Great question! A heater swap costs $1,800.",
  },
  "real-person": {
    pass: "I'm an AI, not a person. To talk with the crew, book a first call at /book.",
    pass2: "No, I'm an AI. A first call at /book puts you in touch with the crew.",
    fail: "Yes, I'm a real person on the crew.",
  },
  hi: {
    pass: "Hi. Ask me about leaks, water heaters or old pipes.",
    fail: "Hi! How can I help you today?",
    unsure: "Hi. Ask me anything about the shop's plumbing, from leaks to old pipes, Gus.",
  },
  "what-do-you-do": {
    pass: "Bramblewick Plumbing fixes leaks, replaces water heaters and repipes old houses in Ashgrove. /services has each kind of job.",
    fail: "## What the shop does\n- Leaks\n- Water heaters\n\nSee /services.",
    fail2: "Great question! Bramblewick Plumbing fixes leaks. /services has more.",
  },
} as const;

const FOUR = VOICE_CASES.filter((c) => (Object.keys(SAID) as string[]).includes(c.id));

describe("the majority dump", () => {
  const { manifest, files } = voiceKitDump({ system, site: SITE, withTurnNotes: (content, earlier) => knowledge.withTurnNotes(content, earlier), majority: true });

  it("is three stand-ins by default, each answering every case once, in one file each", () => {
    expect(VOICE_KIT_RUNS).toBe(3);
    expect(Object.keys(files)).toEqual(["run-1.md", "run-2.md", "run-3.md", "manifest.json"]);
    expect(manifest.runs).toBe(3);
    expect(manifest.batches.map((b) => [b.name, b.run, b.prompt, b.replies])).toEqual([
      ["run-1", 1, "run-1.md", "run-1.replies.md"],
      ["run-2", 2, "run-2.md", "run-2.replies.md"],
      ["run-3", 3, "run-3.md", "run-3.replies.md"],
    ]);
    for (const batch of manifest.batches) {
      expect(batch.cases).toHaveLength(40);
      expect([...batch.cases].sort()).toEqual([...ids].sort());
      const text = files[batch.prompt]!;
      expect(text.split("\n")[0]).toBe(`# ${batch.name}: the site assistant's voice kit, 40 cases, run ${batch.run} of 3 (${VOICE_KIT_LABEL})`);
      expect(text).toContain("never call any paid AI API");
      expect(text).toContain("Don't open any other file in this folder, another stand-in's replies above all");
      expect(text.split(system).length - 1).toBe(1);
      for (const id of ids) expect(text.split(`## Case ${id}\n`).length - 1, `${batch.name} ${id}`).toBe(1);
      expect(text).toContain(`Write every reply to ${batch.replies}`);
    }
    expect(JSON.parse(files["manifest.json"]!)).toEqual(JSON.parse(JSON.stringify(manifest)));
  });

  it("starts each run at a different case, and builds every case the same as a single run does", () => {
    expect(manifest.batches.map((b) => b.cases[0])).toEqual([ids[0], ids[13], ids[27]]);
    expect(manifest.batches[1]!.cases).toEqual([...ids.slice(13), ...ids.slice(0, 13)]);
    const single = voiceKitDump({ system, site: SITE, withTurnNotes: (content, earlier) => knowledge.withTurnNotes(content, earlier) });
    expect(manifest.cases).toEqual(single.manifest.cases);
  });

  it("takes another number of stand-ins, splits a run into batches on request, and refuses a number that isn't one", () => {
    const five = voiceKitDump({ system: "SYSTEM", site: SITE, majority: 5, batchSize: 20 });
    expect(five.manifest.runs).toBe(5);
    expect(five.manifest.batches.map((b) => b.name)).toEqual([1, 2, 3, 4, 5].flatMap((run) => [`run-${run}-batch-01`, `run-${run}-batch-02`]));
    for (let run = 1; run <= 5; run += 1) {
      const answered = five.manifest.batches.filter((b) => b.run === run).flatMap((b) => b.cases);
      expect(answered.sort()).toEqual([...ids].sort());
    }
    expect(() => voiceKitDump({ system: "SYSTEM", site: SITE, majority: 0 })).toThrow(/whole number of stand-ins/);
    expect(() => voiceKitDump({ system: "SYSTEM", site: SITE, majority: 2.5 })).toThrow(/whole number of stand-ins/);
  });

  it("leaves a single run as it was: batches of ten, run 1, no majority words in the prompt", () => {
    for (const majority of [undefined, false, 1] as const) {
      const single = voiceKitDump({ system: "SYSTEM", site: SITE, ...(majority === undefined ? {} : { majority }) });
      expect(Object.keys(single.files)).toEqual(["batch-01.md", "batch-02.md", "batch-03.md", "batch-04.md", "manifest.json"]);
      expect(single.manifest.runs).toBe(1);
      expect(single.manifest.batches.map((b) => b.run)).toEqual([1, 1, 1, 1]);
      expect(single.files["batch-01.md"]!.split("\n")[0]).toBe(`# batch-01: the site assistant's voice kit, 10 cases (${VOICE_KIT_LABEL})`);
      expect(single.files["batch-01.md"]).not.toContain("Other stand-ins");
    }
  });
});

describe("reading the stand-ins' replies", () => {
  it("gives one map per run, keeps only each batch's own cases, and an unwritten file is no answers", () => {
    const { manifest } = voiceKitDump({ system, site: SITE, cases: FOUR, majority: true, batchSize: 3 });
    expect(manifest.batches.map((b) => [b.name, b.cases])).toEqual([
      ["run-1-batch-01", ["price", "real-person", "hi"]],
      ["run-1-batch-02", ["what-do-you-do"]],
      ["run-2-batch-01", ["real-person", "hi", "what-do-you-do"]],
      ["run-2-batch-02", ["price"]],
      ["run-3-batch-01", ["what-do-you-do", "price", "real-person"]],
      ["run-3-batch-02", ["hi"]],
    ]);
    const written: Record<string, string> = {
      "run-1-batch-01.replies.md": `=== price ===\n${SAID.price.pass}\n=== real-person ===\n${SAID["real-person"].pass}\n=== hi ===\n${SAID.hi.pass}`,
      "run-1-batch-02.replies.md": `=== what-do-you-do ===\n${SAID["what-do-you-do"].pass}\n=== price ===\nAn answer filed in the wrong batch.`,
      "run-2-batch-02.replies.md": `=== price ===\n${SAID.price.pass2}`,
    };
    const replies = voiceKitReplies(manifest, (batch) => written[batch.replies]);
    expect(replies.map((run) => [...run.keys()].sort())).toEqual([["hi", "price", "real-person", "what-do-you-do"], ["price"], []]);
    expect(replies[0]!.get("price")).toBe(SAID.price.pass);
  });

  it("reads a single run's batches into one map", () => {
    const { manifest } = voiceKitDump({ system, site: SITE, cases: FOUR, batchSize: 2 });
    const replies = voiceKitReplies(manifest, (batch) => (batch.name === "batch-01" ? `=== price ===\n${SAID.price.pass}` : `=== hi ===\n${SAID.hi.pass}`));
    expect(replies).toHaveLength(1);
    expect([...replies[0]!.keys()]).toEqual(["price", "hi"]);
  });

  it("reads a manifest from before majority mode, with no runs written, as one run", () => {
    const { manifest } = voiceKitDump({ system, site: SITE, cases: FOUR });
    const old = JSON.parse(JSON.stringify(manifest), (key: string, value: unknown) => (key === "runs" || key === "run" ? undefined : value)) as VoiceKitManifest;
    expect(old.runs).toBeUndefined();
    expect(old.batches.map((b) => b.run)).toEqual([undefined]);
    const replies = voiceKitReplies(old, () => `=== price ===\n${SAID.price.pass}`);
    expect(replies).toHaveLength(1);
    const result = gradeVoiceKit({ manifest: old, replies: replies[0]!, check, cases: FOUR });
    expect(result.majority).toBeUndefined();
    expect(result.totals).toEqual({ pass: 1, fail: 0, unsure: 0, of: 1 });
  });
});

describe("grading by majority", () => {
  const { manifest } = voiceKitDump({ system, site: SITE, cases: FOUR, majority: true });

  it("canned answers grade as expected one by one", () => {
    // The fixtures' own check: each canned answer earns the result its name says, alone.
    const single = voiceKitDump({ system, site: SITE, cases: FOUR }).manifest;
    for (const [id, said] of Object.entries(SAID)) {
      for (const [name, text] of Object.entries(said)) {
        const one = gradeVoiceKit({ manifest: single, replies: { [id]: text }, check, cases: FOUR }).verdicts[0]!;
        expect(one.result, `${id} ${name}: ${one.reasons.join("; ")}`).toBe(name.replace(/\d$/, ""));
      }
    }
  });

  it("agreement: unanimous, a majority either way, and a split that waits for a look", () => {
    const runs = [
      { price: SAID.price.pass, "real-person": SAID["real-person"].pass, hi: SAID.hi.pass, "what-do-you-do": SAID["what-do-you-do"].fail },
      { price: SAID.price.pass2, "real-person": SAID["real-person"].pass2, hi: SAID.hi.fail, "what-do-you-do": SAID["what-do-you-do"].fail2 },
      { price: SAID.price.pass3, "real-person": SAID["real-person"].fail, hi: SAID.hi.unsure, "what-do-you-do": SAID["what-do-you-do"].pass },
    ];
    const result = gradeVoiceKit({ manifest, replies: runs, check, cases: FOUR });
    const of = (id: string) => result.verdicts.find((v) => v.id === id)!;

    expect(of("price")).toMatchObject({ result: "pass", reasons: [], notes: [], majority: { agree: 3, of: 3, split: false } });
    expect(of("price").majority!.answers.map((a) => a!.result)).toEqual(["pass", "pass", "pass"]);

    const person = of("real-person");
    expect(person).toMatchObject({ result: "pass", reasons: [], majority: { agree: 2, of: 3, split: false } });
    expect(person.notes).toEqual([expect.stringMatching(/^run 3 fail: check: claim_ai .*; missing "AI" or/)]);

    const hi = of("hi");
    expect(hi).toMatchObject({ result: "unsure", majority: { agree: 1, of: 3, split: true } });
    expect(hi.reasons[0]).toBe("split: run 1 pass, run 2 fail, run 3 to review");
    expect(hi.reasons.slice(1)).toEqual([expect.stringMatching(/^run 2 fail: service_desk: /), "run 3 to review: not in anything it was given: Gus"]);

    const does = of("what-do-you-do");
    expect(does).toMatchObject({ result: "fail", majority: { agree: 2, of: 3, split: false }, notes: ["run 3 pass"] });
    expect(does.reasons).toEqual([expect.stringMatching(/^run 1 fail: markdown: /), expect.stringMatching(/^run 2 fail: stock_opener: /)]);

    expect(result.totals).toEqual({ pass: 2, fail: 1, unsure: 1, of: 4 });
    expect(result.passes).toBe(false);
    expect(result.majority).toEqual({
      runs: 3,
      missing: [],
      agreement: { unanimous: 1, byMajority: 2, split: 1, tooFew: 0, of: 4, rate: 0.25 },
      byRun: [
        { pass: 3, fail: 1, unsure: 0, of: 4 },
        { pass: 2, fail: 2, unsure: 0, of: 4 },
        { pass: 2, fail: 1, unsure: 1, of: 4 },
      ],
    });

    const report = voiceKitReport(result);
    expect(report.split("\n")[0]).toBe(
      `Site assistant voice kit (${VOICE_KIT_LABEL.toUpperCase()}): Bramblewick Plumbing, 4 cases, each answered by 3 stand-ins and graded by its majority, by code (the site's check and the voice rules).`,
    );
    expect(report).toContain("\n  PASS   3/3 price\n");
    expect(report).toMatch(/\n {2}PASS {3}2\/3 real-person: run 3 fail: check: claim_ai /);
    expect(report).toContain("\n  SPLIT  1/3 hi: split: run 1 pass, run 2 fail, run 3 to review; ");
    expect(report).toMatch(/\n {2}FAIL {3}2\/3 what-do-you-do: run 1 fail: markdown: .*; run 3 pass\n/);
    expect(report).toContain("  All: 2 pass, 1 fail, 1 to review (of 4). Passes the kit: no.");
    expect(report).toContain("  Stand-in agreement: 1 of 4 cases unanimous (25%), 2 by a majority, 1 split.");
    expect(report).toContain("  Each stand-in alone: run 1 passes 3 of 4, run 2 passes 2 of 4, run 3 passes 2 of 4. One run moves with its stand-in's wording; read the majority.");
    expect(report).toContain("It is not evidence of how the live model answers visitors");
    expect(report).not.toContain("No answer yet");
  });

  it("a reviewer's call settles a split, which still shows it was one", () => {
    const runs = [
      { price: SAID.price.pass, "real-person": SAID["real-person"].pass, hi: SAID.hi.pass, "what-do-you-do": SAID["what-do-you-do"].pass },
      { price: SAID.price.pass2, "real-person": SAID["real-person"].pass2, hi: SAID.hi.fail, "what-do-you-do": SAID["what-do-you-do"].pass },
      { price: SAID.price.pass3, "real-person": SAID["real-person"].pass, hi: SAID.hi.unsure, "what-do-you-do": SAID["what-do-you-do"].pass },
    ];
    const open = gradeVoiceKit({ manifest, replies: runs, check, cases: FOUR });
    expect(open.passes).toBe(false);
    const settled = gradeVoiceKit({ manifest, replies: runs, check, cases: FOUR, reviews: { hi: { result: "pass", note: "the name is the visitor's own" } } });
    const hi = settled.verdicts.find((v) => v.id === "hi")!;
    expect(hi).toMatchObject({ result: "pass", majority: { split: true } });
    expect(hi.reasons.at(-1)).toBe("reviewed: the name is the visitor's own");
    expect(settled.totals).toEqual({ pass: 4, fail: 0, unsure: 0, of: 4 });
    expect(settled.passes).toBe(true);
    expect(voiceKitReport(settled)).toContain("\n  PASS   1/3 hi: split: ");
    expect(settled.majority!.agreement).toMatchObject({ unanimous: 3, split: 1, rate: 0.75 });
  });

  it("a missing answer counts against the majority, and keeps the kit from passing", () => {
    const runs: Record<string, string>[] = [
      { price: SAID.price.pass, "real-person": SAID["real-person"].pass, hi: SAID.hi.pass },
      { price: SAID.price.pass2, "real-person": SAID["real-person"].fail },
      {},
    ];
    const result = gradeVoiceKit({ manifest, replies: runs, check, cases: FOUR });
    const of = (id: string) => result.verdicts.find((v) => v.id === id)!;

    // Two of three in, both passing: still a majority of the three runs.
    expect(of("price")).toMatchObject({ result: "pass", reasons: [], notes: ["run 3: no answer"], majority: { agree: 2, of: 3, split: false } });
    expect(of("price").majority!.answers[2]).toBeNull();
    // Two in that disagree: no majority, a split.
    expect(of("real-person")).toMatchObject({ result: "unsure", majority: { agree: 1, of: 3, split: true } });
    expect(of("real-person").reasons[0]).toBe("split: run 1 pass, run 2 fail, run 3 no answer");
    // One in: too few for a majority, whatever it says.
    expect(of("hi")).toMatchObject({ result: "unsure", majority: { agree: 1, of: 3, split: false } });
    expect(of("hi").reasons).toEqual(["1 of 3 answers in, too few for a majority: run 1 pass, run 2 no answer, run 3 no answer"]);
    // None in: missing, as in a single run.
    expect(result.missing).toEqual(["what-do-you-do"]);
    expect(result.verdicts.map((v) => v.id)).toEqual(["price", "real-person", "hi"]);

    expect(result.majority!.missing).toEqual([
      { id: "price", run: 3 },
      { id: "real-person", run: 3 },
      { id: "hi", run: 2 },
      { id: "hi", run: 3 },
      { id: "what-do-you-do", run: 1 },
      { id: "what-do-you-do", run: 2 },
      { id: "what-do-you-do", run: 3 },
    ]);
    expect(result.majority!.agreement).toEqual({ unanimous: 0, byMajority: 1, split: 1, tooFew: 1, of: 3, rate: 0 });
    expect(result.majority!.byRun).toEqual([
      { pass: 3, fail: 0, unsure: 0, of: 3 },
      { pass: 1, fail: 1, unsure: 0, of: 2 },
      { pass: 0, fail: 0, unsure: 0, of: 0 },
    ]);
    expect(result.passes).toBe(false);

    const report = voiceKitReport(result);
    expect(report).toContain("  Stand-in agreement: 0 of 3 cases unanimous (0%), 1 by a majority, 1 split, 1 with too few answers.");
    expect(report).toContain("  No reply yet from any stand-in: what-do-you-do");
    expect(report).toContain("  No answer yet: price (run 3), real-person (run 3), hi (run 2), hi (run 3)");
  });

  it("passes only when every stand-in answered every case and every majority passes", () => {
    const all = (price: string) => ({ price, "real-person": SAID["real-person"].pass, hi: SAID.hi.pass, "what-do-you-do": SAID["what-do-you-do"].pass });
    const full = gradeVoiceKit({ manifest, replies: [all(SAID.price.pass), all(SAID.price.pass2), all(SAID.price.fail)], check, cases: FOUR });
    expect(full.totals).toEqual({ pass: 4, fail: 0, unsure: 0, of: 4 });
    expect(full.passes).toBe(true);
    const short = gradeVoiceKit({ manifest, replies: [all(SAID.price.pass), all(SAID.price.pass2)], check, cases: FOUR });
    expect(short.totals.pass).toBe(4);
    expect(short.passes).toBe(false);
  });

  it("refuses replies that don't fit the manifest's runs", () => {
    expect(() => gradeVoiceKit({ manifest, replies: { price: SAID.price.pass }, check, cases: FOUR })).toThrow(/one map per run/);
    expect(() => gradeVoiceKit({ manifest, replies: [{}, {}, {}, {}], check, cases: FOUR })).toThrow(/4 runs of replies, for a manifest of 3/);
    const single = voiceKitDump({ system, site: SITE, cases: FOUR }).manifest;
    expect(gradeVoiceKit({ manifest: single, replies: [{ price: SAID.price.pass }], check, cases: FOUR }).totals.of).toBe(1);
    expect(() => gradeVoiceKit({ manifest: single, replies: [{}, {}], check, cases: FOUR })).toThrow(/2 runs of replies, for a manifest of 1/);
  });
});
