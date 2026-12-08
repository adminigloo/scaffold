import { clip, generateId } from "./recorder.js";
import type { CapturedError } from "./types.js";

/**
 * Failed requests the APP reports, for the ones the widget's fetch/XHR watch
 * can't see: a tRPC batch that answers 207 with one call failed inside, a
 * GraphQL error inside a 200, a request made from a worker. The app calls
 * `recordFailedRequest` from its error handler (a tRPC link's `onError`, a
 * query client's `onError`), and the next report carries it.
 *
 * Ported from Ask Lou's failed-request registry (useFailedRequestRegistry.ts,
 * dallin-humphrey): module-level, not React state, so a failure is kept even
 * when the component that saw it has unmounted and the feedback button lives
 * somewhere else in the tree; newest kept, older than 30 minutes dropped; the
 * request id is what links the ticket to the server's own error log.
 */

export interface FailedRequestReport {
  /**
   * The server's id for the request — its `x-request-id`, or the id the
   * server put in the error. The strongest link from a ticket to the server
   * error behind it.
   */
  requestId?: string;
  method?: string;
  /** The request's path or address. The query string and fragment are dropped. */
  url?: string;
  status?: number;
  /** What went wrong, in a line: "INTERNAL_SERVER_ERROR in export.run". */
  message?: string;
}

const KEPT = 20;
const RETENTION_MS = 30 * 60 * 1000;
const MESSAGE_MAX = 500;
const URL_MAX = 300;

/** Long enough for a UUID or a trace id; only the characters real ids use. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9_.:-]{1,128}$/;

/** The request id, if it is one: untrusted text never becomes a "request id". */
export function safeRequestId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return SAFE_REQUEST_ID.test(trimmed) ? trimmed : undefined;
}

/** A request address without its query string or fragment (tokens live there); same-origin as a path. */
export function requestPath(raw: string): string {
  try {
    const base = typeof window !== "undefined" ? window.location.href : "http://localhost/";
    const url = new URL(raw, base);
    const sameOrigin = typeof window !== "undefined" && url.origin === window.location.origin;
    return sameOrigin ? url.pathname : `${url.origin}${url.pathname}`;
  } catch {
    return raw.split(/[?#]/, 1)[0] ?? "";
  }
}

let recorded: CapturedError[] = [];

/** Record a failed request the app saw, to go with the next report. */
export function recordFailedRequest(report: FailedRequestReport): void {
  // Only in the browser: on a server render this module is shared by every
  // request, and nothing recorded there could ever reach a report.
  if (typeof window === "undefined") return;
  const path = typeof report.url === "string" && report.url ? clip(requestPath(report.url), URL_MAX) : undefined;
  const requestId = safeRequestId(report.requestId);
  const what = [report.method?.toUpperCase(), path].filter(Boolean).join(" ");
  const outcome = [typeof report.status === "number" ? String(report.status) : null, report.message ?? null].filter(Boolean).join(" ");
  const message = [what, outcome].filter(Boolean).join(" → ") || "Request failed";
  recorded.push({
    id: generateId("req"),
    type: "failedRequest",
    message: clip(message, MESSAGE_MAX),
    timestamp: Date.now(),
    ...(path ? { url: path } : {}),
    ...(requestId ? { requestId } : {}),
  });
  if (recorded.length > KEPT) recorded = recorded.slice(recorded.length - KEPT);
}

/** What the app recorded in the last 30 minutes, oldest first. */
export function recordedFailedRequests(now = Date.now()): CapturedError[] {
  recorded = recorded.filter((entry) => now - entry.timestamp <= RETENTION_MS);
  return [...recorded];
}

/** Forget everything recorded (tests; a sign-out). */
export function clearRecordedFailedRequests(): void {
  recorded = [];
}

const REQUEST_ID_IN_MESSAGE = /Request ID[:\s]+([A-Za-z0-9_.:-]+)/i;

/**
 * The request id inside an error a client library threw, when the server put
 * one there: a tRPC error's `data.requestId` (an error formatter that copies
 * it from the context), else a "Request ID …" in the message.
 */
export function requestIdFromError(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const data = (error as { data?: unknown }).data;
  if (data && typeof data === "object") {
    const fromData = safeRequestId((data as { requestId?: unknown }).requestId);
    if (fromData) return fromData;
  }
  const message = (error as { message?: unknown }).message;
  if (typeof message === "string") return safeRequestId(REQUEST_ID_IN_MESSAGE.exec(message)?.[1]);
  return undefined;
}

/**
 * The errors to send with a report: the recorder's and the app's, oldest
 * first, the 20 newest. A platform before 0.14 refuses a list longer than 20.
 * A failed request both saw (same request id) is sent once: the first list's.
 */
export function newestErrors(...lists: ReadonlyArray<readonly CapturedError[]>): CapturedError[] {
  const seenRequests = new Set<string>();
  return lists
    .flat()
    .filter((entry) => {
      if (entry.type !== "failedRequest" || !entry.requestId) return true;
      if (seenRequests.has(entry.requestId)) return false;
      seenRequests.add(entry.requestId);
      return true;
    })
    .map((entry, order) => ({ entry, order }))
    .sort((a, b) => a.entry.timestamp - b.entry.timestamp || a.order - b.order)
    .slice(-KEPT)
    .map(({ entry }) => entry);
}
