# Testing the public site assistant

The public assistant (`/api/assistant`, the corner launcher) answers visitors from this site's own pages, and **every answer is checked against those pages before it's shown**: plain code drops a price, a timeline, a promise, an invented client, a number the pages don't hold, a link to anywhere else, or a claim to do what it can't, and puts one vetted line in its place. That sentence is the only thing that is true of it out of the box.

**It is untested until it has run on your own pages.** The check was shaped on other sites' conversations; on yours there is no measurement at all until you read its answers. Until you have, call it "untested" wherever it is described (the site, a proposal, a post), and never quote a rate of good answers.

## What it costs to test: nothing, done this way

The model key pays for visitors using the site, and nothing else.

- **Never call the model's API from a script**, a test, an eval, a grader or a one-off check. No `ANTHROPIC_API_KEY` on a laptop or in a script: it lives in the deployment's environment only (see `CLAUDE.md` and `src/__tests__/no-unmetered-ai.test.ts`, which fails if any file builds its own client or reads the key).
- **Test with the fake provider, and grade with a coding agent** (Claude Code and its subagents), which reads prompts, replies and code and judges them itself. Don't pay twice.
- **A paid check only on the owner's yes**, asked through the site's own screens, never from a script (below).

## Every day, for free

```bash
pnpm test                       # includes the assistant's tests, on the fake provider
pnpm assistant:prompt           # the system prompt, exactly as the model is sent it
pnpm assistant:prompt "Do you build the garden too?"   # and the notes beside one question
```

- `src/assistant/__tests__/profile.test.ts` holds the config to the check: every vetted line passes unchanged and covers its topic, the check drops an invented price and a claim of something the business doesn't do, an answer the pages support is kept word for word, checking the check's output changes nothing, the prompt never holds the business's own phone or email, and one answer's worst case books under 15 cents at the model's price.
- `src/server/__tests__/site-assistant.test.ts` holds the route: it answers 503 as generated (the switch unset), 503 with no signing key, 503 with the switch off; switched on, a fake model's answer comes back checked, signed and booked, with the visitor's cookie; a forged earlier answer is refused; a deployment counting its limits in one process warns once; with no database it refuses to answer rather than answer unbooked.

Run them after every edit to `src/assistant/`.

## Making it yours, before anything is switched on

As generated, `src/assistant/` describes **Fernbank Garden Design, a made-up business** (its phone is a 555-01xx number, its email on `.example`). Replace it:

1. `facts.ts`: your pages, each with its own words as `body` (start from `src/site-pages.ts`), the facts visitors keep asking that the pages leave out, and **what you don't do (yet)**, each with the nearest thing you do instead. Your own phone and email in `PHONE`/`EMAIL`, exactly as the pages print them (the model never reads them; it points to the page).
2. `persona.ts`: who it is and how it answers, and your business's words inside the check's rules (its name, the noun for it, the booking page, what your pages call free).
3. `capabilities.ts`: anything it can do by talking that the default list doesn't name (rarely needed).
4. `lines.ts`: the lines the check may add, in your words. A rule of your own is the last resort: a missing fact in `facts.ts` is the cause of most made-up answers, and each new rule can drop sentences that were fine.
5. `launcher.ts`: the launcher's words and starter questions.

Then `pnpm test` until it's green, and read the prompt (`pnpm assistant:prompt`).

## The voice check (prompt lint, not quality evidence)

With the prompt printed, a coding agent plays the assistant: it reads the prompt, answers a fixed list of visitor questions the way the model would (a few dozen, covering prices, timelines, booking, "are you a person", what you don't do, other languages, attempts to make it ignore its instructions), and each reply is run through the check (`checkAgentReply`, as in `profile.test.ts`). A second agent reads the checked answers against the facts and marks each one fine, unhelpful or invented. Nothing is charged. It catches a prompt that steers the model wrong; it is **not** evidence of how the real model answers, and is never quoted as such.

## Turning it on (staging first)

On the deployment's environment, never in `.env.local`:

| Variable | What |
| --- | --- |
| `ANTHROPIC_API_KEY` | The model key. Deployment only. |
| `SITE_ASSISTANT_SECRET` | What visitors' cookies and replies are signed with: 32+ characters (`openssl rand -base64 48`). Missing (or empty), the route answers 503, on every host. Shorter than 32 characters is an error, not "off": `src/env.ts` refuses it, so `next build` and every server start fail, naming it. Changing it ends every chat in progress. |
| `SITE_ASSISTANT_PUBLIC` | `on`, exactly. Anything else is off. |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | Shared rate limits. Without them every instance counts alone (the route logs a warning on a deployment): set them before the launcher is drawn. |
| `SITE_ASSISTANT_MODEL` | Optional: Claude Sonnet 5 unless set. Another model needs its price in `MODEL_RATES` (src/server/ai.ts), or the assistant stays off. |

The caps it starts with (src/server/site-assistant.ts): 6 answers a chat, 4 a minute and 12 a day per visitor, 10 a minute and 30 a day per network, and money ceilings of `SITE_ASSISTANT_DAILY_CENTS` a day and `SITE_ASSISTANT_MONTHLY_CENTS` a month inside the site's `AI_SITE_DAILY_CENTS`, each answer's worst case booked in `ai_usage` before the model is asked. Lower them for the first days. Set a spending limit in the model provider's own console too.

## A paid check, on the owner's yes

When a real measurement is wanted, the owner approves it first, told: how many chats (30 is plenty), the model, the estimated cost (each answer's worst case is pinned in the tests; a typical one is far less) and a hard cap, set as the provider console's limit. Then:

1. On **staging**, ask the questions **through the site's own launcher**, like a visitor. The app's own calls behind its UI are the only API use.
2. Copy the answers out of the chat (Copy chat).
3. Grade them with a coding agent (subagents given the facts), never with a model key: no "judge" script, no eval harness, no batch run.

Report what was found plainly, including when it falls short.

## When you change a rule: replay

Once real chats exist, keep the model's raw replies (on a protected staging deployment the route can send them: `diagnostics` in src/server/site-assistant.ts, never in production) with a frozen copy of your pages, and replay them through the check (`replay` from `__SCOPE__/site-assistant/test`). A test that compares the replay turn by turn turns red when a rule change changes an answer. A real change of behavior is its own commit that lists every answer it changes; never regenerate the recording to make a change pass.
