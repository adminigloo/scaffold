#!/usr/bin/env node
// THE RELAY: keeps a wave of chats open on a deployed site's public assistant,
// through the site's own chat on its own page (Playwright, one browser context
// per visitor), and asks one question per chat per round. The questions come
// from files Claude Code subagents write after reading what the assistant
// actually said (workflows/questions.workflow.js), so each follow-up reacts to
// the real answer.
//
// COSTS MONEY. Nothing here calls an AI API itself, but every question is
// answered by the site's own model through the site's own route, on the site's
// key. It prints the expected cost first and refuses to open a browser without
// --owner-approved and a --max-cents cap the estimate fits under. Never run it
// to grade anything: the grading is Claude Code's (workflows/), never a key's.
//
//   <wave>/plan.json             [{conv, persona_id, persona, brief, variant, locale?}] (plan.mjs)
//   <run>/settings.json          the run as approved: flags, estimate, start time
//   <run>/q-<r>-part-<k>.json    {conv: "next question" | null}, written by the question writers
//   <run>/transcript.json        every chat so far, rewritten after each round
//   <run>/transcript-part-<k>.json  one slice per question writer
//   <run>/turns.jsonl            one row per question: the answer, links, card, and the
//                                 diagnostics a preview deployment sends (codes, raw, truncated)
//   <run>/round-<r>.done         written when round r is in
//   <run>/finished               written when the driver exits
// <run> is <wave>, or <wave>/half-<k> with --half k.
//
// Usage: node relay.mjs --help
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CEILINGS, USAGE, estimateLines, relaySettings } from "./lib/guard.mjs";
import { readableChat, slices } from "./lib/transcript.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const run = relaySettings(process.argv.slice(2));
const S = run.settings;

if (S.help) {
  console.log(USAGE);
  process.exit(0);
}
for (const line of estimateLines(run)) console.log(line);
if (run.errors.length) {
  console.log("\nREFUSED, the flags are wrong:");
  for (const e of run.errors) console.log(`  - ${e}`);
  process.exit(2);
}
if (S.dryRun) {
  console.log(`\nDry run: nothing opened.${run.refusals.length ? " A real run would be refused:" : " A real run would start."}`);
  for (const r of run.refusals) console.log(`  - ${r}`);
  process.exit(0);
}
if (run.refusals.length) {
  console.log("\nREFUSED, nothing opened:");
  for (const r of run.refusals) console.log(`  - ${r}`);
  console.log("\nnode relay.mjs --help for every flag. --dry-run prints the run without opening anything.");
  process.exit(2);
}

// ---------------------------------------------------------------------------
// The plan, the run folder, one driver at a time on this machine
// ---------------------------------------------------------------------------

const WAVE = path.resolve(S.wave);
const planFile = path.join(WAVE, "plan.json");
if (!existsSync(planFile)) {
  console.log(`\nREFUSED: no ${planFile} (node plan.mjs --wave ${S.wave} --personas <file> writes it).`);
  process.exit(2);
}
const plan = JSON.parse(readFileSync(planFile, "utf8"));
if (!Array.isArray(plan) || plan.length > CEILINGS.chatsPerPlan) {
  console.log(`\nREFUSED: plan.json must be a list of at most ${CEILINGS.chatsPerPlan} chats.`);
  process.exit(2);
}
const from = S.half ? (S.half - 1) * CEILINGS.chatsPerRun : 0;
const picked = plan.slice(from, from + Math.min(S.chats, CEILINGS.chatsPerRun));
if (!picked.length) {
  console.log(`\nREFUSED: the plan has no chats${S.half ? ` in half ${S.half}` : ""}.`);
  process.exit(2);
}
const RUN = S.half ? path.join(WAVE, `half-${S.half}`) : WAVE;
mkdirSync(path.join(RUN, "shots"), { recursive: true });

// 200 headless browsers at once got the driver killed for low memory: one driver on this machine at a time.
const LOCK = path.join(tmpdir(), "site-assistant-relay.lock");
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
if (existsSync(LOCK)) {
  const held = JSON.parse(readFileSync(LOCK, "utf8"));
  if (alive(held.pid)) {
    console.log(`\nREFUSED: another relay is running (pid ${held.pid}, ${held.run}). One at a time: two halves run one after the other.`);
    process.exit(2);
  }
}
writeFileSync(LOCK, JSON.stringify({ pid: process.pid, run: RUN }));
const unlock = () => rmSync(LOCK, { force: true });

const LOG = path.join(RUN, "run.log");
const TRANSCRIPT = path.join(RUN, "transcript.json");
const ROWS = path.join(RUN, "turns.jsonl");
const BASE = S.base.replace(/\/+$/, "");
const startedAt = new Date().toISOString();
writeFileSync(path.join(RUN, "settings.json"), JSON.stringify({ ...S, chats: picked.length, cost: run.cost, startedAt, from: from + 1, to: from + picked.length }, null, 1));

function log(line) {
  const text = `${new Date().toISOString()} ${line}`;
  console.log(text);
  appendFileSync(LOG, text + "\n");
}

// ---------------------------------------------------------------------------
// The chat on the page: the AdminIgloo panel's markup unless --selectors says otherwise
// ---------------------------------------------------------------------------

const SELECTORS = {
  box: ".aia-public form.aia-compose textarea",
  send: ".aia-public form.aia-compose button[type=submit]",
  answer: ".aia-public [data-aia-message=assistant]",
  answerText: ":scope > p",
  links: "nav.aia-links a",
  card: "[data-aia-card]",
  busy: ".aia-public .aia-activity",
  notice: ".aia-public .aia-error [role=alert], .aia-public [data-aia-ended]",
  ended: ".aia-public [data-aia-ended]",
  launcher: "button.aia-launcher, button.aia-pub-pill-open",
  ...(S.selectors ? JSON.parse(readFileSync(path.resolve(S.selectors), "utf8")) : {}),
};

function loadPlaywright() {
  const places = [S.playwright, path.resolve(here, "../../e2e"), process.cwd()].filter(Boolean);
  for (const place of places) {
    for (const name of ["playwright", "@playwright/test"]) {
      try {
        return createRequire(path.join(path.resolve(place), "package.json"))(name);
      } catch {
        // the next place
      }
    }
  }
  throw new Error("Playwright isn't installed here. Once: cd e2e && pnpm install && pnpm browsers (or --playwright <a folder whose node_modules has it>).");
}

// ---------------------------------------------------------------------------
// Pace and budget: at most --rpm question starts a rolling minute, --concurrency in flight,
// and never an answer past --max-answers or past the cap at the estimate
// ---------------------------------------------------------------------------

const starts = [];
async function takeSlot() {
  for (;;) {
    const now = Date.now();
    while (starts.length && now - starts[0] > 60_000) starts.shift();
    if (starts.length < S.rpm && (starts.length === 0 || now - starts[starts.length - 1] >= Math.floor(60_000 / S.rpm))) {
      starts.push(now);
      return;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}
let nextOpen = 0;
async function openSlot() {
  const gap = Math.floor(60_000 / S.openPerMinute);
  const at = Math.max(Date.now(), nextOpen);
  nextOpen = at + gap;
  await new Promise((r) => setTimeout(r, at - Date.now()));
}
async function pool(items, fn) {
  let next = 0;
  const workers = Array.from({ length: Math.min(S.concurrency, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  });
  await Promise.all(workers);
}

const stats = { asked: 0, answers: 0, ceilings: 0, errors: 0, diagnostics: 0, consecutiveCeiling: 0, stop: null };

/** Checked and counted in one synchronous step, so no two questions can both take the last slot. */
function mayAsk() {
  if (stats.stop) return false;
  if (stats.asked >= S.maxAnswers) {
    stats.stop = `the answer cap (${S.maxAnswers}) is reached`;
    return false;
  }
  if ((stats.asked + 1) * S.centsPerAnswer > S.maxCents) {
    stats.stop = `the next answer would pass the ${S.maxCents}¢ cap at ${S.centsPerAnswer}¢ an answer`;
    return false;
  }
  stats.asked += 1;
  return true;
}

const CEILING_CODES = new Set(["off", "rate_limited", "allowance_used_up", "allowance_unavailable"]);
const chats = picked.map((p) => ({ ...p, page: null, context: null, ended: null, turns: [] }));

function saveTranscript() {
  const out = chats.map((c) => ({ conv: c.conv, persona_id: c.persona_id, persona: c.persona, brief: c.brief, variant: c.variant, ended: c.ended, turns: c.turns }));
  writeFileSync(TRANSCRIPT, JSON.stringify(out, null, 1));
  // One slice per question writer, so none has to read every chat.
  slices(out.map(readableChat), S.parts).forEach((slice, k) => writeFileSync(path.join(RUN, `transcript-part-${k + 1}.json`), JSON.stringify(slice, null, 1)));
}

const routeOf = (url) => {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
};

// ---------------------------------------------------------------------------
// One question in one open chat
// ---------------------------------------------------------------------------

async function ask(chat, round, question) {
  const page = chat.page;
  const box = page.locator(SELECTORS.box).first();
  if (await box.isDisabled().catch(() => true)) {
    const notice = (await page.locator(SELECTORS.notice).allInnerTexts().catch(() => [])).join(" ").trim() || null;
    const turn = { round, q: question, a: null, links: [], notice, error: "ui_disabled", latency_ms: null };
    chat.turns.push(turn);
    chat.ended = "ui_disabled";
    appendFileSync(ROWS, JSON.stringify({ conv: chat.conv, persona_id: chat.persona_id, ...turn }) + "\n");
    return;
  }
  if (!mayAsk()) return;
  const turn = { round, q: question, a: null, links: [], notice: null, error: null, latency_ms: null };
  chat.turns.push(turn);
  await takeSlot();
  await box.fill(question);
  const sentAt = Date.now();
  const responsePromise = page.waitForResponse((r) => routeOf(r.url()) === S.route && r.request().method() === "POST", { timeout: 75_000 });
  responsePromise.catch(() => {});
  let response = null;
  try {
    await page.locator(SELECTORS.send).first().click();
    response = await responsePromise;
  } catch (error) {
    turn.error = "exception: " + (error instanceof Error ? error.message.split("\n")[0] : String(error));
  }
  turn.latency_ms = Date.now() - sentAt;
  let body = null;
  let status = null;
  if (response) {
    status = response.status();
    body = await response.json().catch(() => null);
  }
  await page.locator(SELECTORS.busy).first().waitFor({ state: "hidden", timeout: 30_000 }).catch(() => {});
  await page.waitForTimeout(150);
  const answered = status === 200 && body && body.reply && typeof body.reply.text === "string";
  if (answered) {
    const answers = page.locator(SELECTORS.answer);
    const last = answers.nth((await answers.count()) - 1);
    const screen = (await last.locator(SELECTORS.answerText).allInnerTexts().catch(() => [])).join("\n\n").trim();
    turn.links = await last.locator(SELECTORS.links).evaluateAll((as) => as.map((a) => a.getAttribute("href"))).catch(() => []);
    if (body.reply.card) turn.card = `a ${body.reply.card.kind ?? "card"} card was shown under this answer (real open times, built by code)`;
    turn.a = body.reply.text;
    if (typeof body.answersLeft === "number") turn.answers_left = body.answersLeft;
    // Only a deployment that sends diagnostics (a preview, never production) has these.
    if (body.diagnostics && Array.isArray(body.diagnostics.codes)) {
      turn.codes = body.diagnostics.codes;
      if (typeof body.diagnostics.raw === "string") turn.raw = body.diagnostics.raw;
      turn.truncated = body.diagnostics.truncated === true;
      stats.diagnostics += 1;
    }
    const norm = (s) => (s ?? "").replace(/\s+/g, " ").trim();
    if (screen && norm(screen) !== norm(body.reply.text)) turn.screen_mismatch = screen;
    stats.answers += 1;
    stats.consecutiveCeiling = 0;
    if (body.answersLeft === 0) chat.ended = "chat_full";
  } else {
    const code = body && body.error ? body.error : status ? `http_${status}` : (turn.error ?? "no_response");
    turn.notice = (await page.locator(SELECTORS.notice).allInnerTexts().catch(() => [])).join(" ").trim() || (body && body.message) || null;
    turn.error = turn.error ?? code;
    if (status === 403 && /security checkpoint|verify you are human|checking your browser/i.test(await page.content().catch(() => ""))) {
      // The host's bot checkpoint. Never get around it: stop, and open the next run slower, much later.
      stats.stop = stats.stop ?? "the host's bot checkpoint answered (403): stop, never get around it, wait about 40 minutes, then open chats slower (--open-per-minute 30 or less)";
      stats.errors += 1;
    } else if (CEILING_CODES.has(code)) {
      stats.ceilings += 1;
      stats.consecutiveCeiling += 1;
      if (stats.consecutiveCeiling >= 3 && !stats.stop) stats.stop = `three limits in a row (${code}: ${turn.notice ?? ""})`;
    } else if (code === "chat_full") {
      chat.ended = "chat_full";
    } else stats.errors += 1;
    await page.screenshot({ path: path.join(RUN, "shots", `${chat.conv}-r${round}.png`), fullPage: true }).catch(() => {});
  }
  appendFileSync(ROWS, JSON.stringify({ conv: chat.conv, persona_id: chat.persona_id, ...turn }) + "\n");
}

// ---------------------------------------------------------------------------
// Rounds
// ---------------------------------------------------------------------------

async function waitForQuestions(round) {
  const files = Array.from({ length: S.parts }, (_, k) => path.join(RUN, `q-${round}-part-${k + 1}.json`));
  const deadline = Date.now() + S.waitMinutes * 60_000;
  for (;;) {
    if (files.every((f) => existsSync(f))) {
      await new Promise((r) => setTimeout(r, 1500)); // let the last writer finish
      const merged = {};
      let bad = null;
      for (const f of files) {
        try {
          Object.assign(merged, JSON.parse(readFileSync(f, "utf8")));
        } catch (error) {
          bad = `${f}: ${error instanceof Error ? error.message : error}`;
        }
      }
      if (!bad) return merged;
      log(`BAD QUESTIONS FILE ${bad}`);
      if (Date.now() > deadline) return null;
      await new Promise((r) => setTimeout(r, 5000));
      continue;
    }
    if (Date.now() > deadline) return null;
    await new Promise((r) => setTimeout(r, 1000));
  }
}

let browser = null;
let closing = false;
async function finish(reason) {
  if (closing) return;
  closing = true;
  if (reason) log(reason);
  try {
    saveTranscript();
  } catch {
    // the transcript is rewritten after every round; the last one stands
  }
  writeFileSync(path.join(RUN, "finished"), JSON.stringify({ ...stats, estimatedCents: Math.round(stats.asked * S.centsPerAnswer * 100) / 100, endedAt: new Date().toISOString() }) + "\n");
  log(`finished: ${JSON.stringify(stats)}; about ${Math.round(stats.asked * S.centsPerAnswer * 100) / 100}¢ at the estimate (read the provider's console for the real cost)`);
  await browser?.close().catch(() => {});
  unlock();
}
process.on("SIGINT", () => void finish("interrupted").then(() => process.exit(130)));

try {
  const pw = loadPlaywright();
  browser = await pw.chromium.launch({ headless: !S.headed });
  log(`opening ${chats.length} chats on ${BASE}${S.page} (plan chats ${from + 1}-${from + chats.length})`);
  await pool(chats, async (chat) => {
    chat.context = await browser.newContext({
      viewport: { width: 1100, height: 800 },
      locale: chat.locale ?? "en-US",
      ...(S.timezone ? { timezoneId: S.timezone } : {}),
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 SiteAssistantQA/1",
    });
    chat.page = await chat.context.newPage();
    // A site's page limiter refuses one address loading pages too fast: open at --open-per-minute.
    await openSlot();
    try {
      await chat.page.goto(`${BASE}${S.page}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      const box = chat.page.locator(SELECTORS.box).first();
      if (!(await box.isVisible().catch(() => false))) {
        const launcher = chat.page.locator(SELECTORS.launcher).first();
        if ((await launcher.count()) > 0) await launcher.click().catch(() => {});
      }
      await box.waitFor({ state: "visible", timeout: 45_000 });
    } catch {
      chat.ended = "no_box";
      await chat.page.screenshot({ path: path.join(RUN, "shots", `${chat.conv}-nobox.png`), fullPage: true }).catch(() => {});
    }
  });
  const open = chats.filter((c) => !c.ended).length;
  log(`${open}/${chats.length} chats open`);
  saveTranscript();
  writeFileSync(path.join(RUN, "round-0.done"), `${open} open\n`);
  if (!open) throw new Error("no chat opened: check --page, --selectors and that the assistant is switched on there");

  for (let round = 1; round <= S.rounds && !stats.stop; round += 1) {
    log(`round ${round}: waiting for questions`);
    const questions = await waitForQuestions(round);
    if (!questions) {
      log(`round ${round}: no questions after ${S.waitMinutes} minutes; stopping`);
      break;
    }
    const due = chats.filter((c) => !c.ended && typeof questions[c.conv] === "string" && questions[c.conv].trim());
    for (const c of chats) if (!c.ended && questions[c.conv] === null) c.ended = "visitor_left";
    log(`round ${round}: asking ${due.length}`);
    const before = { ...stats };
    await pool(due, (chat) => (stats.stop ? Promise.resolve() : ask(chat, round, questions[chat.conv].trim().slice(0, 500))));
    saveTranscript();
    const line = `round ${round}: answers +${stats.answers - before.answers} (total ${stats.answers}, asked ${stats.asked}) limits +${stats.ceilings - before.ceilings} errors +${stats.errors - before.errors} diagnostics ${stats.diagnostics}${stats.stop ? ` STOP ${stats.stop}` : ""}`;
    log(line);
    writeFileSync(path.join(RUN, `round-${round}.done`), line + "\n");
    if (!chats.some((c) => !c.ended)) break;
  }
} catch (error) {
  log(`CRASH ${error instanceof Error ? error.stack : error}`);
  process.exitCode = 1;
} finally {
  await finish(null);
}
