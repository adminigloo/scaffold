import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { tallyReview } from "../lib/tally.mjs";

/**
 * The workflows run the way the workflow runtime runs them: `meta` a pure
 * literal, the rest an async function body with the runtime's hooks in scope.
 * Here the hooks are fakes, so no subagent starts and nothing is spent: these
 * pin the prompts' files, the rounds' control flow and the panel's count.
 */
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "workflows");
const files = readdirSync(dir).filter((f) => f.endsWith(".workflow.js")).sort();
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

/**
 * THE SYNTAX CHECK THAT COUNTS. `node --check` passes a file holding both
 * `export` and a top-level `return`, even one with a real syntax error in it,
 * so it proves nothing about a workflow; compiling the body as the runtime
 * runs it (an async function body) does.
 */
function compile(text, file = "workflow") {
  const m = /^export const meta = (\{[\s\S]*?\n\})\n/m.exec(text);
  if (!m) throw new Error(`${file}: no meta literal`);
  const meta = new Function(`"use strict"; return (${m[1]});`)();
  const body = text.slice(m.index + m[0].length);
  const run = new AsyncFunction("args", "agent", "parallel", "pipeline", "phase", "log", "budget", "workflow", body);
  return { text, metaText: m[1], meta, body, run };
}
const load = (file) => compile(readFileSync(path.join(dir, file), "utf8"), file);

it("the compile catches what node --check lets through", () => {
  const broken = 'export const meta = {\n  name: "x",\n}\n\nconst a = await Promise.resolve(1)\nreturn (a\n';
  expect(() => compile(broken)).toThrow(SyntaxError);
  expect(compile(broken.replace("return (a", "return a")).meta).toEqual({ name: "x" });
});

/** The runtime's hooks, faked: `answer(prompt, opts)` stands in for every subagent. */
function runtime(answer) {
  const calls = [];
  const logs = [];
  const phases = [];
  const workflows = [];
  const agent = async (prompt, opts = {}) => {
    calls.push({ prompt, opts });
    return answer(prompt, opts, calls.length);
  };
  const parallel = (thunks) => Promise.all(thunks.map((t) => t().catch(() => null)));
  const pipeline = (items, ...stages) =>
    Promise.all(
      items.map(async (item, i) => {
        let value = item;
        for (const stage of stages) {
          try {
            value = await stage(value, item, i);
          } catch {
            return null;
          }
        }
        return value;
      }),
    );
  return {
    calls,
    logs,
    phases,
    workflows,
    hooks: [agent, parallel, pipeline, (t) => phases.push(t), (m) => logs.push(m), { total: null, spent: () => 0, remaining: () => Infinity }, async (ref, a) => (workflows.push({ ref, args: a }), { wrote: a.round })],
  };
}

describe.each(files)("%s", (file) => {
  it("has a pure-literal meta with a name, a description and the phases its body uses", () => {
    const { meta, metaText, body } = load(file);
    expect(metaText).not.toMatch(/\$\{|`/);
    expect(JSON.parse(JSON.stringify(meta))).toEqual(meta);
    expect(meta.name).toMatch(/^site-assistant-/);
    expect(meta.description.length).toBeGreaterThan(20);
    const titles = new Set(meta.phases.map((p) => p.title));
    const used = [...body.matchAll(/phase\('([^']+)'\)|phase: '([^']+)'/g)].map((m) => m[1] ?? m[2]);
    expect(used.length).toBeGreaterThan(0);
    for (const t of used) expect(titles.has(t), `${file} uses phase "${t}"`).toBe(true);
  });

  it("uses nothing the runtime forbids, and names no paid API", () => {
    const { text } = load(file);
    expect(text).not.toMatch(/Date\.now\(|Math\.random\(|new Date\(\)/);
    expect(text).not.toMatch(/\bfetch\(|require\(|\bimport\(|process\.env|apiKey/);
  });

  it("refuses to start without its arguments", async () => {
    const { run } = load(file);
    const rt = runtime(() => null);
    await expect(run(undefined, ...rt.hooks)).rejects.toThrow(/^args: /);
    expect(rt.calls).toEqual([]);
  });
});

describe("the question writers", () => {
  const { run } = load("questions.workflow.js");

  it("one writer per slice, each reading its slice and the site sheet and writing its round's file", async () => {
    const rt = runtime(() => "12");
    const out = await run({ dir: "C:\\waves\\w1", round: 2, parts: 3 }, ...rt.hooks);
    expect(out).toEqual({ round: 2, written: ["12", "12", "12"] });
    expect(rt.calls).toHaveLength(3);
    const first = rt.calls[0].prompt;
    expect(first).toContain("First read C:/waves/w1/site.md");
    expect(first).toContain("Then read C:/waves/w1/transcript-part-1.json");
    expect(first).toContain("Save it with the Write tool to C:/waves/w1/q-2-part-1.json");
    expect(first).toContain("React to the assistant's LAST answer");
    expect(first).not.toContain("two or more turns earlier");
    expect(first).toContain("Never call any paid AI API");
    expect(rt.calls[2].prompt).toContain("transcript-part-3.json");
  });

  it("writes openers in round 1 and a callback from round 3 on", async () => {
    const r1 = runtime(() => "1");
    await run({ dir: "w", round: 1, site: "s/site.md" }, ...r1.hooks);
    expect(r1.calls).toHaveLength(4);
    expect(r1.calls[0].prompt).toContain("This is round 1: write an OPENING message");
    expect(r1.calls[0].prompt).toContain("First read s/site.md");
    const r3 = runtime(() => "1");
    await run({ dir: "w", round: 3 }, ...r3.hooks);
    expect(r3.calls[0].prompt).toContain("two or more turns earlier");
  });
});

describe("the wave", () => {
  const { run } = load("wave.workflow.js");

  it("waits for each round with one blocking command, then runs the question writers on it", async () => {
    const rt = runtime(() => "ready");
    const out = await run({ dir: "C:\\w", qa: "C:\\kit\\scripts\\site-assistant-qa", from: 1, to: 3 }, ...rt.hooks);
    expect(rt.calls.map((c) => c.opts.label)).toEqual(["wait for round 0", "wait for round 1", "wait for round 2"]);
    expect(rt.calls[0].prompt).toContain('node "C:/kit/scripts/site-assistant-qa/wait-for.mjs" "C:/w" 0 --minutes 9');
    expect(rt.calls[0].opts).toMatchObject({ model: "haiku", effort: "low" });
    expect(rt.workflows).toEqual([1, 2, 3].map((round) => ({ ref: { scriptPath: "C:/kit/scripts/site-assistant-qa/workflows/questions.workflow.js" }, args: { dir: "C:/w", round, parts: 4, site: "C:/w/site.md" } })));
    expect(out).toEqual([1, 2, 3].map((round) => ({ round, wrote: { wrote: round } })));
  });

  it("stops when the driver has finished, and after three waits that time out", async () => {
    const finished = runtime((_, __, n) => (n === 1 ? "ready" : "finished"));
    expect(await run({ dir: "w", qa: "q" }, ...finished.hooks)).toEqual([{ round: 1, wrote: { wrote: 1 } }, { round: 2, stopped: "finished" }]);
    const stalled = runtime(() => "waiting");
    expect(await run({ dir: "w", qa: "q" }, ...stalled.hooks)).toEqual([{ round: 1, stopped: "waiting" }]);
    expect(stalled.calls).toHaveLength(3);
    expect(stalled.workflows).toEqual([]);
  });
});

describe("the review panel", () => {
  const { run } = load("review.workflow.js");

  it("reviews each slice, verifies each reviewer's faults, and counts the way tally.mjs does", async () => {
    const answer = (prompt, opts) => {
      if (opts.phase === "Review") {
        const k = /review-8-part-(\d+)\.json/.exec(prompt)[1];
        return { summary: "s", scores: { memory: 6, truth: 6, voice: 6, selling: 6 }, chats: [{ conv: `a${k}`, verdict: "showable", faults: [] }, { conv: `b${k}`, verdict: "bad", faults: [{ turn: 1, kind: "truth", quote: "q", problem: "p" }] }], patterns: [], best: [] };
      }
      const conv = /"conv": "(b\d)"/.exec(prompt)[1];
      return { checks: [{ conv, turn: 1, kind: "truth", confirmed: conv !== "b1", why: "w" }], verdicts: [{ conv, verdict: conv === "b1" ? "minor" : "bad" }] };
    };
    const rt = runtime(answer);
    const out = await run({ dir: "C:\\w" }, ...rt.hooks);
    expect(rt.calls.filter((c) => c.opts.phase === "Review")).toHaveLength(8);
    expect(rt.calls.filter((c) => c.opts.phase === "Verify")).toHaveLength(8);
    expect(rt.calls[0].prompt).toContain("First read C:/w/site.md in full");
    expect(out.panel).toBe("whole-chat-8-verified-v1");
    expect(out.model).toBe("inherited");
    expect(out.tally).toMatchObject({ chats: 16, fine: 9, inventions: 7, verified: { showable: 8, minor: 1, bad: 7 } });
    const t = tallyReview(out);
    expect([t.chats, t.fine, t.inventions]).toEqual([out.tally.chats, out.tally.fine, out.tally.inventions]);
  });

  it("pins the reviewers' model when asked, and records it", async () => {
    const rt = runtime((_, opts) => (opts.phase === "Review" ? { summary: "", scores: { memory: 1, truth: 1, voice: 1, selling: 1 }, chats: [], patterns: [], best: [] } : { checks: [], verdicts: [] }));
    const out = await run({ dir: "w", parts: 2, model: "sonnet" }, ...rt.hooks);
    expect(rt.calls.every((c) => c.opts.model === "sonnet")).toBe(true);
    expect(out).toMatchObject({ panel: "whole-chat-2-verified-v1", model: "sonnet" });
  });
});

describe("the change judges", () => {
  const { run } = load("judge.workflow.js");

  it("one judge per part, blind: the prompt names the pairs and the facts, never the key", async () => {
    const rt = runtime((prompt) => ({ rows: [{ id: /ab-part-(\d+)/.exec(prompt)[1], prefer: "same", why: "", lost: "", severity: "low" }], patterns: [] }));
    const out = await run({ dir: "C:\\w\\judge", parts: 2 }, ...rt.hooks);
    expect(rt.calls).toHaveLength(2);
    expect(rt.calls[0].prompt).toContain("Then read C:/w/judge/ab-part-1.json");
    expect(rt.calls[0].prompt).toContain("First read C:/w/judge/site.md");
    for (const c of rt.calls) expect(c.prompt).not.toMatch(/ab-key|\b[AB] is the (?:new|old)/i);
    expect(out).toEqual({ judge: "blind-ab-v1", parts: [1, 2].map((k) => ({ part: k, rows: [{ id: String(k), prefer: "same", why: "", lost: "", severity: "low" }], patterns: [] })) });
  });
});
