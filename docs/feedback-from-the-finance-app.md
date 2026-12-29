# Feedback: the rest of Ask Lou's fixes, in the igloo packages

Branch `feat/feedback-from-ask-lou`, based on `origin/main` 138a68a (feedback 0.13.0, feedback-widget 0.5.1). Source: Ask Lou's `fix/submit-feedback-broken` (cb11e5b6, "Fix Submit Feedback screenshots and hangs; browser errors on tickets") and the ticket-to-server-error linking on Ask Lou's `dev`.

Releases: **@adminigloo/feedback 0.14.0** and **@adminigloo/feedback-widget 0.6.0** (minor, additions only), and **@adminigloo/create-app** (patch) pinning both, as the repo's release rule requires (`versions.test.ts`). See the three changesets in `.changeset/`.

## Bad news first

- **The widget's Text tool did not work in Chromium in 0.5.1 or earlier.** A click with it opened a text label and closed it in the same click: the browser's own mousedown default moved focus to the dialog after the label had focused itself, and an empty label closes on blur. Unit tests in happy-dom never saw it. Proved by `e2e/tests/feedback-ask-lou-0.6.spec.ts`, which fails with the fix removed. Fixed in 0.6.0. Other browsers were not checked.
- **A checkbox the person ticked came out unticked in screenshots**: the copy showed the state the page loaded with. Same spec, same proof (with the fix removed, the ticked box drew 0 dark pixels). Fixed in 0.6.0, for unticking and radio buttons too.
- **A review of this branch found that its first version broke two of its own promises** (all fixed below, each with a test that fails on the code before the fix):
  - One public report with a browser error of kind `__proto__` crashed the staff ticket panel every time that ticket was opened.
  - A NUL character anywhere in a report's captured context lost the report. Through the intake it was refused with "Type it again without it", which the person can't do for what their browser captured. Through `createTicket` the insert failed.
  - A server error lookup that failed or timed out showed "None found in the server's error log": a false all-clear in a monitoring tool.
  - The README's `findServerErrors` example ignored the company. On a company's board it would have shown every company's server errors from those 15 minutes to anyone with `feedback.view`.
- **observability's `error_log` can't link a ticket exactly.** It keeps one row per error and overwrites the request id, company and message with each new occurrence. An error that happened again after the report is now found "Around the time", not "Same request". On a company's board, an error another company hit since is missing. Documented in the feedback README. Exact links need a log with a row per occurrence.
- **10 `e2e/tests/feedback-board.spec.ts` specs fail, and the same 10 fail on `origin/main`** (the whole spec re-run against 138a68a's `packages/feedback/src`: 10 failed, 51 passed, the same names; e.g. one waits for a "Note as Dallin" textbox the panel no longer has). Not caused by this branch, not fixed here.

## What each item became

| # | Item | Result |
| --- | --- | --- |
| 1 | Never refuse a report for long browser errors or click trails | **Done.** feedback: `browser-errors.ts` trims before validation (the submit schema's preprocess step) and again in `createTicket` (ties kept, so trimming twice changes nothing). Message 500, the stack's first whole lines up to 1,000, source 300, lone surrogates and NUL characters become U+FFFD, the 20 newest kept newest first, the 50 latest clicks (each up to 500), page address 2,000 / path 500, malformed rows dropped, tRPC request details left out (0.6's format and the raw one older widgets send). The intake refuses a NUL only when it is in what the person wrote. Widget clips on capture to the same limits (trail addresses to 200, so a pre-0.14 platform still accepts them) and repairs NUL too. |
| 2 | Browser errors as a readable list on the ticket | **Done.** `BrowserErrorList` (exported from `./board`): newest first, time to the second, plain labels, message, request id, source line and stack folded. `TicketErrorView` gains `stack`, `timestamp`, `id`, `requestId`. |
| 3 | Escape in a text label; marks mid-drawing; each mark reported; click trail capture phase; checkbox/radio/select state | **Done.** Escape in a text label already cancelled only the label in 0.5.1 (unit test) but the Text tool itself was broken in Chromium (see above); both now proved in a real browser. A shape mid-drag or a typed-in label counts as unsaved. Each mark was already reported from the committed list (no "one behind" bug in the igloo); tests added. Click trail capture phase and `<select>` were already in 0.5.0. Checkbox/radio state is new (`applyCheckedFix`). |
| 4 | console.error (clean-room) and failed requests | **Done.** `consoleCapture.ts` is new code (see Authorship). Failed requests were already recorded since 0.3 (status 400 or more, or no answer — kept at 400, not narrowed to 500, so 401/403/422 failures still reach the report); they now keep their `x-request-id`. New `recordFailedRequest` / `requestIdFromError` for failures the watch can't see. Shown on the ticket via item 2. |
| 5 | Hang safety | **Mostly already in 0.5.0** (12-second limit, Escape cancels, capturing badge). New: the PAGE shot is also taken before the window opens (0.5 opened the window first, so blur-reactions on the page were photographed). |
| 6 | Ticket ↔ server-error linking (optional) | **Done.** `findServerErrors` adapter on `createFeedbackAdminHandlers`; `linkServerErrors` picks request-id matches first, else the 15 minutes before the report (plus a minute after), with a one-row-per-error log's rows matched by their life overlapping the window (`firstSeenAt`). Each id once, at most 10. Served by its own route (`GET v1/admin/tickets/{id}/server-errors`), which the panel loads after the ticket, so a slow log never holds the ticket up. A failing, non-list or slow (>4 s) lookup answers `unavailable` and the panel says "Couldn't reach the server's error log". Nothing stored. |

## Consumer action

None required. Optional:

- Pass `findServerErrors` to `createFeedbackAdminHandlers` (README has an example over @adminigloo/observability's `error_log`, filtered by the board's company; read its limits first).
- Call `recordFailedRequest` from a tRPC link or query client `onError`.
- A screen of your own that reads `recentErrors` should sort by `timestamp`: they are stored newest first from 0.14.
- create-app's pins are already moved to feedback 0.14.0 / feedback-widget 0.6.0 on this branch (with its changeset), so generated projects get both once released. Wiring `findServerErrors` into generated projects (over observability's `error_log`) is a create-app follow-up, not done here.

## Review fixes (2026-12-07)

A reviewer found 11 problems in this branch. All 11 were real, and each is fixed with a test that fails on the code before the fix (checked by putting the old file back and running the new test), except where noted.

| # | Finding | Result | Commit |
| --- | --- | --- | --- |
| 1 | A browser error of kind `__proto__` crashed the ticket panel (label looked up on a plain object) | **Fixed.** Labels and tones are Maps. Test renders `__proto__`, `constructor`, `toString`, `hasOwnProperty`, `valueOf` after `trimBrowserErrors`. Red before: "Objects are not valid as a React child". | d92cd33 |
| 2 | A NUL lost the report | **Fixed, wider than reported.** Through the real intake the report was refused outright (400, "Type it again without it") before reaching the database: `readBody` refused any NUL in the body. Now `wellFormed` (server and widget) turns NUL into U+FFFD, clientMetadata's browser, os and session id are repaired too, `createTicket` runs the same trim, and the intake refuses only a NUL left in the person's own words. PGlite tests file reports with NUL in an error, the click trail and the page details, through the intake and through `createTicket`. | 7481bc6, c29f56c |
| 3 | A failed or slow lookup said "None found" | **Fixed.** Answers `{ serverErrors: null, unavailable: true }` and the panel says "Couldn't reach the server's error log". A non-list answer counts as a failure. Tests cover throw, timeout (fake timers: nothing at 3,999 ms, unavailable at 4,000 ms), non-list, empty list, and the panel's three states. | 4e21ab2 |
| 4 | README example leaked other companies' errors | **Fixed.** The example filters by `tenantId` (the platform board `*` sees all), links the error page only on the platform board, and the README says what is unsafe and why. Proved with a scratch test (deleted, not committed) that ran the README's function as written against a PGlite `error_log` filled by observability's own reporter: same request found for A; B's board sees none of A's errors; after A's error recurred a day later it is found by time with its first-seen date; the platform board links it; after B hits the same bug, A's board shows none and B's shows it by request id. `tsc` type-checked the example against observability's real table. | 50adc85 |
| 5 | A recurring error in `error_log` was missed | **Fixed in the package, limit documented.** `ServerErrorRecord.firstSeenAt`: a row whose life overlaps the window matches by time; the panel shows "First seen …". A request-id match after a recurrence can't be recovered from a one-row-per-error log; that is said plainly in the README. | 0eadb76 |
| 6 | The lookup held up the ticket panel up to 4 s | **Fixed.** New route `ticket-server-errors` (`feedback.view`, in `FEEDBACK_ADMIN_ROUTES`, so isolation proofs drive it); the ticket route only says `serverErrorLog: true`; the panel loads the section on its own and an edit's re-read never asks the log. Test: a never-answering log doesn't delay the ticket route. | 4e21ab2 |
| 7 | Old widgets' tRPC logs weren't redacted | **Fixed.** The path may follow a `%c`; the kept text drops its `%c`s. Test covers 0.6's format and 0.5's raw format, up and down. | c0b9f23 |
| 8 | Same-millisecond errors stored oldest first | **Fixed.** `trimBrowserErrors(list, { ties: "keep-order" })` for a list already stored; `createTicket` uses it. Tests: trimming twice changes nothing, and a filed ticket stores them newest first. | c0b9f23 |
| 9 | Text tool dropped a typed label when placing another | **Fixed.** The open label is committed before the new one opens, once (a late blur can't add it twice). Test: type, place a second label, one Undo removes the one mark. | 3841fd5 |
| 10 | Previewing a big typed array was slow | **Fixed for typed arrays, buffers, Maps and Sets; the `for…in` part skipped.** `Uint8Array(5,000,000)`: 422 ms before, 0.3 ms after (Node, scratch measurement). Maps and Sets used to preview as `{}`; now their size and first entries. Not changed: plain objects keep `Object.keys`, because V8 collects every key before a `for…in`'s first turn too (1,000,000 keys: 223 ms vs 192 ms), and `Object.keys` gives the "… N more" count. | fd8579b |
| 11 | `/\evil.com` linked; duplicate ids | **Fixed.** `safeErrorHref` refuses `//`, `/\` and any control character (a browser drops a tab: `/<tab>/x` is `//x`); the board uses the same check. `linkServerErrors` shows each id once; both lists key rows by position so repeated ids can't clash. | 0eadb76 |

None of these fixes read or copied Ask Lou code: each is new code written in the igloo from the reviewer's description.

## Authorship checks

The rule: copy only code whose git author is dallin-humphrey; anything by BenAnderson81, Delan Allen or GenAnderson is rebuilt clean-room from the idea. Checked 2026-12-07 with `git log --format=%an --follow` and `git blame --line-porcelain` on `fix/submit-feedback-broken` in `C:/Users/dalli/ask-lou`.

| Ask Lou source | Authors (blame lines) | Used how | Igloo file |
| --- | --- | --- | --- |
| `src/server/services/bugReport/browserErrors.ts` | dallin-humphrey 125/125; one commit (cb11e5b6) | Ported and adapted (untrusted input, 20 kept, `requestId`) | `packages/feedback/src/browser-errors.ts` |
| `src/app/admin/support/components/BrowserErrorList.tsx` | dallin-humphrey 76/76; one commit (cb11e5b6) | Design ported onto the board's tokens | `packages/feedback/src/browser-error-list.tsx` |
| `src/components/bugReport/hooks/useFailedRequestRegistry.ts` | dallin-humphrey 74/74 | Ported and adapted (module-level ring, 30 minutes, `extractRequestIdFromError` → `requestIdFromError`) | `packages/feedback-widget/src/failedRequests.ts` |
| `src/server/api/routers/customerBugReport.ts` lines 403-474 (error linking) | dallin-humphrey 72/72 | Rule only (request id first, else 15 minutes), rebuilt as an adapter; no code copied | `packages/feedback/src/server-errors.ts` |
| `src/components/bugReport/hooks/useSessionRecorder.ts` lines 532-568 (console.error interceptor) | **BenAnderson81 37/37** | **Not copied.** The igloo's own interceptor (from 0b15700) matched these lines almost exactly, so it was deleted and replaced by new code with a different design (log first, format directives, bounded preview, self-guard) | `packages/feedback-widget/src/consoleCapture.ts` |
| `src/components/bugReport/AnnotationCanvas.tsx` | dallin-humphrey 374, BenAnderson81 20 | Idea only ("reports each mark"); no code copied | tests in `AnnotationStage.test.tsx` |
| `src/components/bugReport/BugReportModal.tsx` | dallin-humphrey 417, Delan Allen 109, BenAnderson81 12 | Ideas only (marks mid-drawing are unsaved; Escape belongs to the text box); no code copied | `useAnnotationCanvas.ts`, `AnnotationStage.tsx` |
| `src/server/services/bugReport/screenshotService.ts` | dallin-humphrey 627/627 | Idea only (keep checkbox/radio state); the igloo's capture library needs its own fix | `applyCheckedFix` in `screenshot.ts` |
| `Modal.tsx`, `directAlertEmail.ts`, `errorLogging.ts` | Ben / Delan Allen / GenAnderson | Not used | — |

Every igloo file this branch edits was, before it, authored by dallin-humphrey only (`git log --format=%an 138a68a -- <file>`). Riddler Go's copy (`C:/Users/dalli/rg49/49.d-feedback`) was not read or used.

## Verification (2026-12-07, after the review fixes)

- `pnpm install --frozen-lockfile`: lockfile up to date.
- `pnpm build` (root): exit 0. `pnpm typecheck` (root): exit 0, 0 `error TS`.
- `pnpm -r --no-bail --workspace-concurrency=1 test` (every package, one at a time, as CI runs it): exit 0. 46 packages, 10,005 tests, 0 failed. `packages/feedback` 283 (264 before the review fixes), `packages/feedback-widget` 109 (104), `packages/create-app` 2,337.
- Each new test was also run against the code before its fix and failed there (see "Review fixes"). With the old ticket route, "a slow error log never holds up the ticket" took 4,023 ms and failed.
- There is no `lint` or `break-check` script in the root package.json. break-check runs only in CI, on a pull request. As a local stand-in, the `.d.ts` files of both packages were emitted for `origin/main` and for this branch and diffed. Every change is an addition except one: `submitPayloadSchema`'s `clientMetadata`, `clickTrail` and `recentErrors` became `ZodPreprocess` (they were `ZodObject` / `ZodArray`). That came from the trimming commit (cb21896), not the review fixes. Code reading `submitPayloadSchema.shape.clientMetadata.shape` would no longer compile; none is known in the igloo, Stonelight or Riddler Go. break-check may flag it on the PR. Acknowledging it in `break-check.config.json` is a reviewer's call, so it is not done here.
- Real browser (Chromium, Playwright, `cd e2e && node bundle.mjs && npx playwright test tests/feedback`; the specs route requests in the browser and open no local port): 112 passed, 10 failed. The 10 are all in `feedback-board.spec.ts`. Re-checked today against `origin/main`'s `packages/feedback/src`: the same spec gave 10 failed, 51 passed, and the failing names are identical (`diff` of the two lists). Every widget spec passes, including `feedback-ask-lou-0.6.spec.ts` (the Text tool and Escape in a label) after the Text tool change.
- The README's `findServerErrors` example was run as written against a PGlite `error_log` filled by observability's own reporter, and type-checked against observability's table (a scratch test, deleted; see "Review fixes", item 4).
