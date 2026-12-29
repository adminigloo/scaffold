# @adminigloo/site-assistant

## 0.2.0

### Minor Changes

- 8d7e510: `./test` gains the voice kit: forty generic visitor cases (`VOICE_CASES`), `voiceKitDump` (each case built the way the route builds its request, from the site's system prompt and turn notes, as batch prompts for a Claude Code subagent standing in for the model, plus a manifest), `parseVoiceReplies`, and `gradeVoiceKit` / `gradeVoiceReply` / `voiceKitReport`, which grade the stand-in's answers by code: the site's own check (a code that would take out what the model said fails the case), voice rules (stock openers, sign-off scripts, "if you want", mentioning the pages, markdown, a repeated closer, twelve words said twice, names and numbers it was never given) and each case's keys. Labelled prompt lint, not quality evidence. Nothing in it calls a model.

### Patch Changes

- Updated dependencies [7246cc7]
  - @adminigloo/provider@0.1.1

## 0.1.0

### Minor Changes

- 2162c51: First publish. A public, anonymous, honesty-checked chat for a marketing site, as subpaths: `./check` (`createSiteCheck(profile)`, the plain-code check that reads every reply before a visitor does and drops a price, a timeline, a promise, an invented client, an unsourced number, an unknown link or a claim of doing what it can't, adding at most one vetted line; the `SiteProfile` hooks a site fills with its own words, rewrites, verdict rules, exemptions, gates and lines), `./capabilities` (the one can/never list, `extend`, `claim`), `./knowledge` (`createSiteKnowledge(profile)`: the system prompt from the site's pages, the honesty context, the notes beside each message, `buildRequest`; the `SitePage` type), `./language` (`guessLanguage`, `writtenIn`, the language notes), `./visitor` (the signed httpOnly visitor cookie and signed replies; the key is required, no fallback on any host), `./server` (`createSiteAssistantRoute(config)`: one JSON POST with the switch, cross-site check, optional challenge, the cookie, four fail-closed caps, body bounds, the worst case booked through the app's `reserve`, one model call through `@adminigloo/provider` drained server-side with thinking off, `settle` at the provider's counts, the check, the app's card, the signed reply, `diagnostics` never unless the app says), `./wire` (the JSON wire's types in a `WIRE:BEGIN/END` block) and `./test` (`replay`, `honestyInputsOf`, `idempotenceFailures`, `fixedLineFailures`, `worstCaseCents`). Nothing reads a key or the environment; the app passes in its switch, secret, provider, rates, limiter, network key, ledger and cards. Tests run on a made-up site and the fake provider. The source is published beside `dist`, for `create-app eject`.
- 78246aa: The wire's `reply` gains an optional `followUps?: string[]` (questions to offer next, checked like the answer). The route doesn't send it yet; a panel shows nothing when it's absent.

### Patch Changes

- Updated dependencies [bbcc744]
  - @adminigloo/provider@0.1.0
