import { reportClientError as reportToObservability } from "__SCOPE__/observability/client";

/**
 * The browser half of error reporting — now a thin adapter over
 * `@adminigloo/observability/client`'s `reportClientError`, which owns the
 * actual POST, the per-page-load cap and the "report this Error object only
 * once" dedupe. This file keeps the call signature every boundary in this
 * app already uses (`reportClientError(error, boundary)`), so
 * `ErrorScreen.tsx` needed no change for the move.
 *
 * THE DIGEST IS STILL THE POINT, and still true for the same reason: in
 * production React does not send the real error to the browser, and the
 * digest is the join back to the server's own log line for it. The package
 * reads `error.digest` itself; nothing here has to.
 */
export function reportClientError(error: unknown, boundary: string): void {
  // The endpoint is named explicitly rather than left to the package's
  // default (which happens to be the same path): this app's own route is
  // `app/api/error-report/route.ts`, and that coupling should be visible in
  // this app's own source rather than resting on a library default staying
  // in step with a structural fact about THIS project.
  reportToObservability(error, { boundary, endpoint: "/api/error-report" });
}
