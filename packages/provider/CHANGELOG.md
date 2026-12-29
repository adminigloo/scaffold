# @adminigloo/provider

## 0.1.1

### Patch Changes

- 7246cc7: Comments name no client, owner or project any more ("an earlier app" instead). No behavior change.

## 0.1.0

### Minor Changes

- bbcc744: First publish. The seam between an assistant and the model that answers it, moved out of `@adminigloo/assistant` so the company assistant and the public site assistant to come speak one vocabulary: the types (`ProviderAdapter`, `ProviderRequest`, `NeutralMessage`, `ContentBlock`, `ProviderEvent`, `ProviderErrorClass`, `StepUsage`) and `replayMessages` at the root, which imports nothing; the Anthropic adapter at `./anthropic` (`createAnthropicProvider`, Claude Haiku 4.5 by default, two prompt-cache breakpoints, a stop that is a stop, failures as plain classes; `@anthropic-ai/sdk` an optional peer imported for its types only, the app builds the client and owns the key, nothing reads the environment); and the scripted model for tests at `./testing` (`fakeProvider`, `says`, `callsTool`, `usage`). New: `ProviderRequest.thinking?: "disabled"`, sent to Anthropic as `thinking: { type: "disabled" }` for a model that thinks unless told not to (Claude Sonnet 5); a request without it is byte-identical to before. No dependencies. The source is published beside `dist`, for `create-app eject`.
