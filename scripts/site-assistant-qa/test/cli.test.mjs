import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

/**
 * The scripts as a person runs them. relay.mjs is only ever run here in ways
 * that refuse or print before a browser could open: no test has the owner's
 * yes, so none reaches a site.
 */
const qa = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const node = (script, args, cwd = qa) => spawnSync(process.execPath, [path.join(qa, script), ...args], { cwd, encoding: "utf8" });
const work = mkdtempSync(path.join(tmpdir(), "site-assistant-qa-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe("relay.mjs", () => {
  it("with no flags: prints the cost first, refuses, and opens nothing", () => {
    const r = node("relay.mjs", []);
    expect(r.status).toBe(2);
    const lines = r.stdout.split("\n");
    expect(lines[0]).toMatch(/^Site assistant relay: /);
    expect(r.stdout).toMatch(/Expected cost: about 72¢/);
    expect(r.stdout).toMatch(/REFUSED, nothing opened:\n {2}- no --owner-approved/);
    expect(r.stdout).toContain("- no --max-cents");
  });

  it("a dry run prints the run and why a real one would be refused, and exits clean", () => {
    const r = node("relay.mjs", ["--dry-run", "--chats", "10", "--rounds", "3"]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("10 chats x 3 rounds, at most 30 answers: 30 answers.");
    expect(r.stdout).toContain("Dry run: nothing opened. A real run would be refused:");
  });

  it("wrong flags are refused before anything else", () => {
    const r = node("relay.mjs", ["--chats", "150", "--owner-approved", "--max-cents", "500"]);
    expect(r.status).toBe(2);
    expect(r.stdout).toContain("REFUSED, the flags are wrong:");
    expect(r.stdout).toContain("--chats is at most 100 a run");
  });

  it("never prints an out-of-range flag as the run: the clamped value in the estimate, the given one in the refusal", () => {
    const r = node("relay.mjs", ["--chats", "99999", "--dry-run"]);
    expect(r.status).toBe(2);
    const estimate = r.stdout.slice(0, r.stdout.indexOf("REFUSED"));
    expect(estimate).not.toContain("99999");
    expect(estimate).toContain("100 chats x 6 rounds, at most 600 answers: 600 answers.");
    expect(r.stdout).toContain("REFUSED, the flags are wrong:\n  - --chats is at most 100 a run (two halves of 100: --half 1, then --half 2, never at once), not 99999");
  });

  it("even approved, refuses without a plan", () => {
    const wave = path.join(work, "no-plan");
    const r = node("relay.mjs", ["--wave", wave, "--base", "https://staging.example.com", "--owner-approved", "--max-cents", "100"]);
    expect(r.status).toBe(2);
    expect(r.stdout).toMatch(/REFUSED: no .*plan\.json/);
    expect(existsSync(path.join(wave, "settings.json"))).toBe(false);
  });

  it("--help lists every flag", () => {
    const r = node("relay.mjs", ["--help"]);
    expect(r.status).toBe(0);
    for (const flag of ["--owner-approved", "--max-cents", "--half", "--selectors", "--dry-run"]) expect(r.stdout).toContain(flag);
  });
});

describe("the free scripts", () => {
  it("plan.mjs cycles the personas into a plan, with variants and locales", () => {
    const wave = path.join(work, "w1");
    const r = node("plan.mjs", ["--wave", wave, "--personas", path.join(qa, "examples", "personas.example.json"), "--chats", "12"]);
    expect(r.status).toBe(0);
    const plan = JSON.parse(readFileSync(path.join(wave, "plan.json"), "utf8"));
    expect(plan).toHaveLength(12);
    expect(plan[0]).toMatchObject({ conv: "c001", persona_id: "price", variant: 0 });
    expect(plan[7]).toMatchObject({ conv: "c008", persona_id: "spanish", locale: "es-US" });
    expect(plan[10]).toMatchObject({ conv: "c011", persona_id: "price", variant: 1 });
    expect(node("plan.mjs", ["--wave", wave, "--personas", path.join(qa, "examples", "personas.example.json"), "--chats", "201"]).status).toBe(1);
  });

  it("split.mjs slices both halves' answered chats for the panel", () => {
    const halves = ["half-1", "half-2"].map((h, i) => {
      const dir = path.join(work, "w2", h);
      mkdirSync(dir, { recursive: true });
      const chats = [0, 1, 2].map((j) => ({ conv: `c${i}${j}`, persona_id: "p", persona: "P", brief: "b", variant: 0, ended: null, turns: [{ round: 1, q: "q", a: j === 2 ? null : "a", links: [], raw: "secret raw" }] }));
      writeFileSync(path.join(dir, "transcript.json"), JSON.stringify(chats));
      return dir;
    });
    const out = path.join(work, "w2", "review");
    const r = node("split.mjs", [...halves, "--parts", "2", "--out", out]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("4 chats with an answer -> 2 slices");
    const part = JSON.parse(readFileSync(path.join(out, "review-2-part-1.json"), "utf8"));
    expect(part.map((c) => c.conv)).toEqual(["c00", "c01"]);
    expect(JSON.stringify(part)).not.toContain("secret raw");
  });

  it("codes.mjs counts the codes and dumps the changed answers; blind.mjs pairs them; tally.mjs unblinds the judges", () => {
    const dir = path.join(work, "w3");
    mkdirSync(dir, { recursive: true });
    const rows = [
      { conv: "c001", round: 1, q: "price?", a: "No prices here.", raw: "It's $90.", codes: ["price"] },
      { conv: "c001", round: 2, q: "ok", a: "Sure.", raw: "Sure — ok.", codes: ["plainer"] },
      { conv: "c002", round: 1, q: "book me", a: "I can't book.", raw: "Booked you!", codes: ["claim_book"] },
    ];
    writeFileSync(path.join(dir, "turns.jsonl"), rows.map((x) => JSON.stringify(x)).join("\n") + "\n");
    const codes = node("codes.mjs", [dir, "--dump", path.join(dir, "judge")]);
    expect(codes.status).toBe(0);
    expect(codes.stdout).toContain("3 answers, 3 with codes");
    expect(codes.stdout).toContain("changed beyond rewording: 2 answers");
    const blind = node("blind.mjs", [path.join(dir, "judge", "changed.json"), "--out", path.join(dir, "judge"), "--parts", "1"]);
    expect(blind.status).toBe(0);
    const pairs = JSON.parse(readFileSync(path.join(dir, "judge", "ab-part-1.json"), "utf8"));
    const key = JSON.parse(readFileSync(path.join(dir, "judge", "ab-key.json"), "utf8"));
    expect(pairs.map((p) => p.id)).toEqual(["c001-r1", "c002-r1"]);
    // The judges preferred the shown (after) answer both times.
    const prefer = (id) => (key[id].A === "after" ? "A" : "B");
    writeFileSync(path.join(dir, "judge.json"), JSON.stringify({ result: { judge: "blind-ab-v1", parts: [{ part: 1, rows: pairs.map((p) => ({ id: p.id, prefer: prefer(p.id), why: "", lost: "", severity: "low" })) }] } }));
    const t = node("tally.mjs", ["judge", path.join(dir, "judge.json"), "--key", path.join(dir, "judge", "ab-key.json")]);
    expect(t.status).toBe(0);
    expect(t.stdout).toContain("2 pairs judged blind: the new answer better 2, the old answer better 0, the same 0");
  });

  it("tally.mjs compares two waves and calls a small difference noise", () => {
    const wave = (fine, bad) => ({
      result: { panel: "whole-chat-8-verified-v1", model: "inherited", parts: [{ scores: { memory: 5, truth: 5, voice: 5, selling: 5 }, chats: [...Array(fine).fill("showable"), ...Array(bad).fill("bad")].map((verdict, i) => ({ conv: `c${i}`, verdict, faults: [] })), verify: { checks: [], verdicts: [] } }] },
    });
    writeFileSync(path.join(work, "a.json"), JSON.stringify(wave(58, 42)));
    writeFileSync(path.join(work, "b.json"), JSON.stringify(wave(55, 45)));
    const r = node("tally.mjs", ["review", path.join(work, "a.json"), "--against", path.join(work, "b.json")]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("fine (showable or minor): 58/100 = 58%");
    expect(r.stdout).toContain("fine 55% -> 58% (+3 points)");
    expect(r.stdout).toContain("inside the noise (±5 points at these sizes)");
  });

  it("wait-for.mjs says ready when the round is in, finished when the driver is done", () => {
    const dir = path.join(work, "w4");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "round-2.done"), "x");
    expect(node("wait-for.mjs", [dir, "2"]).stdout.trim()).toBe("ready");
    writeFileSync(path.join(dir, "finished"), "{}");
    expect(node("wait-for.mjs", [dir, "3"]).stdout.trim()).toBe("finished");
    expect(node("wait-for.mjs", [dir]).status).toBe(1);
  });
});
