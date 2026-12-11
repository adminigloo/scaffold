import type { CaptureFailureReport, ScreenshotView } from "./types.js";

/**
 * A screenshot that couldn't be taken, as the widget tells the platform
 * (0.7.0). Submit Feedback in Ask Lou stopped taking screenshots for about
 * three months in 2026 and nobody could tell: a capture that froze or failed
 * left no trace anywhere. So a failure is reported (`POST v1/capture-failure`)
 * and the platform hands a summary to the host's error log. Ported from Ask
 * Lou (dallin-humphrey, 939978cd).
 *
 * Only what helps find the cause, never what was on the page: which picture,
 * why, the page's path (the platform keeps only its route words), how long it
 * ran and the error's class name. Escape is not a failure, and neither is the
 * whole page running past its time limit on a very big page.
 */

/** The platform's limits (`captureFailureSchema` in @adminigloo/feedback). */
export const CAPTURE_FAILURE_PATHNAME_MAX = 500;
export const CAPTURE_FAILURE_MAX_DURATION_MS = 10 * 60_000;
const ERROR_NAME_MAX = 60;

/**
 * An error's class name as the report takes it ("TypeError",
 * "SecurityError"): letters, digits, `_`, `$` and dots only, never its
 * message, which could quote the page. Undefined for anything that isn't an
 * Error (a thrown string could be anything).
 */
export function reportableErrorName(error: unknown): string | undefined {
  const isError =
    error instanceof Error || (typeof DOMException !== "undefined" && error instanceof DOMException);
  if (!isError) return undefined;
  const name = String((error as { name?: unknown }).name ?? "")
    .replace(/[^\w$.]/g, "")
    .slice(0, ERROR_NAME_MAX);
  return name || undefined;
}

/** The report for a capture that started at `startedAt`, sized to what the platform takes. */
export function captureFailureReport(input: {
  picture: ScreenshotView;
  reason: "slow" | "error";
  startedAt: number;
  /** The error it failed with, for its class name; a name of our own for one with none ("EmptyScreenshot"). */
  error?: unknown;
  errorName?: string;
  pathname?: string;
  now?: number;
}): CaptureFailureReport {
  const now = input.now ?? Date.now();
  const durationMs = Math.min(CAPTURE_FAILURE_MAX_DURATION_MS, Math.max(0, Math.round(now - input.startedAt)));
  const pathname = (input.pathname ?? (typeof window === "undefined" ? "/" : window.location.pathname)).slice(
    0,
    CAPTURE_FAILURE_PATHNAME_MAX,
  );
  // Running past the limit has no error of its own to name.
  const named = input.reason === "slow" ? undefined : (input.errorName ?? reportableErrorName(input.error));
  const errorName = named?.replace(/[^\w$.]/g, "").slice(0, ERROR_NAME_MAX) || undefined;
  return {
    picture: input.picture,
    reason: input.reason,
    pathname,
    durationMs: Number.isFinite(durationMs) ? durationMs : 0,
    ...(errorName ? { errorName } : {}),
  };
}
