// ============================================================================
// The browser errors and click trail a report carries, trimmed on the way in
// ============================================================================
//
// The widget sends what the reporter's browser saw before they pressed the
// button: up to 20 browser errors (script errors, unhandled promises,
// console.error calls, failed requests) and the last 50 clicks and page
// changes. That is context for whoever fixes the bug — never a reason to lose
// the report. Before 0.14 the intake validated these with hard `.max()`
// limits, so ONE long stack, one long message or one long page address in
// the click trail refused the WHOLE report ("recentErrors.0.stack: String
// must contain at most 8000 character(s)") and the person's words were lost.
//
// Now they are trimmed BEFORE validation (the submit schema runs these as its
// preprocess step) and again before insert (createTicket), so a report is
// never refused for them: a long field is cut, a malformed row is dropped,
// and the rest arrives.
//
// Ported from Ask Lou's browserErrors.ts (dallin-humphrey, cb11e5b6): the
// limits, the whole-lines stack cut, the lone-surrogate repair, newest first,
// and leaving out tRPC's request details. Differences: 20 are kept (the
// igloo stores them only on the ticket's own row, which the board list never
// loads), the input is untrusted JSON rather than an already-validated list,
// and a failed request's `requestId` is kept for linking to server errors.
//
// 0.15.0 (Ask Lou's 2b61bf77 and 939978cd): the same error repeated is one
// entry with a count and the time it first happened, so a console error that
// fires five times takes one of the 20 places, not five; and tRPC's logged
// request is kept without its request number, so repeats of one failing
// request group too.
//
// Pure: no database, no logging. Error text can carry customer content, so it
// is stored on the ticket (staff-only) and never logged.

/** How many browser errors a ticket keeps: the newest, by when they happened. */
export const BROWSER_ERRORS_KEPT = 20;
export const BROWSER_ERROR_MESSAGE_MAX = 500;
/** Whole lines from the top of the stack, up to this many characters. */
export const BROWSER_ERROR_STACK_MAX = 1000;
/** The script (or request path) an error came from. */
export const BROWSER_ERROR_URL_MAX = 300;
/** How many clicks and page changes a ticket keeps: the most recent. */
export const CLICK_TRAIL_KEPT = 50;
/** A click's description or a page change's address. */
export const CLICK_TRAIL_TEXT_MAX = 500;

const ERROR_ID_MAX = 60;
const ERROR_TYPE_MAX = 30;
const EVENT_TYPE_MAX = 20;
/** observability's own limit for an inbound request id. */
const REQUEST_ID_MAX = 128;
/** The characters real request ids use (observability's SAFE_REQUEST_ID). */
const SAFE_REQUEST_ID = /^[A-Za-z0-9_.:-]+$/;

/**
 * One browser error (or several identical ones, 0.15.0) as stored on a
 * ticket (`recentErrors`), newest first. `timestamp` is when it last
 * happened; `count` and `firstTimestamp` are set only when it happened more
 * than once, so a single error is stored exactly as before.
 */
export interface StoredBrowserError {
  id: string;
  /** `error`, `unhandledRejection`, `consoleError`, `failedRequest`, or a client's own. */
  type: string;
  message: string;
  stack?: string;
  /** When it happened, in milliseconds since 1970, from the reporter's clock. */
  timestamp: number;
  url?: string;
  lineNumber?: number;
  columnNumber?: number;
  /** A failed request's id (its `x-request-id`), to find the server's side of it. */
  requestId?: string;
  /** How many times it happened (0.15.0), when more than once. */
  count?: number;
  /** When it first happened (0.15.0), when more than once. */
  firstTimestamp?: number;
}

/** The most one entry counts: beyond it the number says nothing more. */
export const BROWSER_ERROR_COUNT_MAX = 10_000;

/** One click or page change as stored on a ticket (`clientMetadata.clickTrail`), oldest first. */
export interface StoredSessionEvent {
  type: string;
  timestamp: number;
  target?: string;
  value?: string;
}

/**
 * Text Postgres will store: half of an emoji (a lone UTF-16 surrogate) and
 * the NUL character each become U+FFFD. Postgres's JSON refuses both
 * (`unsupported Unicode escape sequence`) and a text column refuses NUL, so
 * one of them anywhere in a report failed the insert and the report was
 * lost. A cut at a length limit, here or in the widget, can split an emoji;
 * a NUL arrives as it is (`console.error("bad byte \0")`, a click on an
 * element whose text holds one).
 */
export function wellFormed(text: string): string {
  return text.replace(/\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");
}

/** Cut to `max` characters, marking the cut with an ellipsis, and repair the cut. */
function clip(text: string, max: number): string {
  return wellFormed(text.length <= max ? text : `${text.slice(0, max - 1)}…`);
}

/**
 * tRPC's loggerLink logs a request to the console with its inputs and result,
 * which can hold the customer's own figures. Keep only which request it was;
 * the server's side is linked by its request id instead.
 *
 * In a browser its format string is `%c << query #3 %cinvoice.list%c %O`
 * (colour mode "css"), followed by three style strings and the inputs; with
 * colours off it is `<< query #3 invoice.list` and the inputs.
 * feedback-widget 0.6 applies the directives (`<< query #3 invoice.list
 * {…}`); 0.5 and earlier send it raw, `%c` before the path and all, so the
 * path may follow a `%c`. What is kept is `<< query invoice.list`: the
 * request number changes with every request, so it goes too (0.15.0), and
 * two failures of the same request read the same and group.
 */
const REQUEST_LOG = /^(?:%c\s*)?(<<|>>)\s+(query|mutation|subscription)\s+#\d+\s+(?:%c)?([^\s%]+)/;
export function withoutRequestDetails(message: string): string {
  const request = REQUEST_LOG.exec(message);
  if (!request) return message;
  const [, direction, type, path] = request;
  return `${direction} ${type} ${path} (request details left out)`;
}

/**
 * The first lines of a stack that fit in `max` characters. The top frames
 * say where it broke; a single first line longer than `max` is cut.
 */
export function firstLines(stack: string, max: number): string {
  if (stack.length <= max) return wellFormed(stack);
  const lastBreak = stack.slice(0, max).lastIndexOf("\n");
  return lastBreak > 0 ? wellFormed(stack.slice(0, lastBreak).trimEnd()) : clip(stack, max);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export interface TrimBrowserErrorsOptions {
  /**
   * Which of two errors from the same millisecond (a failed fetch and its
   * console.error) is the newer. `"later-is-newer"`, the default: the list
   * is in the order they happened, as the widget sends it. `"keep-order"`:
   * keep them as given — for a list already stored newest first, so that
   * trimming it again changes nothing (createTicket's second trim).
   */
  ties?: "later-is-newer" | "keep-order";
}

/**
 * How many occurrences a row stands for: its own `count` when it is a stored
 * entry (trimming a stored list again keeps it), else one.
 */
function countOf(row: Record<string, unknown>): number {
  const count = finite(row.count);
  return count !== undefined && Number.isInteger(count) && count >= 1 ? Math.min(count, BROWSER_ERROR_COUNT_MAX) : 1;
}

/** The kept part of a request id: only one that looks like one. */
function requestIdOf(row: Record<string, unknown>): string | undefined {
  const requestId = nonEmpty(row.requestId);
  return requestId && requestId.length <= REQUEST_ID_MAX && SAFE_REQUEST_ID.test(requestId) ? requestId : undefined;
}

/**
 * Two occurrences are the same error when they would be stored the same: the
 * same kind, the same message once tRPC's request details and the length cut
 * are applied, the same source, line and column, and the same request id (two
 * failed requests with different ids stay apart, so each can still be linked
 * to its own server error).
 */
function groupKey(row: Record<string, unknown>, message: string): string {
  const type = nonEmpty(row.type);
  const url = nonEmpty(row.url);
  return JSON.stringify([
    type ? clip(type, ERROR_TYPE_MAX) : "error",
    clip(withoutRequestDetails(message), BROWSER_ERROR_MESSAGE_MAX),
    url ? clip(url, BROWSER_ERROR_URL_MAX) : null,
    finite(row.lineNumber) ?? null,
    finite(row.columnNumber) ?? null,
    requestIdOf(row) ?? null,
  ]);
}

/**
 * The browser errors to store on a ticket: the 20 newest, newest first, each
 * cut to the limits above, field by field (nothing else the client sent is
 * kept). The same error repeated is one entry (0.15.0): the newest
 * occurrence, with how many there were (`count`) and when the first was
 * (`firstTimestamp`). Anything that is not a list gives []; a row without a
 * message or a time is dropped rather than refusing the report. Trimming a
 * stored list again changes nothing.
 */
export function trimBrowserErrors(raw: unknown, options: TrimBrowserErrorsOptions = {}): StoredBrowserError[] {
  if (!Array.isArray(raw)) return [];
  const tieSign = options.ties === "keep-order" ? -1 : 1;

  type Row = { row: Record<string, unknown>; message: string; timestamp: number; order: number };
  const rows: Row[] = [];
  raw.forEach((row: unknown, order) => {
    if (!isRecord(row)) return;
    const message = typeof row.message === "string" ? row.message : undefined;
    const timestamp = finite(row.timestamp);
    if (message === undefined || timestamp === undefined) return;
    rows.push({ row, message, timestamp, order });
  });

  // Newest first. The widget sends oldest first, so on a tie the later one in
  // the list is the newer — unless the list is already newest first.
  const newerFirst = (a: Row, b: Row) => b.timestamp - a.timestamp || tieSign * (b.order - a.order);
  rows.sort(newerFirst);

  // One group per distinct error, in the order of its newest occurrence.
  const groups = new Map<string, { newest: Row; count: number; first: number }>();
  for (const entry of rows) {
    const key = groupKey(entry.row, entry.message);
    const first = Math.min(entry.timestamp, finite(entry.row.firstTimestamp) ?? entry.timestamp);
    const group = groups.get(key);
    if (group) {
      group.count = Math.min(BROWSER_ERROR_COUNT_MAX, group.count + countOf(entry.row));
      group.first = Math.min(group.first, first);
    } else {
      groups.set(key, { newest: entry, count: countOf(entry.row), first });
    }
  }

  return Array.from(groups.values())
    .slice(0, BROWSER_ERRORS_KEPT)
    .map(({ newest: { row, message, timestamp, order }, count, first }) => {
      const id = nonEmpty(row.id);
      const type = nonEmpty(row.type);
      const stored: StoredBrowserError = {
        id: id ? clip(id, ERROR_ID_MAX) : `err_${timestamp.toString(36)}_${order}`,
        type: type ? clip(type, ERROR_TYPE_MAX) : "error",
        message: clip(withoutRequestDetails(message), BROWSER_ERROR_MESSAGE_MAX),
        timestamp,
      };
      const stack = nonEmpty(row.stack);
      if (stack) stored.stack = firstLines(stack, BROWSER_ERROR_STACK_MAX);
      const url = nonEmpty(row.url);
      if (url) stored.url = clip(url, BROWSER_ERROR_URL_MAX);
      const lineNumber = finite(row.lineNumber);
      if (lineNumber !== undefined) stored.lineNumber = lineNumber;
      const columnNumber = finite(row.columnNumber);
      if (columnNumber !== undefined) stored.columnNumber = columnNumber;
      const requestId = requestIdOf(row);
      if (requestId) stored.requestId = requestId;
      if (count > 1) {
        stored.count = count;
        stored.firstTimestamp = first;
      }
      return stored;
    });
}

/**
 * The click trail to store on a ticket: the 50 most recent, oldest first (the
 * order they happened in), each description and address cut to 500
 * characters. Anything that is not a list gives []; a row without a type or
 * a time is dropped.
 */
export function trimClickTrail(raw: unknown): StoredSessionEvent[] {
  if (!Array.isArray(raw)) return [];
  const rows: StoredSessionEvent[] = [];
  for (const row of raw as unknown[]) {
    if (!isRecord(row)) continue;
    const type = nonEmpty(row.type);
    const timestamp = finite(row.timestamp);
    if (!type || timestamp === undefined) continue;
    const stored: StoredSessionEvent = { type: clip(type, EVENT_TYPE_MAX), timestamp };
    const target = nonEmpty(row.target);
    if (target) stored.target = clip(target, CLICK_TRAIL_TEXT_MAX);
    const value = nonEmpty(row.value);
    if (value) stored.value = clip(value, CLICK_TRAIL_TEXT_MAX);
    rows.push(stored);
  }
  return rows.slice(-CLICK_TRAIL_KEPT);
}

/** The page address fields of `clientMetadata`, cut to what the schema stores. */
export const PAGE_URL_MAX = 2000;
export const PAGE_PATHNAME_MAX = 500;

/** Which picture a report sent (0.15.0): the screen, or the whole page. */
const SCREENSHOT_VIEWS: ReadonlySet<unknown> = new Set(["screen", "page"]);

/**
 * `clientMetadata` with its page address cut to size and its click trail
 * trimmed, so a long address (tracking parameters, a deep link) never refuses
 * the report either, and a NUL in any of its text never fails the insert.
 * A `screenshotView` other than "screen" or "page" is dropped (0.15.0).
 * Anything that is not an object is passed through for the schema to judge.
 */
export function trimClientMetadata(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  const out: Record<string, unknown> = { ...raw };
  if (typeof raw.url === "string") out.url = clip(raw.url, PAGE_URL_MAX);
  if (typeof raw.pathname === "string") out.pathname = clip(raw.pathname, PAGE_PATHNAME_MAX);
  for (const key of ["browser", "os", "sessionId"] as const) {
    const value = raw[key];
    if (typeof value === "string") out[key] = wellFormed(value);
  }
  if (raw.clickTrail !== undefined) out.clickTrail = trimClickTrail(raw.clickTrail);
  if (!SCREENSHOT_VIEWS.has(raw.screenshotView)) delete out.screenshotView;
  return out;
}
