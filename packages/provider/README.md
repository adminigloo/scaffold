# @adminigloo/provider

The seam between an assistant and the model that answers it. An assistant's loop speaks one neutral vocabulary — messages made of text, tool-call and tool-result blocks; a stream of events ending in exactly one `step-end` that carries the usage the **provider** reported, never the model's own count — and an adapter translates it to one vendor's wire format. Switching providers never means re-auditing a loop, and the loop never learns a vendor's status codes.

No dependencies. The app builds the vendor's client and owns the key; this package never reads one, and never reads the environment.

`@adminigloo/assistant` (a company's staff assistant) is built on it, and the public site assistant to come will be. Until assistant 0.12.0 this code lived at `@adminigloo/assistant/anthropic` and in its root; that package re-exports every name from here, so an app on it changes nothing.

## What each install gets you

| You install | You get |
| --- | --- |
| `@adminigloo/provider` | **The types.** `ProviderAdapter`: a `modelId` and `stream(request)`, one async iterable per call. `ProviderRequest`: `system`, `messages`, `tools`, `maxTokens`, and optional `temperature`, `signal` and `thinking: "disabled"`. `NeutralMessage` and `ContentBlock` (`text`, `tool-call`, `tool-result`), which are also the shape history is stored in. `ProviderEvent` (`text-delta`, `tool-call`, `provider-error`, `step-end`), `ProviderErrorClass` (`rate_limited`, `provider_overloaded`, `provider_unreachable`, `input_too_large`, `internal`) and `StepUsage` (every kind of token, `reported`, `estimated`). **One function**, `replayMessages(role, blocks)`, which splits a stored assistant row on the tool-result boundary so history replays as a transcript a vendor accepts. Imports nothing. |
| `@adminigloo/provider/anthropic` | `createAnthropicProvider({ client, model?, promptCache? })` — the seam on Claude. **Claude Haiku 4.5 by default** (`DEFAULT_ASSISTANT_MODEL`, $1 in / $5 out per million tokens), any model you name; two prompt-cache breakpoints (`withPromptCache`: the end of the system prompt and the end of the newest message); a stop that is a stop (`step-end{aborted}`, charged for what streamed, never a throw); a failure as a plain class (`classifyAnthropicError`) followed by the step-end, so its tokens still reach the ledger; and `thinking: "disabled"` sent as Anthropic's `thinking: { type: "disabled" }`. Needs `@anthropic-ai/sdk` (an optional peer, `>=0.122`). The SDK is imported for its types only, so loading this entry loads no SDK code either. |
| `@adminigloo/provider/testing` | `fakeProvider(scripts, modelId?)`: a scripted model for your tests. Each call to `stream` plays the next script (and says "Okay." once the scripts run out); every request is kept in `requests`, as a copy, so a test reads what the model was sent; `calls()` counts; a stop ends the step unreported, like a real adapter. `says(text)`, `callsTool(name, input)` and `usage(over)` build the scripts. No network, no SDK. |

## Install

The package is private, published to GitHub Packages. Add the scope to your project's `.npmrc` (commit this line — it holds no secret):

```
@adminigloo:registry=https://npm.pkg.github.com
```

Your token goes in your **user-level** `~/.npmrc`:

```
//npm.pkg.github.com/:_authToken=<a GitHub token with read:packages>
```

```bash
npm install @adminigloo/provider @anthropic-ai/sdk
```

Installing `@adminigloo/assistant` brings this package with it. The SDK is only needed for `./anthropic`.

## Use

```ts
import Anthropic from "@anthropic-ai/sdk";
import { createAnthropicProvider } from "@adminigloo/provider/anthropic";

// The app owns the key. Nothing in this package reads process.env.
const provider = createAnthropicProvider({ client: new Anthropic({ apiKey }), model: "claude-sonnet-5" });

let text = "";
for await (const event of provider.stream({
  system: "You answer questions about this site.",
  messages: [{ role: "user", blocks: [{ kind: "text", text: question }] }],
  tools: [],
  maxTokens: 400,
  thinking: "disabled", // Sonnet 5 thinks unless told not to; a short answer has no use for it
  signal: controller.signal,
})) {
  if (event.type === "text-delta") text += event.delta;
  else if (event.type === "provider-error") showToVisitor(event.message); // never a vendor's words
  else if (event.type === "step-end") record(event.usage); // the provider's counts, reported or estimated
}
```

A request without `thinking` says nothing about thinking, so the model keeps its own default and every request from before the field is byte-identical.

### Testing on the fake

```ts
import { fakeProvider, says, callsTool } from "@adminigloo/provider/testing";

const model = fakeProvider([callsTool("jobs_on_day", { day: "2026-10-17" }), says("Two jobs.")]);
await runYourLoop({ provider: model, … });
expect(model.requests[0]?.system).toContain("Never do math");
expect(model.requests[1]?.messages.at(-1)?.blocks[0]).toMatchObject({ kind: "tool-result" });
expect(model.calls()).toBe(2);
```

## Writing an adapter

An adapter is a `ProviderAdapter`. The rules it keeps, all pinned by the Anthropic adapter's tests:

- One async iterable per call, ending in **exactly one** `step-end`.
- An abort surfaces as `step-end{aborted}`, **never a throw**: the loop has bookkeeping to finish either way. A stop after the call started charges the input the provider reported and the output streamed so far, marked `estimated`.
- A failure yields `provider-error` with one of the five neutral classes and a sentence fit to show, then the `step-end` — the tokens a failed step spent still reach the ledger.
- Usage is the **provider's** count. `reported: false` when the stream died before it came; the loop then prices the step itself.
- `messages` arrive in the neutral shape; `replayMessages` has already split folded rows. A vendor with prompt caching should mark the two stable prefixes (the system text and the newest message).
- Never read a key or the environment. Take the client in.

## The source ships

`files` includes `src` (without its tests), next to `dist`. An app that must own its assistant's code gets it with `create-app eject` (copied into `src/vendor/adminigloo/`), and for that the source has to be in the tarball. Nothing else reads it.

## Not included

- No key handling, no environment reads, no default client. The app constructs `new Anthropic()`.
- No rate table or ledger — pricing the counts is `@adminigloo/ai/server`'s `recordAiUsage`.
- No loop, no tools, no prompt — those are the assistants'.
- One vendor adapter. Another provider is another `./<vendor>` entry here, written to the rules above.
