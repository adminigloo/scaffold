---
"@adminigloo/create-app": patch
---

A generated project's error reporting now imports `@adminigloo/observability` 0.3.0's exports instead of carrying its own copies: `src/report-error.ts` wraps `./client`'s `reportClientError`, `app/api/error-report/route.ts` is `./next`'s `createErrorReportHandler` with the app's own rate-limit hook, and the admin-full overlay's Errors page gets Resolve/Reopen (`admin.recentErrors` now delegates to `listErrors`, and a new `admin.setErrorResolved` procedure wraps `setErrorResolved`), rendered through the package's own `./admin` entry (`ErrorList` / `ErrorDetail`). `PACKAGE_VERSIONS.observability` moves to `0.3.0` to match.
