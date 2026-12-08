# Feedback: the rest of Ask Lou's fixes, in the igloo packages

Branch `feat/feedback-from-ask-lou`, based on `origin/main` 138a68a (feedback 0.13.0, feedback-widget 0.5.1). Source: Ask Lou's `fix/submit-feedback-broken` (cb11e5b6, "Fix Submit Feedback screenshots and hangs; browser errors on tickets") and the ticket-to-server-error linking on Ask Lou's `dev`.

Releases: **@adminigloo/feedback 0.14.0** and **@adminigloo/feedback-widget 0.6.0** (minor, additions only), and **@adminigloo/create-app** (patch) pinning both, as the repo's release rule requires (`versions.test.ts`). See the three changesets in `.changeset/`.

## Bad news first

- **The widget's Text tool did not work in Chromium in 0.5.1 or earlier.** A click with it opened a text label and closed it in the same click: the browser's own mousedown default moved focus to the dialog after the label had focused itself, and an empty label closes on blur. Unit tests in happy-dom never saw it. Proved by `e2e/tests/feedback-ask-lou-0.6.spec.ts`, which fails with the fix removed. Fixed in 0.6.0. Other browsers were not checked.
- **A checkbox the person ticked came out unticked in screenshots**: the copy showed the state the page loaded with. Same spec, same proof (with the fix removed, the ticked box drew 0 dark pixels). Fixed in 0.6.0, for unticking and radio buttons too.
- **10 `e2e/tests/feedback-board.spec.ts` specs fail, and the same 10 fail on `origin/main`** (the whole spec re-run against 138a68a's `packages/feedback/src`: 10 failed, 51 passed, the same names; e.g. one waits for a "Note as Dallin" textbox the panel no longer has). Not caused by this branch, not fixed here.

## What each item became

| # | Item | Result |
| --- | --- | --- |
| 1 | Never refuse a report for long browser errors or click trails | **Done.** feedback: `browser-errors.ts` trims before validation (the submit schema's preprocess step) and again in `createTicket`. Message 500, the stack's first whole lines up to 1,000, source 300, lone surrogates repaired, the 20 newest kept newest first, the 50 latest clicks (each up to 500), page address 2,000 / path 500, malformed rows dropped, tRPC request details left out. Widget clips on capture to the same limits (trail addresses to 200, so a pre-0.14 platform still accepts them). |
| 2 | Browser errors as a readable list on the ticket | **Done.** `BrowserErrorList` (exported from `./board`): newest first, time to the second, plain labels, message, request id, source line and stack folded. `TicketErrorView` gains `stack`, `timestamp`, `id`, `requestId`. |
| 3 | Escape in a text label; marks mid-drawing; each mark reported; click trail capture phase; checkbox/radio/select state | **Done.** Escape in a text label already cancelled only the label in 0.5.1 (unit test) but the Text tool itself was broken in Chromium (see above); both now proved in a real browser. A shape mid-drag or a typed-in label counts as unsaved. Each mark was already reported from the committed list (no "one behind" bug in the igloo); tests added. Click trail capture phase and `<select>` were already in 0.5.0. Checkbox/radio state is new (`applyCheckedFix`). |
| 4 | console.error (clean-room) and failed requests | **Done.** `consoleCapture.ts` is new code (see Authorship). Failed requests were already recorded since 0.3 (status 400 or more, or no answer — kept at 400, not narrowed to 500, so 401/403/422 failures still reach the report); they now keep their `x-request-id`. New `recordFailedRequest` / `requestIdFromError` for failures the watch can't see. Shown on the ticket via item 2. |
| 5 | Hang safety | **Mostly already in 0.5.0** (12-second limit, Escape cancels, capturing badge). New: the PAGE shot is also taken before the window opens (0.5 opened the window first, so blur-reactions on the page were photographed). |
| 6 | Ticket ↔ server-error linking (optional) | **Done.** `findServerErrors` adapter on `createFeedbackAdminHandlers`; `linkServerErrors` picks request-id matches first, else the 15 minutes before the report (plus a minute after). Shown as "Server errors" on the panel. Nothing stored; a failing or slow (>4 s) lookup costs only that section. |

## Consumer action

None required. Optional:

- Pass `findServerErrors` to `createFeedbackAdminHandlers` (README has an example over @adminigloo/observability's `error_log`).
- Call `recordFailedRequest` from a tRPC link or query client `onError`.
- A screen of your own that reads `recentErrors` should sort by `timestamp`: they are stored newest first from 0.14.
- create-app's pins are already moved to feedback 0.14.0 / feedback-widget 0.6.0 on this branch (with its changeset), so generated projects get both once released. Wiring `findServerErrors` into generated projects (over observability's `error_log`) is a create-app follow-up, not done here.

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

## Verification (2026-12-07)

- `pnpm build` (root): exit 0. `pnpm typecheck` (root): exit 0, 0 `error TS`.
- `pnpm test` (root, `pnpm -r test`, which stops at the first failing package): create-app first failed its release-consistency checks (`versions.test.ts`: the pins must admit the versions the changesets publish, and create-app must ship in the same release) — fixed on this branch by moving the pins, adding the create-app changeset and widening `feedback-epics.test.ts` from "the 0.13 line" to "0.13 or later". The run after that: 20 packages passed (create-app 2,337 tests), then `booking`'s two wall-clock assertions failed under parallel load (`feed-budget.test.ts`: 120 ms against a 100 ms budget; booking is untouched here, and the file passes on its own). The 27 packages after it, run one at a time as CI does (`pnpm -r --no-bail --workspace-concurrency=1 … test`, booking included): all pass, 0 failed. There is no `lint` or `break-check` script in the root package.json.
- `packages/feedback`: 264 tests pass (237 before), `tsc --noEmit` clean.
- `packages/feedback-widget`: 104 tests pass (67 before), `tsc --noEmit` clean.
- Real browser (Chromium, Playwright, `cd e2e && node bundle.mjs && npx playwright test tests/feedback`): 112 passed, 10 failed — the same 10 `feedback-board.spec.ts` specs that fail on 138a68a. Every widget spec passes, including the new `feedback-ask-lou-0.6.spec.ts` (checkbox state; Escape in a text label); each of its two specs fails with its fix removed.
