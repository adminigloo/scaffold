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
- **The click trail**: the last 50 clicks, described in words (`button "Export"`, `checkbox "Show totals" (now checked)`), and page changes.
- **Browser errors**: the last 20 script errors, unhandled promises, `console.error` calls (read the way devtools prints them) and failed requests (status 400 or more, or no answer). A failed request keeps its method, path, status and its `x-request-id` answer header (same-origin), never its body or query string. The widget's own requests are left out.

Text is cut to what the platform keeps (message 500 characters, the stack's first whole lines up to 1,000, source 300), and half an emoji or a NUL character becomes U+FFFD (the platform's database refuses both), so a long or odd error never costs the report. A logged object is previewed, never serialized whole: a few keys or items, binary data and Maps by their size and first entries.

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
