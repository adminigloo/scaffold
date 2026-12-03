# @adminigloo/observability

Structured logging with this scaffold's real secrets redacted, an audit registry that is the only way to name an action, error fingerprints that survive a redeploy, a rate limiter with no transport baked in — and, as of 0.3.0, the whole of error reporting: a reporter that tells you when something is NEW (not just that it happened again), query helpers for an admin screen, the browser-side POST, the route handler it posts to, Next's `onRequestError` hook, and the data-less React to show it all with.

## Install

The package is private, published to GitHub Packages. Add the scope to your project's `.npmrc` (commit this line — it holds no secret):

```
@adminigloo:registry=https://npm.pkg.github.com
```

Your token goes in your **user-level** `~/.npmrc` (never the repo):

```
//npm.pkg.github.com/:_authToken=<a GitHub token with read:packages>
```

```bash
pnpm add @adminigloo/observability
```

Peer dependencies: `drizzle-orm ^0.45` and `pino ^10` (both required — `createLogger` and the error-log helpers import them directly), `zod ^3.25 || ^4` (required for the main entry's env helpers). `react` and `next` are **optional** peers, needed only for `./admin` and `./next` respectively; a consumer who never imports those two entries never needs either on disk.

## What each entry gives you

| Entry | What it is |
| --- | --- |
| `.` | `createLogger`, `redactValue`; `defineAuditedActions` / `auditEntry`; `errorFingerprint`; `createRateLimiter` / `checkRateLimit`; `createErrorReporter` (writes `error_log`, with `onNew`); `listErrors` / `getError` / `setErrorResolved` / `errorCounts` (read and resolve it); `observabilityServer()` / `groupComplete` (the env contract). Server/isomorphic — no React, no Next. |
| `./request` | `resolveRequestId`, `clientIpFromHeaders`, `REQUEST_ID_HEADER`. Imports **nothing**, so it is the one part of this package an edge proxy can reach. |
| `./schema` | The Drizzle tables (`auditLog`, `errorLog`) to add to your schema and migrate. |
| `./client` | `reportClientError` — the browser side. Tiny, no React. |
| `./next` | `createErrorReportHandler` (the route the browser posts to) and `createOnRequestError` (your `instrumentation.ts`'s hook). Next is imported as **types only**. |
| `./admin` | `ErrorList` and `ErrorDetail` — data-less, controlled React for an admin screen, in the spirit of `@adminigloo/feedback`'s `./board`. |

## Error reporting, end to end

```ts
// src/server/error-reporter.ts — ONE instance, shared by every producer
import { createErrorReporter } from "@adminigloo/observability";
import { db } from "@/db";
import { log } from "./logger";

export const reporter = createErrorReporter(db, {
  logger: log,
  // Fired after a write that CREATED a fingerprint or REOPENED a resolved
  // one — never for the ten-thousandth repeat of something already open.
  onNew: async (event) => {
    if (event.isRegression) await alertChannel(`⚠️ back again: ${event.message}`);
    else await alertChannel(`🆕 ${event.message} (${event.source})`);
  },
});
```

```ts
// app/api/error-report/route.ts — what reportClientError (below) posts to
import { createErrorReportHandler } from "@adminigloo/observability/next";
import { reporter } from "@/server/error-reporter";
import { failClosedLimiter } from "@/server/rate-limit";

export const POST = createErrorReportHandler({
  reporter,
  allow: async (request) => (await failClosedLimiter.limit({ key: clientAddress(request), policy: { limit: 5, windowMs: 60_000 } })).allowed,
});
```

```ts
// instrumentation.ts — server-side render/route/action failures
import { createOnRequestError } from "@adminigloo/observability/next";
import { reporter } from "@/server/error-reporter";

export const onRequestError = createOnRequestError({ reporter });
```

```tsx
// components/ErrorScreen.tsx — a React error boundary's effect
import { reportClientError } from "@adminigloo/observability/client";

useEffect(() => {
  reportClientError(error, { boundary: "admin" });
}, [error]);
```

```tsx
// app/admin/errors/page.tsx — the list, wired to your own route
"use client";
import { ErrorList, ErrorDetail, type ErrorRowView, type ErrorStatus } from "@adminigloo/observability/admin";

export function ErrorsScreen() {
  const [status, setStatus] = useState<ErrorStatus>("open");
  const [selected, setSelected] = useState<ErrorRowView | null>(null);
  const { rows } = useErrors(status); // your own fetch over listErrors()

  return (
    <ErrorList
      rows={rows}
      status={status}
      onStatusChange={setStatus}
      onSelect={setSelected}
      onResolve={(fp) => setErrorResolved(db, fp, true)}
      onReopen={(fp) => setErrorResolved(db, fp, false)}
    />
  );
}
```

### `createErrorReporter`'s `onNew`

Detected IN THE SAME STATEMENT as the upsert, by reading `error_log`'s pre-write state through the snapshot Postgres already guarantees one command — not with a second round trip that could race a concurrent reporter. `event` is `{ fingerprint, message, source, url?, isRegression, occurrences }`. It can never make `report()` throw or reject: a synchronous throw, a rejection, nothing at all — every failure is logged through the same `logger` and swallowed, and the error being reported is recorded either way.

### The query helpers

`listErrors(db, { status, limit, offset, search? })` → `{ rows, total }` (bounded `limit` ∈ [1, 200], `offset` ∈ [0, 100 000], parameterised search over the message, fingerprint and source — `%`, `_` and `\` mean themselves). `getError(db, fingerprint)` → one row or `null`. `setErrorResolved(db, fingerprint, resolved)` → the updated row or `null` for an unknown fingerprint. `errorCounts(db, { now? })` → `{ open, seenToday, newToday }`, bucketed by the UTC calendar day of `now` (computed in JavaScript, never by the database session's time zone, which this package has no way to know). All four take the same minimal `{ execute(sql) }` handle `createErrorReporter` does.

### `createErrorReportHandler`

An unauthenticated write endpoint, on purpose — the errors most worth having are the ones on a page whose render just failed, which may include the auth path. Bounded instead: refuses a cross-origin POST (`sameOriginOnly`, default on), asks your own rate-limit hook (`allow`, fails CLOSED if it throws), caps the body (`maxBodyBytes`, default 8192, checked against `Content-Length` and then the real bytes read), and parses with a Zod schema where every field is bounded. Never a 5xx for bad input — cross-origin, rate-limited, oversized and malformed all answer an empty-bodied 4xx.

### `createOnRequestError`

Builds the function your `instrumentation.ts` exports as `onRequestError`. Reports with `source: "server"`, the route's own path as `url`, and the route's `routerKind` / `routePath` / `routeType` (plus `renderSource` / `revalidateReason` when Next supplied them) as `context`. `extraContext` adds your own fields (a deployment id, a request id) — a throw from it is logged and the original error is still reported.

### `reportClientError`

POSTs `{ message, name, stack (truncated), digest, boundary, url, extra? }` with `fetch(..., { keepalive: true })`, so the report outlives a page that is about to navigate away. Reports the SAME `Error` object only once (a `WeakSet`, so a boundary re-rendering with the identical error doesn't double-post), and caps itself at a small, fixed number of reports per page load. Never throws.

### `./admin`'s `ErrorList` / `ErrorDetail`

Neither fetches. `ErrorList` renders the rows and status filter it is given and reports a status change, a row pick, and Resolve/Reopen through callbacks; `ErrorDetail` shows one error in full — message, stack in a `<pre>`, context as a key/value list, occurrences, both timestamps, and Resolve/Reopen. Real table semantics (`<caption>`, `<th scope="col">`), every control is a real `<button>` (Tab reaches it, Enter/Space activates it, ≥44px), and every colour is a `--aob-*` CSS custom property on `.aob-root` with WCAG AA defaults in both themes (`data-aob-theme="light" | "dark"`, otherwise `prefers-color-scheme`) — set them on your own `.aob-root` rule to re-theme, the same pattern `@adminigloo/feedback`'s board uses for `--aib-*`.

## Everything else

Structured logging (`createLogger`, `redactValue`, `REDACT_PATHS`), the audit registry (`defineAuditedActions`, `auditEntry`), fingerprinting on its own (`errorFingerprint`, `fingerprintSource`), rate limiting (`createRateLimiter`, `checkRateLimit`, `RATE_LIMIT_POLICIES`), the edge-safe request helpers (`./request`), and the environment contract (`observabilityServer`, `groupComplete`) are unchanged from 0.2 — see each module's own doc comment in `src/`.

## Not included

- **A notification SENDER for `onNew`.** The callback is yours to wire to Slack, email, a pager — this package only decides WHEN to call it, never how.
- **A chart, a sparkline, or anything visual beyond a list and a detail panel.** `errorCounts` gives you three numbers; drawing them is a host decision.
- **Deleting a row.** `setErrorResolved` is the only write `./admin` offers; a hard delete of history is deliberately not a button this package renders.
