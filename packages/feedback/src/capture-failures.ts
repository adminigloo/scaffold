// ============================================================================
// A screenshot the widget couldn't take, for the host's error log (0.15.0)
// ============================================================================
//
// Submit Feedback in Ask Lou stopped taking screenshots for about three months
// in 2026 and nobody could tell: a capture that froze or failed left no trace
// anywhere. feedback-widget 0.7 reports each failure to the intake
// (`POST v1/capture-failure`), and the intake hands a SUMMARY of it to the
// host's error log through `onError`, the hook it already tells about its own
// errors, as a `FeedbackCaptureFailure` (route "capture-failure").
//
// Only what helps find the cause, never what was on the page: which picture,
// why, the page's route words (ids, tokens, the query string and the hash
// taken out), how long it ran, and the error's class name. Ported from Ask
// Lou's captureFailure.ts (dallin-humphrey, 939978cd); the secret-link words
// are the igloo's own.
//
// Pure: no database, no logging. The intake does the handing over.

import { z } from "zod";

/** A report is a few short fields: a body over this isn't one, and is refused before it is read. */
export const CAPTURE_FAILURE_MAX_BYTES = 2_000;

/** The longest a capture runs before it is given up: the whole page's 90 seconds, with room. */
const LONGEST_CAPTURE_MS = 10 * 60_000;

export const captureFailureSchema = z.object({
  /** The screen picture (the default) or the whole page. */
  picture: z.enum(["screen", "page"]),
  /** `"slow"`: it ran past its time limit. `"error"`: it failed, or came back empty. */
  reason: z.enum(["slow", "error"]),
  pathname: z.string().max(500),
  durationMs: z.number().int().min(0).max(LONGEST_CAPTURE_MS),
  /** The error's class name only ("TypeError"): a message could quote the page. */
  errorName: z
    .string()
    .max(60)
    .regex(/^[\w$.]*$/)
    .optional(),
});

export type CaptureFailureReport = z.infer<typeof captureFailureSchema>;

/**
 * Path words whose NEXT segment is a secret: a link that works without
 * signing in because its address holds a token (an invitation, an invoice or
 * quote sent by email, a visit's manage link, a password reset). That segment
 * is never written, whatever it looks like. Pass your own with
 * `createFeedbackHandlers({ secretPathWords })`; these are the igloo's.
 */
export const SECRET_PATH_WORDS: readonly string[] = Object.freeze([
  "invite",
  "invites",
  "invitation",
  "invitations",
  "invoice",
  "quote",
  "visit",
  "manage",
  "reset",
  "reset-password",
  "verify",
  "confirm",
  "unsubscribe",
  "magic",
  "token",
  "share",
]);

/** A route's own word ("reports", "trial-balance", "trialBalance"), as opposed to an id or a token. */
const ROUTE_WORD = /^[A-Za-z][A-Za-z-]{0,39}$/;

/**
 * The page, not the record: "/app/169/reports/7f3a?tab=2#x" becomes
 * "/app/[id]/reports/[id]". Only a route's own words are kept (letters and
 * hyphens, up to 40): an id, a token or anything else becomes "[id]", and the
 * segment after a secret-link word ("/invite/…") becomes "[token]" even when
 * it looks like a word. The query string and the hash can hold anything, so
 * they go too. At most 200 characters.
 */
export function pageOf(pathname: string, secretPathWords: readonly string[] = SECRET_PATH_WORDS): string {
  const path = pathname.split(/[?#]/)[0] ?? "";
  const secret = new Set(secretPathWords.map((word) => word.toLowerCase()));
  const parts = path.split("/");
  const kept = parts.map((part, index) => {
    if (part === "") return part;
    const before = index > 0 ? parts[index - 1]! : "";
    if (secret.has(before.toLowerCase())) return "[token]";
    return ROUTE_WORD.test(part) ? part : "[id]";
  });
  const page = kept.join("/").slice(0, 200);
  return page || "/";
}

/** What the host's error log is handed: a sentence, and the same in fields. */
export interface CaptureFailureSummary {
  picture: "screen" | "page";
  reason: "slow" | "error";
  /** The page's route words only (`pageOf`). */
  page: string;
  durationMs: number;
  errorName?: string;
}

/** The summary of a report: what failed, where, after how long. */
export function captureFailureSummary(
  report: CaptureFailureReport,
  secretPathWords: readonly string[] = SECRET_PATH_WORDS,
): CaptureFailureSummary {
  return {
    picture: report.picture,
    reason: report.reason,
    page: pageOf(report.pathname, secretPathWords),
    durationMs: report.durationMs,
    ...(report.errorName ? { errorName: report.errorName } : {}),
  };
}

/** "Feedback screenshot failed on /app/[id]/reports after 3.2s (TypeError)". */
export function captureFailureMessage(summary: CaptureFailureSummary): string {
  const what = summary.picture === "screen" ? "Feedback screenshot" : "Feedback whole-page picture";
  const how = summary.reason === "slow" ? "took too long" : "failed";
  const seconds = (summary.durationMs / 1000).toFixed(1);
  const name = summary.errorName ? ` (${summary.errorName})` : "";
  return `${what} ${how} on ${summary.page} after ${seconds}s${name}`;
}

/**
 * What `onError` is handed for a screenshot the widget couldn't take (route
 * "capture-failure"): its message is the summary sentence, and `summary` the
 * same in fields. Nothing in it came from the page beyond the route words.
 * Tell it apart from a real failure of the intake with `instanceof` (or its
 * `name`), and log it at a warning level if your log has one.
 */
export class FeedbackCaptureFailure extends Error {
  readonly summary: CaptureFailureSummary;

  constructor(summary: CaptureFailureSummary) {
    super(captureFailureMessage(summary));
    this.name = "FeedbackCaptureFailure";
    this.summary = summary;
  }
}
