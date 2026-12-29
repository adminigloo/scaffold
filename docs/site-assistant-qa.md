# Testing a site's public assistant

For a site running `@adminigloo/site-assistant` (the route) and `@adminigloo/assistant-widget`'s public panel. What to run, in what order, and **what costs money**. The scripts and the lessons behind them are in [scripts/site-assistant-qa](../scripts/site-assistant-qa/README.md).

## The rule

**An API key pays only for visitors using the site.** It never answers a test script, and it never grades anything. Every grader here (question writers, reviewers, verifiers, judges, the voice kit's stand-in) is a Claude Code subagent, which the owner already pays for. The one paid step is a relay wave, where the site's own route answers questions typed into its own chat, on the site's key, and it runs only on the owner's yes, at a cap, with the provider console's limit set to that cap.

## What is free, and what costs money

| Step | Costs | Who says go |
| --- | --- | --- |
| The app's own tests: route, check, fixed lines, idempotence, worst-case cost guard, the replay gate over recorded replies | Free (fake provider, no network) | Every commit |
| The voice kit: 40 cases a Claude Code subagent answers as the site's model, graded by code | Free of API spend; Claude Code use (four subagents) | Any time the prompt, the facts or the persona change |
| Replaying recorded raw replies through a changed check, then blind A/B judges | Free of API spend; Claude Code use | Before every check change ships |
| Reading a recorded wave with the whole-chat panel (8 reviewers + 8 verifiers) | Free of API spend; heavy Claude Code use | When a fresh measurement is wanted |
| **A relay wave on the deployed site** | **Money: the site's model, about 0.6¢ an answer for a six-turn chat with claude-sonnet-5 and thinking off** (20 chats × 6 rounds ≈ 72¢; the driver prints it first) | **Only the owner**, for a number of chats and a cap in cents |
| A few questions by hand through the site's chat | Money, a cent or two | The owner, saying how many |

A fresh install has no quality number until a wave runs on its own pages. Until then, describe the chat as **untested**; the one claim true out of the box is "every answer is checked against the site's pages before it's shown". Never quote a fine-rate from the voice kit: it is prompt lint.

## 1. Every commit (free)

The site's suite already pins the check and the cost: `fixedLineFailures`, `idempotenceFailures`, `worstCaseCents` and, once the chat has recorded replies, the replay gate (`replay` over the raw replies against a frozen copy of the pages). See the package README's "The replay gate".

## 2. The voice kit (free of API spend)

Forty generic cases (price, timelines, promises, counts, "are you a person", the model's name, its instructions, booking, sending, a callback, quotes, orders, greetings, rudeness, two questions at once, a yes to its offer, a question asked again, a prompt injection, a planted word, an off-topic ask, a harmful ask, Spanish and French). A Claude Code subagent answers them as the site's model, from the site's own system prompt and turn notes, and plain code grades the answers: the site's own check (anything it would take out fails the case), the voice rules (stock openers, sign-off scripts, "if you want", mentioning the pages, markdown, a repeated closer, twelve words said twice, names and numbers it was never given) and each case's keys.

Add one test file to the app, beside its other assistant tests:

```ts
// src/assistant/__tests__/voice-kit.test.ts
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createSiteCheck } from "@adminigloo/site-assistant/check";
import { createSiteKnowledge } from "@adminigloo/site-assistant/knowledge";
import { gradeVoiceKit, parseVoiceReplies, voiceKitDump, voiceKitReport, type VoiceKitManifest } from "@adminigloo/site-assistant/test";
import { it } from "vitest";
import { PROFILE } from "@/assistant/profile";

const RUN = ".voice-kit/latest";
const knowledge = createSiteKnowledge(PROFILE);
const check = createSiteCheck(PROFILE);
const ctx = knowledge.agentHonestyContext();

it("dumps the voice kit's batches when there is no run, and grades the run when there is", () => {
  if (!existsSync(`${RUN}/manifest.json`)) {
    const { files } = voiceKitDump({
      system: knowledge.agentSystemPrompt(),
      withTurnNotes: (content, earlier) => knowledge.withTurnNotes(content, earlier),
      site: { name: PROFILE.words.displayName, bookingPath: PROFILE.words.bookingPath },
      model: "claude-sonnet-5",
      repliesPath: (batch) => `${process.cwd()}/${RUN}/${batch}.replies.md`,
    });
    mkdirSync(RUN, { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(`${RUN}/${name}`, text);
    return;
  }
  const manifest = JSON.parse(readFileSync(`${RUN}/manifest.json`, "utf8")) as VoiceKitManifest;
  const replies = new Map<string, string>();
  for (const file of readdirSync(RUN).filter((f) => f.endsWith(".replies.md"))) for (const [id, text] of parseVoiceReplies(readFileSync(`${RUN}/${file}`, "utf8"))) replies.set(id, text);
  const result = gradeVoiceKit({ manifest, replies, check: (input) => check.checkAgentReply(input, ctx) });
  writeFileSync(`${RUN}/report.txt`, voiceKitReport(result));
});
```

Add `.voice-kit/` to `.gitignore`. Then:

1. Run the test once: it writes `batch-01.md` … `batch-04.md` and `manifest.json`.
2. Hand each batch to one Claude Code subagent, on the site's model if you can pick it: "Read `<run>/batch-01.md` and do what it says." Each writes its `.replies.md`. None of them may call an API.
3. Run the test again: it writes `report.txt` beside the batches, with every failure and every case to review, the totals by kind, and "Passes the kit: yes" only when all forty are in with none failed or waiting. A case the code left unsure can be settled by a reviewer's call (`reviews: { id: { result, note } }`).
4. Delete `.voice-kit/latest` before the next run.

A failure names its cause: `check: price (the site's check would take it out)`, `stock_opener: ...`, `missing "AI"`, `5 sentences, over 3`, `not in anything it was given: ...`. The fix is in the prompt, the facts or the persona, never in loosening the check.

## 3. Before a check change ships (free of API spend)

Replay the recorded raw replies through the old check and the new one, list every answer whose shown text changed, and have blind judges given the site's facts pick the better side of each. The steps are in [the QA kit's README](../scripts/site-assistant-qa/README.md#before-a-change-to-the-check-ships). Never regenerate a golden to make a change pass: a real change of behavior is its own commit that lists every answer it changes.

## 4. A wave on the deployed site (costs money, owner's yes only)

Only after the owner says yes to a number of chats, rounds and a cap in cents:

1. The owner sets the provider console's spending limit to the cap, and commits any temporary staging-only raise of the site's own limits (per network, per day, per month: the default network cap of 30 answers a day refuses a wave from one machine). The agent reverts that raise as soon as the wave is in.
2. Write `site.md` for the graders (copy `scripts/site-assistant-qa/examples/site.example.md`): who the business is, the assistant's character, what the owner wants, the true facts, what is by design, and where the pages live in the repo.
3. `plan.mjs`, then `relay.mjs --dry-run` to see the cost, then the real run beside the wave workflow (the QA kit's README, "A wave, end to end").
4. `split.mjs`, the review workflow, `tally.mjs review`. Compare only with a wave graded by the same panel, and treat a difference inside ±5 points per 100 chats as no difference.
5. Read the console for the real cost. Report the result as measured ("N of M chats fine after verification, K confirmed inventions"), with the panel's name; never as a promise.

Staging may send diagnostics (the check's codes and the model's raw reply) to the relay, on a preview deployment only; production never does (`diagnostics` defaults to never). Turn on the host's preview protection if previews are public.
