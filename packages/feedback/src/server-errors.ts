// ============================================================================
// A ticket's server errors: the other half of "the button did nothing"
// ============================================================================
//
// A report usually describes a symptom ("the export button does nothing")
// whose cause is a server error nobody saw. When the host app keeps an error
// log (@adminigloo/observability's, Sentry, its own table), the ticket panel
// can show the server errors behind the report, next to its browser errors.
//
// The rule, from Ask Lou's ticket-to-error linking (customerBugReport.ts's
// error-linking block, dallin-humphrey), rebuilt as an adapter so any error
// store can answer it:
//
//   1. By request id first. The widget keeps the `x-request-id` of every
//      failed request (and the app can report more, `recordFailedRequest`).
//      An error logged under one of those ids IS the failure the person hit.
//   2. Else by time: the errors logged in the 15 minutes before the report
//      (and the minute after, for clocks and slow requests), newest first.
//      A guess, so the panel says "around the time", not "caused by".
//
// A log that keeps ONE ROW PER ERROR (@adminigloo/observability's
// error_log: a count, first and last seen, and the latest occurrence's
// request id) overwrites the request id and the time each time the error
// happens again. So an error that recurred after the report no longer
// matches by request id, and its last-seen time is past the window. Such a
// host passes `firstSeenAt` with each row, and a row whose life (first seen
// to last seen) overlaps the window counts as logged in it. It is still a
// lead, never proof: the row says the error was happening then, not that
// this person hit it. Only a log with a row per occurrence links exactly.
//
// The package never reads the host's log itself: the host passes
// `findServerErrors` to createFeedbackAdminHandlers, which asks it for the
// candidates (by those ids, in that window) when a ticket is opened, and
// this module picks. Nothing is stored on the ticket; the log stays the
// truth. An adapter that fails or is slow costs the section, never the
// ticket.

/** How far before the report a time match may reach. */
export const SERVER_ERROR_WINDOW_MS = 15 * 60 * 1000;
/** How far after it (clock skew, a slow request that failed as they wrote). */
export const SERVER_ERROR_GRACE_MS = 60 * 1000;
/** The most shown on a ticket. */
export const SERVER_ERRORS_SHOWN = 10;

/** One error from the host's server error log. */
export interface ServerErrorRecord {
  /** The log's own id for it. */
  id: string;
  message: string;
  /** When it was logged. For a log with one row per error: when it was last seen. */
  occurredAt: Date | string;
  /**
   * For a log with one row per error (observability's `error_log`): when it
   * was first seen. The row then counts as logged in the window when first
   * seen to last seen (`occurredAt`) overlaps it, so an error that happened
   * again after the report is still found. Leave out for a log with a row
   * per occurrence.
   */
  firstSeenAt?: Date | string | null;
  /** The request it happened in, when the log keeps one. */
  requestId?: string | null;
  /** Where it was raised: a route, a procedure, a file. */
  where?: string | null;
  /** Where staff open it in the host's own admin (its error page). */
  href?: string | null;
}

/** What the host's `findServerErrors` is asked for. */
export interface ServerErrorQuery {
  /**
   * The board the ticket is on: a company's id, or the platform's own "*".
   * On a company's board, return only that company's errors.
   */
  tenantId: string;
  ticketId: string;
  /** The ids of the failed requests the report carried, newest first. Look these up first. */
  requestIds: string[];
  /**
   * The window to look in: 15 minutes before the report to a minute after.
   * With a one-row-per-error log, ask for rows whose life overlaps it
   * (first seen <= `to` AND last seen >= `from`) and pass `firstSeenAt`.
   */
  from: Date;
  to: Date;
  /** The page the report was sent from, when known. */
  pathname: string | null;
}

/** The host's lookup: candidates by those request ids OR in that window. The package picks. */
export type FindServerErrors = (
  query: ServerErrorQuery,
  req: Request,
) => ReadonlyArray<ServerErrorRecord> | Promise<ReadonlyArray<ServerErrorRecord>>;

/** A server error shown on a ticket, and why it is there. */
export interface LinkedServerError {
  id: string;
  message: string;
  /** ISO time it was logged (for a one-row-per-error log, last seen). */
  occurredAt: string;
  /** ISO time a one-row-per-error log first saw it, when the host gave one. */
  firstSeenAt: string | null;
  requestId: string | null;
  where: string | null;
  href: string | null;
  /** `requestId`: the failure the person hit. `time`: logged around when they reported. */
  matchedBy: "requestId" | "time";
}

/** The request ids a ticket's stored browser errors carry, newest first, each once. */
export function requestIdsOf(recentErrors: unknown): string[] {
  if (!Array.isArray(recentErrors)) return [];
  const rows = (recentErrors as unknown[])
    .filter((row): row is { requestId: string; timestamp?: unknown } =>
      typeof row === "object" && row !== null && typeof (row as { requestId?: unknown }).requestId === "string",
    )
    .map((row, order) => ({ id: row.requestId, at: typeof row.timestamp === "number" ? row.timestamp : 0, order }))
    .sort((a, b) => b.at - a.at || a.order - b.order);
  return [...new Set(rows.map((row) => row.id))];
}

/** The window a ticket filed at `reportedAt` looks in. */
export function serverErrorWindow(reportedAt: Date): { from: Date; to: Date } {
  return {
    from: new Date(reportedAt.getTime() - SERVER_ERROR_WINDOW_MS),
    to: new Date(reportedAt.getTime() + SERVER_ERROR_GRACE_MS),
  };
}

function timeOf(value: Date | string | null | undefined): number {
  if (typeof value !== "string" && !(value instanceof Date)) return Number.NaN;
  const time = (typeof value === "string" ? new Date(value) : value).getTime();
  return Number.isNaN(time) ? Number.NaN : time;
}

/** When a row was first logged: its `firstSeenAt` when given and no later than `occurredAt`, else `occurredAt`. */
function firstTimeOf(record: ServerErrorRecord): number {
  const last = timeOf(record.occurredAt);
  const first = timeOf(record.firstSeenAt);
  return Number.isFinite(first) && first <= last ? first : last;
}

function clipText(text: unknown, max: number): string | null {
  if (typeof text !== "string" || text.length === 0) return null;
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/**
 * A path on this site, or an http(s) address — never `javascript:`, and
 * never a path a browser reads as another site: `//elsewhere`, `/\elsewhere`
 * (a browser treats the backslash as a slash), or one with a control
 * character in it (a browser drops a tab or a line break, so `/<tab>/x` is
 * `//x`).
 */
const SAFE_HREF = /^(?:\/(?![/\\])|https?:\/\/)[^\x00-\x1f\x7f]*$/i;

/** `href` when a staff browser can open it safely (see SAFE_HREF), else null. */
export function safeErrorHref(href: unknown): string | null {
  return typeof href === "string" && href.length <= 2000 && SAFE_HREF.test(href) ? href : null;
}

function toLinked(record: ServerErrorRecord, matchedBy: LinkedServerError["matchedBy"]): LinkedServerError {
  const first = firstTimeOf(record);
  const last = timeOf(record.occurredAt);
  return {
    id: String(record.id).slice(0, 200),
    message: clipText(record.message, 1000) ?? "(no message)",
    occurredAt: new Date(last).toISOString(),
    firstSeenAt: first < last ? new Date(first).toISOString() : null,
    requestId: clipText(record.requestId, 128),
    where: clipText(record.where, 300),
    // Only a link a browser can open safely: a path on this site, or http(s).
    href: safeErrorHref(record.href),
    matchedBy,
  };
}

/** Each id once (the first, which is the newest once sorted): a host's join can repeat a row. */
function onceEach(records: ServerErrorRecord[]): ServerErrorRecord[] {
  const seen = new Set<string>();
  return records.filter((record) => {
    const id = String(record.id);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/**
 * Which of the host's candidates belong on the ticket: those logged under one
 * of the report's request ids; or, when none is, those logged in the window
 * (for a row with `firstSeenAt`, whose life overlaps it), newest first. Each
 * id once, at most 10. Candidates with no usable time are left out.
 */
export function linkServerErrors(
  candidates: ReadonlyArray<ServerErrorRecord>,
  query: Pick<ServerErrorQuery, "requestIds" | "from" | "to">,
): LinkedServerError[] {
  const usable = candidates.filter((record) => record && typeof record.id !== "undefined" && Number.isFinite(timeOf(record.occurredAt)));
  const newestFirst = (a: ServerErrorRecord, b: ServerErrorRecord) => timeOf(b.occurredAt) - timeOf(a.occurredAt);
  const ids = new Set(query.requestIds);
  const byRequest = usable.filter((record) => typeof record.requestId === "string" && ids.has(record.requestId));
  if (byRequest.length > 0) {
    return onceEach([...byRequest].sort(newestFirst)).slice(0, SERVER_ERRORS_SHOWN).map((record) => toLinked(record, "requestId"));
  }
  const from = query.from.getTime();
  const to = query.to.getTime();
  const inWindow = usable.filter((record) => firstTimeOf(record) <= to && timeOf(record.occurredAt) >= from);
  return onceEach(inWindow.sort(newestFirst))
    .slice(0, SERVER_ERRORS_SHOWN)
    .map((record) => toLinked(record, "time"));
}
