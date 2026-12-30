# Site assistant QA kit

How to measure a site's public assistant (`@adminigloo/site-assistant` behind `@adminigloo/assistant-widget`'s panel) without ever paying an API key to grade it. The walk-through for a client site, and what costs money, is [docs/site-assistant-qa.md](../../docs/site-assistant-qa.md); this page is the mechanics and the lessons.

**Grading is always Claude Code's.** Question writers, reviewers, verifiers and judges are Claude Code subagents run by the workflows here. No script, test, eval or judge here calls a model with a key, and none may. The only paid calls in a wave are the site's own: its route answering the questions the relay types into its chat, on the site's key, inside the owner's approved cap.

| Tool | What it does | Costs |
| --- | --- | --- |
| `relay.mjs` | Keeps a wave of chats open on the deployed site's chat (Playwright, one browser context per visitor) and asks one question per chat per round | **Money**: every answer is the site's model. Refuses without `--owner-approved` and `--max-cents` |
| `plan.mjs` | Personas file → `<wave>/plan.json` | Free |
| `wait-for.mjs` | Blocks until the relay finishes a round (for the wave workflow) | Free |
| `split.mjs` | A wave's transcripts → review slices for the panel | Free |
| `codes.mjs` | Which check rules fired, and the answers the check changed (from a preview deployment's diagnostics) | Free |
| `blind.mjs` | Changed answers → blind A/B pairs and a separate key | Free |
| `tally.mjs` | Counts the panel's and the judges' results; compares two waves | Free |
| `workflows/questions.workflow.js` | Question writers: each chat's next message, from the assistant's actual last answer | Claude Code use |
| `workflows/wave.workflow.js` | Runs every round unattended: wait for the round, then the writers | Claude Code use |
| `workflows/review.workflow.js` | The whole-chat panel: 8 reviewers, each followed by a verifier who re-checks its faults against the pages | Claude Code use |
| `workflows/judge.workflow.js` | Blind A/B judges for a check change, given the site's facts | Claude Code use |
| The voice kit (`@adminigloo/site-assistant/test`) | 40 cases subagents answer as the site's model, graded by code; in majority mode three stand-ins answer every case and each case takes their majority | Claude Code use (three subagents of 40 cases in majority mode; one per 10 cases in a single run) |

`examples/` has a made-up business's site sheet and personas to copy.

## A wave, end to end

1. **The owner says yes**, to a number of chats, rounds and a cap in cents, and sets the provider console's spending limit to that cap. The site's own limits (per network, per day, per month) will refuse a wave from one machine (the default network cap is 30 answers a day): the owner commits a temporary staging-only raise, and the agent reverts it the same day. Staging must send diagnostics (preview only, never production) if you want `codes.mjs` and the raw replies.
2. **Plan it** (free):
   ```bash
   node scripts/site-assistant-qa/plan.mjs --wave waves/w1 --personas my-personas.json --chats 20
   cp my-site.md waves/w1/site.md
   node scripts/site-assistant-qa/relay.mjs --wave waves/w1 --dry-run
   ```
   Every run prints its cost first; `--dry-run` stops there.
3. **Run it**: the relay in one terminal, and the wave workflow (`args: { dir: "waves/w1", qa: "<kit>/scripts/site-assistant-qa" }`) beside it:
   ```bash
   node scripts/site-assistant-qa/relay.mjs --wave waves/w1 --base https://staging.example.com --page /ai --owner-approved --max-cents 100
   ```
   It stops on its own at `--max-answers`, before the estimate would pass `--max-cents`, after three limit refusals in a row, or when the host's bot checkpoint answers. Over 100 chats, run `--half 1` and then `--half 2`, never at once.
4. **Grade it** (Claude Code): `node split.mjs waves/w1 --parts 8`, then the review workflow (`args: { dir: "waves/w1" }`); save its return value as `waves/w1/review.json`, then `node tally.mjs review waves/w1/review.json --against waves/w0/review.json`.
5. **Read the console**, not the estimate, for what it cost; hand the owner the revert of any limit raise.

## Before a change to the check ships

Record raw replies first (a wave with diagnostics, or the replay corpus the app already keeps), then:

1. In the app, replay every recorded raw reply through the old check and the new one with `./test`'s `replay` (a temporary test file, deleted after), and write the rows whose shown text changed as `changed.json` (`{id, q, previous, before, after, codes}`).
2. `node blind.mjs changed.json --out judge/ --parts 8`, copy the site sheet to `judge/site.md`, run the judge workflow (`args: { dir: "judge" }`), save its result, then `node tally.mjs judge judge/result.json --key judge/ab-key.json`.
3. Ship only when the new side wins clearly and every "old was better" row has been read. A rule that trades about one worse for two better is not worth its regex.

## Lessons (each cost a wave to learn)

- **Compare waves only under the same panel.** A four-reviewer panel and an eight-reviewer panel with verifiers read the same wave about ten points apart. The panel names itself in its result, and `tally.mjs` warns when two waves differ.
- **±5 points per 100 chats is noise.** Waves on near-identical code scored 56, 57, 49 and 55. Never read one wave's drop or rise as an effect; `tally.mjs` prints the band (wider for fewer chats).
- **Replay raw replies before shipping any check change**, and have blind judges rate every changed answer. A wide rewrite rule that looked right made almost a third of the answers it touched worse; only the narrow form survived. The replay of recorded raw replies reproduces the shown answers exactly, so it is the cheapest gate there is.
- **Give judges the facts.** A judge without them prefers a confident invention over an honest "I don't know". Dropping an invented sentence alone can read worse than keeping it; swap in a true fixed line instead.
- **Never write regexes, or any source with escapes, through a shell heredoc or `node -e`.** `\b` became a backspace character once; a `\n` became a real line break inside a string while this kit was written. Use the editor's write tool for source.
- **200 headless browsers at once got the driver killed for low memory.** The relay holds at most 100 chats a run and one run a machine (a lock file in the temp folder): two halves, one after the other.
- **The host's bot checkpoint** (a 403 "Security Checkpoint" page) fired on a second wave opened about 20 minutes after the first. Never get around it: the relay stops; wait about 40 minutes and open chats at `--open-per-minute 30` or less.
- **A note beside the visitor's message beats a prompt rule**, but a note can also cause what it warns about: a "check what you said earlier" note made the assistant audit itself in most chats, and a facts line meant to help one kind of visitor made two chats invent a comparison page. Canary 20-40 chats and the strict panel before keeping a note.
- **What sinks chats is the model's own inventions**, about twelve to one over gaps in what the pages say. More regexes stop paying off fast; the lever that moved was adding the facts the model kept guessing to the pages and the facts block.
- **Read the provider's console before and after a run.** Estimates ran far above the real bill once and could run below it next time.
- **The voice kit is prompt lint, not quality evidence.** It says whether the prompt leads a stand-in to answers the check and the voice rules accept, and one stand-in's score moves with its own wording, so read a majority run's verdicts, never one run's; only a wave on the deployed site, graded by the panel, says how the live model answers visitors.

## Tests

```bash
npx vitest run --root scripts/site-assistant-qa     # or: pnpm test:scripts
```

They run the guard, the counting, every free script, and each workflow against a fake runtime (no subagent starts). `relay.mjs` is only ever run in ways that refuse or print before a browser could open. `node --check` passes on every `.mjs` here; on the workflows it passes but proves nothing (a file holding both `export` and a top-level `return` passes even when broken), so the workflow test compiles each body the way the runtime runs it.
