---
"@adminigloo/feedback-widget": minor
---

The rest of Ask Lou's feedback fixes (cb11e5b6), plus bugs a real browser and a review found. Additions only; no consumer action needed.

- **The Text tool works.** In Chromium a click with it opened a text label and closed it in the same click (the browser's own mousedown moved focus away from the new label, and an empty label closes on blur). Proved in a real browser, `e2e/tests/feedback-ask-lou-0.6.spec.ts`. Placing a second label keeps the words typed in the first (they were dropped without asking).
- **A checkbox or radio button shows as the person left it in the screenshot**, not as the page loaded it (the copy is drawn from markup, which only carries the loaded state).
- **The page is photographed before the feedback window opens**, not just the open overlays: opening the window first moved focus, and a page that reacts to losing focus (a "required" message, a menu that closes) was photographed that way. The "Capturing your screen… Esc to cancel" badge shows meanwhile; the 12-second limit and Escape still apply.
- **Unsaved work includes marks still being drawn**: a shape mid-drag, or a text label with something typed in it, now asks "Discard this feedback?" before closing. Escape in a text label cancels only that label.
- **console.error is captured by new code** (`consoleCapture.ts`): the page's own log line goes out first and unchanged, the recorded copy reads the way devtools prints it (format directives applied, `%c` styling dropped, objects previewed briefly with cycles named; typed arrays, buffers, Maps and Sets by their size and first entries, so a 5 MB typed array costs 0.3 ms, not 400), and recording can never loop or break logging.
- **A failed request keeps its `x-request-id`** (same-origin), so the platform can link the ticket to the exact server error.
- **New: `recordFailedRequest` and `requestIdFromError`** — report the failures the fetch/XHR watch can't see (a tRPC batch answering 207, a GraphQL error inside a 200). Module-level and browser-only, the 20 most recent for 30 minutes; a report sends the 20 newest of these and the recorder's own, and a request both saw (same request id) once.
- **Text is clipped on capture to what the platform keeps**: message 500, the stack's first whole lines up to 1,000, source 300, and a page address in the trail 200 (a long deep link used to refuse the whole report on a platform before 0.14). Half an emoji and a NUL character become U+FFFD (a platform before 0.14 refused the whole report for a NUL).
- A README for the package.
