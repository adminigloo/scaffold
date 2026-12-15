# @adminigloo/ai

## 0.5.1

### Patch Changes

- c8e6b64: Visible text now uses American spelling; no identifiers, stored values or event names changed. Two permission descriptions say "organization".

## 0.5.0

### Minor Changes

- 309e357: `mayCallModels(env)`: true only inside the running app (`NEXT_RUNTIME` or `VERCEL` set), or when the owner has set `AI_OWNER_APPROVED_SCRIPT_RUN=yes` for one approved run. Found after agent test scripts on a sibling project built their own provider client from a laptop's `.env.local` and spent the owner's whole monthly budget in about two hours grading test replies — the key pays for a site's own traffic, never for a script, an eval or a coding agent's test harness.

## 0.4.2

### Patch Changes

- 70def21: Price the model id the provider reports. Requests name an alias (`claude-haiku-4-5`) and Anthropic reports the dated snapshot that answered (`claude-haiku-4-5-20251001`), so a rate table keyed by the alias, as every generated project's is, priced nothing: every `ai_usage` row for the default model was written with a null cost, and a settled reservation kept its worst case.
  
  - New `rateFor(rates, model)`: the exact id first, then the alias a trailing eight-digit date belongs to. A snapshot with a row of its own still wins, and own properties only (an id like "constructor" can't find a price on Object's prototype).
  - `aiCallCostMicros`, and so `recordAiUsage` and `settleAiReservation`, look rates up through it. Rows still record the exact id reported.
  - Found building Hinderstap (a reply that cost about 0.6¢ was recorded at its 1.0¢ worst case).

## 0.4.1

### Patch Changes

- Updated dependencies [5125945]
- Updated dependencies [5125945]
  - @adminigloo/env@0.4.0
  - @adminigloo/permissions@0.4.0
  - @adminigloo/auth@0.2.1
  - @adminigloo/db@0.2.3

## 0.4.0

### Minor Changes

- ed86e90: Delete a company (create-app 0.37): `forgetTenant(db, tenantId)` from `@adminigloo/ai/server` takes every row this package keeps for one company — every AI call it made — children first, each statement filtered by the company's id, on the caller's transaction. Returns the rows each table lost; refuses an empty id and the site's own ("*"). Proved per package on PGlite with `@adminigloo/testing/forget`: every table planted for two companies, the first forgotten, nothing of the second touched.

### Patch Changes

- Updated dependencies [ed86e90]
  - @adminigloo/permissions@0.3.0

## 0.3.0

### Minor Changes

- a4d0708: A call's fees beyond tokens (ai 0.3.0): `AiCallUsage.feesMicros` — web searches, priced by the caller from the provider's own count — is added to the token cost by `aiCallCostMicros`, so `recordAiUsage` and `settleAiReservation` charge it. A negative fee is ignored. AI mentions (aeo 0.2) settles every check with it.
  
  Also: `operationsDailyCents` — a feature's own share of the site's day across every company (refusal `feature_day`), so one feature can't switch off the others; and `sweepStaleReservations` — holds nobody settled, released after a set time, not charged.

## 0.2.0

### Minor Changes

- b525490: The ledger and an allowance, in the package (0.2.0).
  
  - **`@adminigloo/ai/server`** (new entry): `recordAiUsage(db, rates, input)` — one `ai_usage` row per call, priced in integer micros from the PROVIDER's token counts (cache writes included), cost null when unknown, never throws; `aiSpendSince(db, { tenantId?, since, operations? })` — one company's or the whole site's spend, cents rounded once on the total; and **`checkAiAllowance(db, { tenantId, operations, allowance: { monthlyMessages, monthlyCents }, siteDailyCents })`** — a company's month (calls and/or cents, starting again on the 1st, UTC) and the site's day, counted from the rows themselves, refusing in a plain sentence and **failing closed** when the ledger can't be read. Before 0.2 every project carried its own copy of the first two in src/server/ai.ts.
  - **`reserveAiAllowance`** (after an independent review): check AND hold, inside one lock — a "reserved" `ai_usage` row at the call's worst case, counted by every allowance — so calls in flight can't all slip through (40 at once on a 3-question month: 3 pass). `settleAiReservation` writes the real, priced cost (keeping the worst case when the cost is unknown: never null), `releaseAiReservation` frees an unused one. Messages count only ANSWERED calls (`answered` on `aiSpendSince`; a failed one still counts as money). `allowance.dailyCents`: one company's share of the site's day. The site ceiling's sentence says it's the whole site and resets at midnight UTC, with `limitedBy` and `siteResetsAt`, and `onSiteCeiling` tells the site owner.
  - **`DEFAULT_AI_MODEL`** = `"claude-haiku-4-5"` (both entries): the cheapest capable model, the founder's default for every AI feature.

## 0.1.5

### Patch Changes

- Updated dependencies [cc16902]
- Updated dependencies [cc16902]
  - @adminigloo/auth@0.2.0
  - @adminigloo/permissions@0.2.0

## 0.1.3

### Patch Changes

- Updated dependencies
  - @adminigloo/env@0.3.0
  - @adminigloo/auth@0.1.3
  - @adminigloo/db@0.2.2

## 0.1.2

### Patch Changes

- Shared dependency versions moved to pnpm's `catalog:` protocol.
  
  `drizzle-orm` was written out in eleven manifests and `zod` in nine, so bumping
  either was a bulk edit nobody could review — and the failure mode of a missed
  line is silent: two packages built against two different minors of drizzle emit
  .d.ts files whose column types are structurally incompatible, and the error
  surfaces in a generated project as an unreadable mismatch between two packages
  that each look correct on their own. `pnpm-workspace.yaml` now names each
  version once.
  
  **Nothing changes in the published tarballs.** pnpm rewrites `catalog:` to the
  literal range when a package is packed, and the packed manifests were compared
  against the previous ones to confirm it: every dependency, devDependency and
  peerDependency range is byte-for-byte what it was. This is recorded because the
  manifests changed and because the replacement is a publish-time behaviour worth
  being able to find in a changelog, not because a consumer will see anything.
  
  There are TWO catalogs on purpose. The default names the single version this
  workspace builds and tests against; the `peers` catalog names the wider range
  published packages promise their consumers — `drizzle-orm` is built against
  `^0.45.2` and accepts `^0.45.0`, `zod` is built against v4 and still accepts
  v3.25+. Collapsing them into one entry would silently narrow every published
  peer range, which is a breaking change for every consumer one patch behind.
  
  A new test in `@adminigloo/create-app` fails if any workspace manifest goes back
  to spelling a catalogued range out, and if the ranges the generator writes into
  a new project drift from the catalog.
- Updated dependencies
  - @adminigloo/auth@0.1.2
  - @adminigloo/db@0.2.1
  - @adminigloo/env@0.2.1
  - @adminigloo/permissions@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies
  - @adminigloo/env@0.2.0
  - @adminigloo/db@0.2.0
  - @adminigloo/auth@0.1.1
  - @adminigloo/permissions@0.1.1

## 0.1.0

### Minor Changes

- Conventions for streaming routes: authorize before the stream opens, and record
  what it cost.
  
  - The ordering is the point. Once headers are flushed there is no clean way to
    send a 403 — the client has already begun rendering a response that will
    simply stop. Permission resolution completes before the handler is called.
  - Usage is recorded on completion, error AND cancellation. A row that only
    writes on clean completion under-reports every abandoned request, and a user
    closing the tab still consumed tokens.
  - Cost is integer micros supplied by the app. Per-million-token rates lose
    precision as floats at exactly the volumes that matter, and a price baked into
    a package is wrong the week after it ships.
