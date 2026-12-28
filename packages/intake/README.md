# @adminigloo/intake

Upload is not import. A file goes into a holding cell first, and code checks
every row. Only the problems code can't settle go to an AI, and only when the
app says this company may use it. The AI picks a fix from a closed list. The
same code checks that fix again before anyone can apply it. Rows that pass go
in. The rest wait in the holding cell, each with plain words on how to fix it
in the file.

Nothing in it knows what your data is. A target describes the thing being
imported (product stock, product variants, customers, orders), so the same
engine takes another system's export into yours.

## What you install, and what you get

| Install | You get |
| --- | --- |
| `@adminigloo/intake` | The engine (`createIntake`), the HTTP handler (`createIntakeHandlers`), the route table, the permission keys, `forgetTenant`, and the pure pieces they're built from: the CSV reader, the matching ladder, the transforms and the checks. |
| `@adminigloo/intake/pure` | Only the pure pieces: the checks, the closed lists and prompts, the re-check (`verifyFix`), the fix list (`buildDeferredCsv`) and the commit's rows (`selectCommitRows`). No drizzle and no engine, so a build script or a browser checks a file exactly as the server does. |
| `@adminigloo/intake/schema` | The six tables, for your drizzle config. |

Peers: `drizzle-orm` and `zod`. No AI SDK, no client, and no API key. The
package never calls a model on its own (see "Plugging in a model").

## Upload is not import

```
upload ─► parse ─► check (the ladder) ─► issue groups
                                          │
                     code settled it ◄────┤ (most of them)
                                          │
               escalateIssues (mayUseAi) ─┘  only what's still open
                     │
          closed list ─► model ─► parse ─► allow-list ─► RE-CHECK with the same code
                                                          │            │
                                                      applyable    cannot_fix + how to fix it
                                                          │
                          a person accepts (remember? ─► a rule: next time, no AI)
                                                          │
commitUpload ─► ready rows to YOUR writer ─► the rest stay deferred ─► export, fix, re-upload
```

Nothing reaches your tables until `commitUpload` hands the ready rows to the
target's own `commit`. The package never touches your tables itself.

## How it works

- **Targets.** `defineIntakeTarget({ key, label, fields, rowKey, invariants,
  commitMode, commit, extras })` describes one kind of thing a file can be
  imported into. A field is `string`, `number`, `money` (integer cents),
  `date` ("YYYY-MM-DD"), `boolean`, `enum` (with its choices) or `ref` (a
  record of yours, looked up by `resolveRef`). An enum with
  `allowNewValues: false` is a fixed list: no new choice is ever suggested
  for it. `rowKey` names the field or fields that identify a row across
  uploads; a row's key is built from those fields' checked values, so "1.0"
  and "1" are the same position and a record is its id. `commit(rows, ctx)`
  is your writer.
  It gets ready rows only, and it must upsert by `rowKey`, because a retried
  commit or a correction can hand it the same row again. Write through
  `ctx.db` (the transaction the rows are marked committed in) and the two land
  together.
- **Reading the file.** `parseCsv` handles quotes, line breaks inside quotes, a
  byte-order mark, CRLF, and comma, semicolon or tab (it works out which). It
  skips title and blank rows above the headings: the heading row is the first
  one where half the table's width is text that isn't a number or a date. Cells
  you've already read (an XLSX parsed in the browser, or rows a reader
  reshaped from another system's export) go through `parseRows`, and
  `upload({ table: { headers, rows, lines } })` takes each row's line in the
  source file, so guidance and the fix list name the person's own lines.
  Lines may repeat (two rows built from one line); a shared line never picks
  a row in a correction, the key does.
- **Money.** Integer cents, never a float. An amount with more than two
  decimals is read only when every extra digit is 0 (`30.000000` is 3000, as
  some stores export every price); anything else is refused with the code
  `too_many_decimals`, never rounded.
- **The ladder.** Each heading becomes a field, and each enum or ref value
  becomes a choice, by the first rung that's sure. Values are normalized first
  (case, spaces, punctuation and accents). Then: exact (key or label), alias,
  a learned rule for this company, then fuzzy. Fuzzy uses Jaro-Winkler and
  needs a score of at least 0.85 (a field's own `fuzzyThreshold` changes it)
  and a lead of at least 0.05 over the runner-up. Every answer records its rung
  and how sure it is. Two equally good answers are never guessed between.
- **Near spellings on a closed list (0.3).** On an enum, a close match must
  also be a NEAR spelling of the choice: 1 edit off (2 for a name of 8
  letters or more, so "Mesured" is Measured and "Instald" is Installed), or
  holding the choice's own words when no other choice's are there ("Measured -
  waiting on quote" is Measured; "Measured, not quoted yet" is neither). A
  score alone isn't enough on a short list: "Archived" scores 0.895 against
  "Arrived" (an alias of Received) and was offered as Received. `fuzzyRule:
  "similar"` on the field brings back 0.2's score-only rule; a ref keeps it by
  default and may ask for `fuzzyRule: "near"`. `isNearSpelling` and
  `editDistance` are exported.
- **Close spellings.** By default a fuzzy match is taken. With `fuzzy:
  "suggest"` on an enum or ref field (or `fuzzyColumns: "suggest"` on the
  target, for headings), it isn't: the value stays open, with the close match
  as a ready-made fix from code (`source: "code"`). While it waits it is never
  sent to the AI. Its explanation says what it is close to: "Its wording is
  close to one of the choices" for an enum, "A close spelling of a record you
  have" for a ref, "A close spelling of an existing name" for a heading
  (`CLOSE_SPELLING_WORDS`; put your own with `createIntake({ words: {
  closeSpelling: { ref: (field) => ... } } })`). A person accepts it
  (re-checked first, and rememberable) or rejects it. Rejecting it (0.3) takes
  the suggestion off and leaves the problem `open`, so a person can pick
  another choice or AI help may be asked; that spelling isn't offered again
  for the value (`context.declined`), and the AI is told a person rejected it.
- **Issue groups.** Every failure has a signature: (kind, column or field,
  normalized value). For a value of the wrong type, the "value" is its shape,
  so `12/31/2024` and `1/5/2024` are one problem. A thousand rows with the same
  unknown value are ONE issue group, ONE decision and at most ONE AI call.
  Kinds: `unmapped_column`, `unknown_column`, `missing_required`,
  `invalid_type`, `unknown_enum`, `unknown_ref`, `invariant_violation`,
  `duplicate_key`. Each group has deterministic guidance: "change it to one
  of: Gold, Silver, Bronze, in your file, then upload the corrections."
- **Invariants.** A row check (`scope: "row"`) runs only on rows whose own
  values passed. A batch check (`scope: "batch"`) sees every row and returns
  the groups that fail (a product whose variants name more than three
  options). A failing group keeps only its own rows out. A check offers no
  fix by default: it keeps its guidance and is never sent to the AI. A target
  that knows a fix names it in the check's `fixTransforms` (and a field may
  narrow its own list with `fixTransforms`); `flip_sign` is on no default
  list.
- **Go in together.** `commitTogether: "product"` (or `{ field, noun }`)
  makes rows sharing that field's value one unit. When one row of a group is
  blocked, the others are held: no issue of their own, `heldBy` naming the
  lines they wait for, and `counts.held`. A commit, and a correction's
  commit, hands your writer whole groups only (`selectCommitRows`), and the
  fix list says on a held row: "Nothing to fix on this row; it waits for
  line 12 of the same product."
- **Tidied.** A field's own declared transforms (`trim`, `to_upper`) that
  change text are logged on the row (`cleanups`) and counted
  (`counts.tidied`). A close spelling is never a cleanup.
- **The AI, only on what failed.** `escalateIssues({ tenantId, uploadId,
  mayUseAi })` checks the upload again first (a rule learned on another
  upload, or a record you've added since, settles what it can for free), then
  takes the open groups the ladder couldn't settle. A warning (an extra column
  on an upload that's otherwise ready) goes only while something blocks. Missing
  values, duplicate keys, records with no candidates, checks with no declared
  fixes, amounts with real digits past the cents and close spellings waiting
  for a person never go: the AI has nothing to offer them (a close spelling a
  person rejected does go). The selection is
  pure (`escalationCandidates`, `escalationSamples`), so a recorded run asks
  exactly what the engine would. Each group the AI can help with gets one prompt,
  holding its closed list (the fields it may map to, the choices, the record
  ids, the transforms it may pick), the failing values and up to three rows.
  The model is asked for a one-sentence `explanation` with its pick and a
  `confidence` ("high", "medium" or "low"), both kept on the suggestion. A
  sample row carries the file's `line` (never the 0-based row index, which
  the model used to quote back as "row 7" for line 9); only a fix that names
  rows shows `row`. The rules tell the model never to write a row or line
  number in its words. The answer is read leniently (`readModelJson`: the first JSON object or
  array in the reply, so code fences and prose around it are fine), validated
  with zod, and checked against the list. An id, choice, field, transform or row
  that isn't on the list throws the whole answer away.
- **Telling the model what you know (0.3).** A choice's `description` goes
  with it as `means` ("Shades are up; not billed yet."). A field's
  `aiGuidance` (your rules for choosing: "Done, Complete, Finished:
  installed") goes with that field's problems as `howToChoose`, with a rule to
  follow it. `ai.context` is your own line at the end of the rules (what the
  business is, and that a person accepts every suggestion, so a best-fit pick
  is wanted). Each is clipped (`PROMPT_LIMITS`: 200 characters a meaning and
  6,000 in all, 20 rules of 300 characters, 2,000 characters of context), so
  the most they add to one prompt is about 14,500 characters. Without them a
  prompt is about 220 characters longer than 0.2's (the confidence and
  row-number rules).
- **Confidence floor.** `ai.minConfidence: "medium"` keeps any suggestion
  below it (or with no confidence: that counts as "low") from being offered:
  it is stored as `cannot_fix` with the group's own guidance and the reason,
  outcome `downgraded`. The confidence is in the `ai_call` event's detail.
- **Leave out.** A field with `offerLeaveOut: true` (an enum or ref) lets the
  AI answer `leave_out` for a value that says the thing isn't going ahead
  (cancelled, lost, declined). It is re-checked like any fix (the group's
  rows are left out of the sandbox), waits like any suggestion, and only a
  person's Accept excludes those rows (a `rows_excluded` event names the
  issue).
- **Re-verify.** (`verifyFix`, pure.) A fix that passes the list is applied in a sandbox: every
  row of the upload (so a batch check sees whole groups), every fix already
  accepted, and this one. Then the same checks run again. The fix is offered
  as applyable only if the group's problem is gone and no blocking problem
  appears that wasn't there before. Otherwise it becomes `cannot_fix`, with the
  checker's reason added to the "fix it in your file" words. A person's own
  fix (`acceptProposal` with `proposal`) goes through the same list and the
  same re-check. A transform has to work for every row of its group: that is
  what tells `MM/DD/YYYY` from `DD/MM/YYYY`, so one value no reading can parse
  keeps it out. Leave that row out (`excludeRows`) or fix it in the file, and
  the transform goes through.
- **Applyable or advisory.** `remap_column`, `map_value`, `transform` and
  `leave_out` can be applied once a person accepts them. `new_enum_value` and `new_field` are
  advisory: they would change your app's own data, so code never applies them.
  A person decides, and adds the choice in your app. An accepted `new_field`
  keeps the column with each row as an extra. `describeProposal` says what a
  proposal does in one plain sentence for a screen or the event log ("Run
  parse_date on Restock date in 1 row."), counted in words: "1 row" and
  "2 rows", never "row(s)" (0.2.1). A model's own "fix it in the file" words
  come without the row numbers it cited, there and in the fix list
  (`withoutRowNumbers`, exported for a screen that shows `explanation`; it
  leaves "line 2 of the address" alone and runs in linear time).
- **Remember.** `acceptProposal({ issueId, remember: true })` writes a rule for
  this company: a heading that is a field, or a value that is a choice. The
  next upload's ladder finds it before fuzzy and before any AI, so the same
  question is never paid for twice.
- **Commit.** `commitUpload` claims the upload with one `UPDATE … WHERE status
  IN ('ready', 'needs_review', 'partially_committed') RETURNING`. A second
  commit (or a correction) arriving at the same time gets `STATUS_CONFLICT`.
  With `commitMode: "partial"`, ready rows go to your writer and blocked rows
  become **deferred**: they stay in the holding cell, and the upload is
  `partially_committed`. With `"atomic"`, any blocking issue refuses the whole
  commit with `BATCH_BLOCKED`, listing the groups in the way. If your writer
  throws, nothing is marked imported, and the upload goes back to the status
  it had. A claim ("checking" or "committing") whose process died is taken
  over by the next request once it's older than `claimTimeoutMs` (default 15
  minutes): it goes to `needs_review`, or `partially_committed` when rows are
  already in, and a `claim_released` event says so.
- **Fix it at the source.** `exportDeferredCsv` gives back every waiting row
  as it was uploaded, plus `_row`, `_issues` and `_how_to_fix` columns. The
  person fixes their file (or that export) and sends it to
  `reuploadCorrections`. The file is built by `buildDeferredCsv`, which a
  build script can call to write the same file. A cell the export guarded against spreadsheet
  formulas (a leading `'`) comes back as it was. Rows are matched by `_row`
  when the export's line still agrees with its key, or its key was empty or was
  the thing corrected; otherwise by `rowKey` (worked out the same way as the
  upload's), and the waiting rows' cells are replaced. Then the ladder and the
  checks run again and the AI runs only on what still fails (when allowed). On
  an upload with rows already in, the rows this file made ready are committed;
  a correction never starts an import on its own. A line naming an
  already-imported row is left alone and reported.
- **Structured errors.** Every refusal is an `IntakeError` with a `type`
  (`BATCH_BLOCKED`, `STATUS_CONFLICT`, `AI_BUDGET_EXCEEDED`, `TARGET_UNKNOWN`,
  `NOT_FOUND`, `PARSE_FAILED`, `FILE_TOO_LARGE`, `INVALID_PROPOSAL`,
  `COMMIT_FAILED`, `INVALID_INPUT`), a message a person can act on, and its
  details. `parseIntakeError` reads it back from the error, its JSON, or the
  handler's `{ error: … }` body.

## Cost controls

- **Fail closed, twice.** Nothing is sent unless `mayUseAi` is literally
  `true` for this call AND the engine has a provider. The handler asks the
  host's `ai.mayUseAi(tenantId, req)` on every request, and a throw counts as
  no.
- **One call per problem, not per row** (the signatures above). A learned rule
  means zero calls the next time.
- **A budget per upload.** `maxCalls` (default 25) is claimed in the database
  one call at a time (`ai_calls < maxCalls`), corrections included. Once it's
  spent, escalation is refused with `AI_BUDGET_EXCEEDED` and no call is made.
- **Bounded fan-out.** At most `maxConcurrency` calls at once (default 4),
  each abandoned at `timeoutMs` (default 20 seconds; the provider's `signal`
  aborts then), with `maxTokens` (default 400) of output and three sample
  rows. The two tools behind this, `settleWithLimit` and `withDeadline`
  (which rejects with `DeadlineError`), are exported too.
- **Every call is metered** into `intake_event`: tokens in and out from the
  provider's own counts, milliseconds, the issue group, the model, the outcome,
  and the cost in micros when you pass `rates`. `recordUsage` hears each call
  too, if you want it in `ai_usage`.

## Plugging in a model

The provider is one method, `complete`. Build it only where your app may call a
model: @adminigloo/ai's `mayCallModels()` is true only inside the running app,
never in a script, a test or an eval.

```ts
import Anthropic from "@anthropic-ai/sdk";
import { mayCallModels } from "@adminigloo/ai";
import type { IntakeAiProvider } from "@adminigloo/intake";

export function intakeProvider(): IntakeAiProvider | null {
  if (!mayCallModels()) return null;
  const client = new Anthropic(); // your key, from your host's environment
  return {
    model: "claude-haiku-4-5",
    async complete({ system, user }, { maxTokens, signal }) {
      const res = await client.messages.create(
        { model: "claude-haiku-4-5", max_tokens: maxTokens, temperature: 0, system, messages: [{ role: "user", content: user }] },
        { signal },
      );
      const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
      return { text, usage: { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens } };
    },
  };
}
```

Tests use a fake provider (`src/__tests__/fixtures.ts`). This package's tests
never call a real model.

## Mounting the handler

```ts
import { createIntakeHandlers } from "@adminigloo/intake";
import { productStock } from "./imports";

const provider = intakeProvider();
const { handle } = createIntakeHandlers({
  db,
  targets: [productStock],
  resolveTenant: (req) => companyIdFromPath(req), // or tenantId: "primary"
  authorize: (req, permission, tenantId) => can(req, permission, tenantId),
  ...(provider ? { ai: { provider, mayUseAi: (tenantId) => companyAiOn(tenantId), rates } } : {}),
});
export const GET = handle;
export const POST = handle;
```

Routes are data (`INTAKE_ADMIN_ROUTES`), all under `v1/admin/`: targets,
uploads (list, create, get, issues, rows, escalate, commit, corrections,
exclude, recheck, `deferred.csv`), issues (accept, reject, source-fix) and
rules (list, remove). Each asks one of four keys (`intakePermissions`):
`intake.upload`, `intake.review`, `intake.commit` and `intake.rules.manage`.
Accepting with `remember: true` also needs `intake.rules.manage`. Corrections
import the newly ready rows only for a caller who also has `intake.commit`,
and ask the AI only for one who also has `intake.review`. POSTs from another
site are refused. There's no tRPC dependency.

## The tables

`intake_upload` (one file and its status), `intake_row` (raw cells, checked
values, extras, status), `intake_column_map` (which field each heading is, how
it was matched, how sure), `intake_issue` (one row per issue group, with its
proposal and the fix that was accepted), `intake_rule` (what a company taught
it; unique per company, target, kind, field and value) and `intake_event` (the
audit trail and the AI metering). Every table has a plain `tenant_id`, and
every query filters on it. `forgetTenant(db, tenantId)` removes one company's
rows from all six.

## Not yet (0.3)

- **XLSX isn't read on the server.** Parse it in the browser with the library
  you already use and send the cells (`table: { headers, rows }`).
- **Not wired into create-app.** No generated pages and no route in a new
  project. That wiring also adds the routes to a companies project's isolation
  proof and `forgetTenant` to "delete a company". Until then it's listed as
  "not yet" in docs/per-company-coverage.md.
- **No `./anthropic` entry.** The provider is yours (see above), so the
  package ships no SDK.
- **No screens.** The handler and the route table are ready for them.
- **Whole uploads are held in memory** while they're checked (20,000 rows by
  default, `maxRows`). Bigger files should be split.
- **Ref fixes stay within the candidates.** A person's fix for a record can
  only pick from the candidates `resolveRef` returned for that value.
- **No undo of a commit.** Rejecting an accepted fix undoes the fix, not rows
  already handed to your writer.
- **The AI's own words are model-written.** A `cannot_fix` answer's
  instructions and any `explanation` (2,000 characters at most) can echo what
  was in the file. `describeProposal` and the fix list take the row numbers
  out; a stored `explanation` is kept as the model wrote it (run it through
  `withoutRowNumbers` to show it). Show them as plain text, never as HTML or a
  link.
- **An accepted leave_out has no undo of its own.** The rows are excluded
  and the problem is resolved; a corrected file can't bring them back.
- **Money is two decimal places.** Extra decimals are read only when they
  are all zeros; anything else is refused rather than rounded, and isn't
  sent to the AI (no built-in transform rounds).
- **Learned rules are column and value names only.** An accepted transform
  or new field isn't remembered for the next upload yet.
- **A held row has no undo of its own.** It waits for the row holding it;
  leave that row out (`excludeRows`) or fix it in the file.
