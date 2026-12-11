# @adminigloo/feedback-widget

The feedback form people send reports with: a floating button (or Ctrl/Cmd+Shift+B, or Print Screen), a screenshot of what they were looking at that they can mark up, a few words, and "My reports" to follow a ticket. It posts to an [@adminigloo/feedback](../feedback) intake. React is its only peer.

```tsx
"use client";
import { FeedbackButton, FeedbackModal, FeedbackProvider } from "@adminigloo/feedback-widget";

export function SiteFeedback({ clientKey, children }: { clientKey: string; children: React.ReactNode }) {
  return (
    <FeedbackProvider config={{ baseUrl: "/api/igloo", clientKey }}>
      {children}
      <FeedbackButton />
      <FeedbackModal />
    </FeedbackProvider>
  );
}
```

A project made with create-app has this already.

## What a report carries

- **The screenshot**, taken before the form opens, so the page is exactly as the person left it: open modals and panels, the option chosen in a `<select>`, the boxes they ticked. Secret fields are blanked; mark anything else `data-sensitive="true"`, or `data-feedback-ignore` to leave it out. A capture that runs past 12 seconds opens the form without one, and Escape cancels it.
- **Or the whole page** (0.7.0): the person can send the whole page instead, scrolled-out rows and columns included (see [Whole page](#whole-page)). Only the picture they pick is sent.
- **The click trail**: the last 50 clicks, described in words (`button "Export"`, `checkbox "Show totals" (now checked)`), and page changes.
- **Browser errors**: the last 20 script errors, unhandled promises, `console.error` calls (read the way devtools prints them) and failed requests (status 400 or more, or no answer). A failed request keeps its method, path, status and its `x-request-id` answer header (same-origin), never its body or query string. The widget's own requests are left out.

Text is cut to what the platform keeps (message 500 characters, the stack's first whole lines up to 1,000, source 300), and half an emoji or a NUL character becomes U+FFFD (the platform's database refuses both), so a long or odd error never costs the report. A logged object is previewed, never serialized whole: a few keys or items, binary data and Maps by their size and first entries. A failed request tRPC's `loggerLink` logs (`%c << mutation #3 %cbudget.saveLine%c %O`, or `<< mutation #3 budget.saveLine` with colours off) is recorded as `<< mutation budget.saveLine (request details left out)`: its inputs and result can hold the customer's figures, so they never leave the browser (0.7.0).

## Whole page

Above the picture the person marks up are two tabs: **Visible screen** (picked) and **Whole page**, for a report about things too far apart for one screen: a number off to the side of a wide table, the top and the bottom of a long list.

- **What it copies.** When the page itself scrolls, the whole document. When the page stays still and one panel scrolls (most apps: a statement, a table, a feed), that panel, in full: the scrolling box taking up most of the screen, at least 15% of it. A panel inside a `role="region"` with an `aria-label` is named by it ("All of Balance Sheet, including what's scrolled out of view"). Fixed layers (a modal and its backdrop, a menu, a toast, a fixed header) are left out: they belong to the screen, which the Visible screen picture shows. Secret fields are blanked as in every picture.
- **When.** It is taken in the background right after the window opens, so the screen picture stays fast: the tab says "Taking the whole page…" meanwhile, then can be picked. It has 90 seconds; a page bigger than that allows (tens of thousands of rows) says it took too long. A page that fits on the screen says so, and the tab can't be picked. It stops when the window closes, or when the person continues with the screen picture. It isn't offered below 768 pixels wide (a phone).
- **Big pages.** The copy is shrunk to fit a canvas (24 million pixels, 16,384 on a side), and a page with over 6,000 elements is copied in bands and stacked: Chrome draws a copy with too much in it as nothing at all.
- **Marks** are kept per picture when switching. The picture showing when the person presses Continue (or Skip) is the one uploaded, with its marks; the other is never sent. The report says which (`clientMetadata.screenshotView`, `"screen"` or `"page"`), and @adminigloo/feedback 0.15 shows a "Whole page" badge on the ticket.

The context gives `wholePage` (`idle`, `capturing`, `ready`, `unavailable`, `failed`), `screenshotView` / `setScreenshotView`, and `sentView` / `sentScreenshot` for a window of your own.

## Every picture fits the upload

Every picture, the screen's, the whole page and the marked-up copy, is encoded as a JPEG under the platform's 4 MB upload cap: at a lower quality when it's over, then shrunk until it fits. A very large screen at 2x, or a long whole page, used to be refused and the report went without one.

Images the page loads lazily (`loading="lazy"`) are asked to load for the copy, so the capture doesn't wait out its time limit on images that would never load by themselves, and are put back to their own `loading` once it's made or cancelled.

## Screenshots that fail are reported

When the screen picture fails, runs past its 12 seconds or comes back empty, or the whole page fails, the widget tells the platform (`POST v1/capture-failure` on the same `baseUrl`, with the website key): which picture, why (`slow` or `error`), the page's path (never its query or hash), how long it ran, and the error's class name (`TypeError`), never its message. It's fire and forget (`keepalive`, sent again as a plain request if the browser refuses a keepalive one; never awaited, never throws), so it can't get in the way of the report. Escape isn't a failure, and neither is the whole page running past its 90 seconds. @adminigloo/feedback 0.15 hands a summary to your error log (its `onError`); an older platform answers 404, which is ignored.

## Failed requests the widget can't see

Some failures never show as a failed request: a tRPC batch that answers 207 with one call failed inside, a GraphQL error inside a 200, a request from a worker. Report those from your error handler and the next report carries them:

```ts
import { recordFailedRequest, requestIdFromError } from "@adminigloo/feedback-widget";

// e.g. a tRPC link, or your query client's onError
recordFailedRequest({
  requestId: requestIdFromError(error), // error.data.requestId, or "Request ID …" in its message
  method: "POST",
  url: "/api/trpc/export.run",
  status: 500,
  message: error.message,
});
```

The 20 most recent are kept for 30 minutes, outside React, so a failure seen by a component that has since unmounted still goes with the report. With a request id, the platform can show the exact server error on the ticket (`findServerErrors` in @adminigloo/feedback).
