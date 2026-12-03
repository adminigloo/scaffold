/**
 * `@adminigloo/observability/client` — the browser half of error reporting,
 * promoted from create-app's copied `src/report-error.ts` so the behaviour
 * lives in one place instead of in every generated project.
 *
 * A React error boundary (or any other browser code) cannot open a database
 * connection and cannot import anything that does, so the only way a caught
 * error becomes a row in `error_log` is for the browser to POST it somewhere a
 * server CAN write it down — the handler `./next`'s `createErrorReportHandler`
 * builds, or an app's own route doing the equivalent. This module is the only
 * thing that calls it.
 *
 * Deliberately NOT React-shaped. A boundary's own effect calls
 * `reportClientError(error, { boundary: "admin" })`; this file imports
 * nothing from `react` and has no component in it, so it has no business
 * being the `./admin` entry's peer dependency.
 */

export interface ReportClientErrorOptions {
  /** Where to POST. Default `/api/error-report`. */
  readonly endpoint?: string;
  /** Which boundary caught it: `"global"`, `"site"`, `"admin"`. Recorded with the report. */
  readonly boundary?: string;
  /**
   * Caller-supplied context, sent alongside the error. Bounded by the whole
   * request's size at the server (`createErrorReportHandler`'s
   * `maxBodyBytes`), and redacted again there before it reaches a row that
   * outlives this page.
   */
  readonly extra?: Record<string, unknown>;
}

/** Trimmed here as well as at the server: a runaway message or stack is not worth serialising on a page already in trouble. */
const MESSAGE_LIMIT = 500;
const STACK_LIMIT = 4_000;
const URL_LIMIT = 2_000;
/**
 * Matches `./next`'s `ReportBody.name`, `z.string().max(120)`. That schema
 * REJECTS the whole report on a `name` over its limit rather than trimming
 * it — unlike `message`, `stack` and `url`, which the server truncates
 * again regardless — so a `name` this long has to be cut here or the report
 * is dropped silently instead of recorded truncated. An `Error` subclass
 * that encodes extra detail into `.name` is not unheard of.
 */
const NAME_LIMIT = 120;

/** A circuit breaker, not a budget. Nothing legitimate reports this many errors from one page load. */
const MAX_REPORTS_PER_LOAD = 20;
let sentThisLoad = 0;

/**
 * Error OBJECTS already offered to `reportClientError` once this load, so a
 * boundary that re-renders with the SAME error — React's strict-mode double
 * invoke, a `reset()` that re-throws the identical object — does not send it
 * twice. A `WeakSet` rather than a fingerprint cache: it costs nothing to keep
 * and needs no eviction, because an entry disappears the moment nothing else
 * references that error any more.
 */
const reportedErrors = new WeakSet<object>();

/**
 * POST what a browser caught to `endpoint`, once per distinct error object,
 * up to `MAX_REPORTS_PER_LOAD` times per page load. Never throws — the page
 * is typically already showing a failure, and a reporter that throws on top
 * of it replaces a recoverable error screen with a blank one.
 */
export function reportClientError(error: unknown, options: ReportClientErrorOptions = {}): void {
  try {
    // Rendered on the server first, where there is no `window` and no `fetch`
    // target worth hitting. Not a feature check — this makes the module safe
    // to import anywhere, including a file that also runs during SSR.
    if (typeof window === "undefined") return;

    if (typeof error === "object" && error !== null) {
      if (reportedErrors.has(error)) return;
      reportedErrors.add(error);
    }
    if (sentThisLoad >= MAX_REPORTS_PER_LOAD) return;
    sentThisLoad += 1;

    const described = error instanceof Error ? error : null;
    const digest =
      typeof (error as { digest?: unknown } | null)?.digest === "string"
        ? (error as { digest: string }).digest
        : undefined;

    const body: Record<string, unknown> = {
      message: described?.message.slice(0, MESSAGE_LIMIT),
      name: described?.name.slice(0, NAME_LIMIT),
      stack: typeof described?.stack === "string" ? described.stack.slice(0, STACK_LIMIT) : undefined,
      digest,
      boundary: options.boundary,
      url: window.location.href.slice(0, URL_LIMIT),
    };
    if (options.extra !== undefined) body["extra"] = options.extra;

    void fetch(options.endpoint ?? "/api/error-report", {
      method: "POST",
      headers: { "content-type": "application/json" },
      // The boundary often renders immediately before a reload or a
      // navigation away from the broken page, and a plain `fetch` is
      // cancelled when the document goes. `keepalive` lets the report
      // outlive the page that produced it — the report most worth having.
      keepalive: true,
      body: JSON.stringify(body),
    }).catch(() => {
      /* nowhere left to report the reporter's own failure */
    });
  } catch {
    // A circular `extra` failing `JSON.stringify`, a `window.location` that
    // throws in some embedding — none of it may reach the caller.
  }
}
