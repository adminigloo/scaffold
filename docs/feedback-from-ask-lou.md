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


# Round three: Whole page, failure reports, grouped errors (feedback 0.15.0, widget 0.7.0)

Branch `feat/feedback-ask-lou-round-three`, based on `origin/main` 15467ed (feedback 0.14.0, feedback-widget 0.6.0). Source: Ask Lou's non-merge commits 2b61bf77 ("Whole page screenshot, grouped browser errors, retention rows"), 939978cd ("Feedback guards: failure reports, layer test, browser test"), 496fab47 ("Customer ticket page: show the picture, hide the triage header") and c57b6411 ("Review fixes: lazy images restored, one linked-error helper, UTC test"). cb11e5b6 was round two (#10) and was not redone.

Releases: **@adminigloo/feedback 0.15.0** and **@adminigloo/feedback-widget 0.7.0** (minor), and **@adminigloo/create-app** (patch) pinning both, as `versions.test.ts` requires. See the three changesets in `.changeset/`.

## Bad news first

- **In 0.6.0, every screenshot of a page with a lazy image below the fold waited the full 3 seconds.** The capture library waits for every image that hasn't loaded, up to its time limit, and a `loading="lazy"` image out of sight never loads by itself. Measured in Chromium (a scratch spec, deleted): one such image, 3,026 ms per capture with the 0.6.0 behaviour, 23 ms now. Fixed in 0.7.0 (item 6).
- **A failed screenshot left no trace in the igloo either.** Ask Lou's Submit Feedback took no screenshots for three months before anyone noticed; the igloo's widget had the same blind spot. Fixed (item 3), but the report reaches a host's error log only once the host is on feedback 0.15 and passes `onError` (create-app projects do).
- **Not verified against a real cross-site server**: the failure report is a `keepalive` request with the website key header, so a cross-site platform needs a CORS preflight. The e2e specs route requests inside the browser, which never runs a real preflight. If a browser refuses a keepalive request that needs one, the widget now sends it again as a plain request (unit-tested); only the "person left the page at once" case is lost then.
- **Not verified on a really big page.** The e2e specs prove banding with 8,000 elements (two bands, nothing lost at the seam). Ask Lou's trial balance (37,000 elements, about 45 seconds) was not reproduced here. A whole page can be up to 24 million pixels, and the annotate step holds it in two canvases of that size (about 200 MB): on a low-memory device that could cost the tab. Same as Ask Lou.
- **Chromium only.** Firefox and Safari were not run.
- **The 10 `e2e/tests/feedback-board.spec.ts` failures from round two are still there** (see Verification): not caused by this branch, not fixed here.

## What each item became

| # | Item | Result |
| --- | --- | --- |
| 1 | Whole page | **Done, on the widget's own architecture.** `captureWholePage` in `screenshot.ts`: `findWholePageTarget` (the window when the document scrolls, else `pickMainScroller`, the scrolling box covering most of the screen and at least 15% of it; the widget's own window never counts), `wholePageScale` (the pixel ratio up to 2, capped at 24 million pixels and 16,384 on a side), `wholePageBands` (about 6,000 elements a band, stacked onto one canvas), `expandScrollClone` (undoes the library's scroll move on the copy) and `shrinkCopy` (full size inside the SVG, scaled to the picture, a band moved up). No overlay stitching: every fixed or top-layer layer (a modal and its backdrop, a menu, a toast) is left out instead, found with the same `collectLayers` the screen picture uses; sticky elements stay, since an unscrolled copy already places them. Outside a band, an element is kept as an empty box of its own size, so nothing moves. Taken after the window opens (`startWholePage` in `FeedbackContext.tsx`), 90-second limit, aborted on close, on reopen, on unmount and when the person continues with the screen picture; not below 768 px. Tabs `ScreenshotViewTabs.tsx` (the tabs pattern: arrows, Home/End, roving tab stop, a labelled tab panel), "Taking the whole page…", "This page fits on the screen…". One stage at a time (keyed by the picture): each picture's marks are kept by the window while the other shows, and its stage starts from them when it comes back (`initialMarks`, `onAnnotationsChange` on `AnnotationStage`). A first version kept both stages mounted with one hidden; round two's own spec (`feedback-ask-lou-0.6.spec.ts`), which finds the drawing layer by its class, broke on the hidden copy, and so would a host's test written the same way. `finishAnnotating(annotated, view)` decides the sent picture; `submit` uploads only it (and its marked copy) and sends `clientMetadata.screenshotView`. Platform: `screenshotView` in the submit schema, kept only beside a picture, and a "Whole page" badge with a scrolling box on the ticket panel. |
| 2 | Upload budget | **Done.** `encodeJpegWithinBudget` (quality, then 0.7, then shrink, at most four times) under `UPLOAD_MAX_DATA_URL_LENGTH` (a 4,000,000-byte file as a data URL; the platform refuses over 4 MiB): the screen picture (`captureScreenshot`, `stitchOverlays`), the whole page and the marked-up copy (`renderAnnotated`). |
| 3 | Capture failure reports | **Done.** Widget: `captureFailures.ts` (`captureFailureReport`, `reportableErrorName`), `FeedbackTransport.reportCaptureFailure` (fire and forget, `keepalive`, plain resend if refused). Reported: the screen picture failing, timing out or coming back empty (`EmptyScreenshot`), and the whole page failing or coming back empty; never Escape, never the whole page's own time limit. Platform: `POST v1/capture-failure` (`capture-failures.ts`, `handlers.ts`): Content-Length over 2,000 refused before the body is read (413; and after, for a body that didn't say), `captureFailureSchema` (picture, reason, pathname ≤ 500, durationMs integer 0 to 10 minutes, errorName `^[\w$.]*$` ≤ 60), `identify` like every public route (website key, or the company's address), `throttle("capture-failure")` with its own counts in `FEEDBACK_INTAKE_LIMITS` (20/hour per visitor and board, 60/hour per visitor, 200/day for a keyless page; a host's older limits fall back to these), `pageOf` (route words only: ids and non-words to `[id]`, the segment after a `SECRET_PATH_WORDS` word to `[token]`, query and hash dropped; `secretPathWords` option), then a `FeedbackCaptureFailure` (message = the summary sentence, `summary` = the fields) to the same `onError` the intake already reports its errors through (route `"capture-failure"`, the caller's company). 204, CORS. In `FEEDBACK_PUBLIC_ROUTES`. |
| 4 | Grouped browser errors | **Done.** `trimBrowserErrors` groups by kind, message (after the tRPC rule and the 500 cut), source, line, column and **request id** (a difference from Ask Lou, which keeps request ids elsewhere: here two failed requests with different ids stay apart so each still links to its server error). The newest occurrence with `count` and `firstTimestamp`, set only above one; idempotent (a stored count is summed back in, bounded to `BROWSER_ERROR_COUNT_MAX`); the 20 newest groups. Submit schema keeps both fields. `BrowserErrorList` shows "×N" with a tooltip and a screen-reader sentence ("Happened 3 times, first at …"). |
| 5 | Request-log redaction | **Checked, and changed.** #10's `REQUEST_LOG` already matched the real css-mode line (`%c << mutation #3 %cpath%c %O` followed by its styles and inputs), the widget-0.6 form with directives applied, and the plain form; new tests pin all three against what tRPC writes. Changed: the request number is dropped (`<< mutation budget.saveLine (request details left out)`) so repeats group, as Ask Lou's fix does. New: the widget applies the same rule when it records a `console.error` (`withoutRequestDetails` in `recorder.ts`), so the inputs never leave the browser even for a platform before 0.14. |
| 6 | Lazy images | **Done.** `askForLazyImages` makes not-yet-loaded `loading="lazy"` images eager for the copy and returns the put-back (each image's own `loading`, as written), run in a `finally` by both captures: after the copy, on a cancel (the race rejects at once) and on a failure. Unit tests in happy-dom for all three; the timing above in Chromium. |
| 7 | The rest of the four commits | See below. |

### Item 7: the rest, ported or not

| Ask Lou change | Decision |
| --- | --- |
| `AnnotationCanvas` `fit="width"` (a whole page fits by width and scrolls) | Nothing to port: the widget's stage already fits by width and scrolls in a box of at most 55vh. |
| "Edit Annotations" goes back to the sent picture (`backToMarkup`) | Not ported: the widget has no way back from the words to the picture. |
| Recorder-side tRPC redaction (`useSessionRecorder`) | Ported (item 5). |
| `feedbackWindowLayer.test.ts` (nothing above the window's `z-10000`) | Not ported: Ask Lou-specific (its own Tailwind z-indexes). The widget's window is a top-layer `<dialog>`, above every z-index by construction. |
| Cypress `submit-feedback.cy.ts` (the busiest pages, signed in) | Replaced by the Playwright specs below; there are no igloo pages to sign in to. |
| Customer ticket page shows the picture, hides the triage header (496fab47); `customerMessageContent` | Not ported: Ask Lou's own customer pages. The igloo's reporter thread ("My reports") shows no picture and no triage header. |
| `linkedErrorsBesidesPrimary` (c57b6411), error-log double logging, `logUnhandledTrpcError` | Not ported: Ask Lou's own error-log linking. The igloo's equivalent is `findServerErrors`. |
| `formatDates` changes, retention rows in Ask Lou's security docs | Not ported: Ask Lou's own. The capture-failure route stores nothing on the platform; it hands a summary to the host's log. |
| `isMobile` / `isChatOpen` in client metadata | Not ported: not part of the igloo's report. |

## Authorship checks

The rule: copy only code whose git author is dallin-humphrey; anything by BenAnderson81, Delan Allen or GenAnderson is rebuilt clean-room from the idea. Checked 2026-12-11 with `git --no-pager log --format=%an` (files) and `git --no-pager log -L` (functions and ranges) at c57b6411 in `C:/Users/dalli/ask-lou` (read-only).

| Ask Lou source | Authors | Used how | Igloo file |
| --- | --- | --- | --- |
| `screenshotService.ts`: `pickMainScroller`, `findWholePageTarget`, `wholePageScale`, `expandScrollClone`, `shrinkCopy`, `encodeJpegWithinBudget`, `wholePageBands`, `askForLazyImages`, `captureWholePage` | dallin-humphrey only (2b61bf77, c57b6411) | Ported and adapted: no `preparePage` (the widget's copy is filtered by the library instead), fixed layers left out, the widget's sandbox and redaction | `packages/feedback-widget/src/screenshot.ts` |
| `captureFailure.ts` (schema, `pageOf`, `reportableErrorName`, the summary) | dallin-humphrey only (939978cd) | Ported and adapted: the igloo's secret-link words and an option for a host's own, an Error subclass for `onError` | `packages/feedback/src/capture-failures.ts`, `packages/feedback-widget/src/captureFailures.ts` |
| `app/api/bug-report/capture-failure/route.ts`, `reportCaptureFailure.ts` | dallin-humphrey only | Ported and adapted onto the intake (`identify`, `throttle`, CORS) and the transport | `handlers.ts`, `transport.ts` |
| `browserErrors.ts`: `trimBrowserErrors`, `groupKey`, `toStored`, `withoutRequestDetails` | dallin-humphrey only | Rule ported (grouping, the request number), rebuilt on the igloo's untrusted-input trim, with the request id in the key | `browser-errors.ts`, `recorder.ts` |
| `ScreenshotViewTabs.tsx` | dallin-humphrey only | Hints and labels ported; tabs rebuilt with roving focus | `ScreenshotViewTabs.tsx` |
| `BugReportContext.tsx` `startWholePageCapture`, and the failure-report calls | dallin-humphrey (the 2b61bf77 / 939978cd lines); the file has commits by BenAnderson81 (4) and Delan Allen (1) | Only the lines of those two commits were read for the idea; the widget's context is its own code | `FeedbackContext.tsx` |
| `BugReportModal.tsx` (per-picture marks, the sent picture) | dallin-humphrey (2b61bf77 lines); the file has Ben and Delan Allen commits | Idea only; no code copied | `FeedbackModal.tsx` |

Riddler Go's copy was not read or used.

## Consumer action

None required. Optional: tell `FeedbackCaptureFailure` apart in `onError` (a warning, not the intake failing), pass `secretPathWords` for token links of your own, and upgrade the site's widget to 0.7. create-app's pins move to feedback 0.15.0 and feedback-widget 0.7.0 in this branch, with its changeset.

## Verification (2026-12-11)

- `pnpm build` (root, every package): exit 0.
- `packages/feedback`: `npx tsc --noEmit` exit 0; `pnpm build` exit 0; `pnpm test` 23 files, **330 passed** (283 before this branch), 0 failed.
- `packages/feedback-widget`: `npx tsc --noEmit` exit 0; `pnpm build` exit 0; `pnpm test` 15 files, **176 passed** (109 before), 0 failed.
- `packages/create-app`: `npx tsc --noEmit` exit 0; `pnpm test` 62 files, **2,338 passed**, 0 failed. (A first run before the root build failed one test, "PACKAGE_TABLES is exactly every table each package's built schema module exports", which reads every package's `dist` and says "run pnpm build first"; it passed after `pnpm build`.)
- Real browser, Chromium (`cd e2e && node bundle.mjs && npx playwright test tests/feedback`; requests are routed in the browser, no local port): **121 passed, 10 failed**. The 10 are all in `feedback-board.spec.ts`; the same spec run against `origin/main`'s `packages/feedback/src` (`AIB_BOARD_SRC`) fails the same 10 (51 passed on both), names identical. The two new specs: `feedback-whole-page.spec.ts` (5) and `feedback-capture-failure.spec.ts` (4), all passing; every older widget spec passes.
- Negative controls (the change undone in a scratch edit, the spec run, the file put back): without the scroll undo and the fixed-layer filter, 3 of the 5 whole-page tests failed ("the top, scrolled out of view above", "top band", the window copy); with the bands stacked at the top instead of in place, the seam test failed; with fixed layers kept, the window test failed (the backdrop dimmed the page).
- break-check runs only in CI. As a local stand-in the `.d.ts` files of both packages were emitted for `origin/main` and this branch and diffed: additions, plus the changes acknowledged in `break-check.config.json` (`FeedbackPublicRouteKind`, `FeedbackRateLimitInfo`, `createFeedbackRateLimit`, `FEEDBACK_INTAKE_LIMITS`, `FeedbackIntakeLimits`, the widget's `FeedbackContextValue`) and `submitPayloadSchema` (already acknowledged).
- No paid AI API was called. No local server was started.
