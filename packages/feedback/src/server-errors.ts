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
  /** When it was logged. */
  occurredAt: Date | string;
  /** The request it happened in, when the log keeps one. */
  requestId?: string | null;
  /** Where it was raised: a route, a procedure, a file. */
  where?: string | null;
  /** Where staff open it in the host's own admin (its error page). */
  href?: string | null;
}

/** What the host's `findServerErrors` is asked for. */
export interface ServerErrorQuery {
  tenantId: string;
  ticketId: string;
  /** The ids of the failed requests the report carried, newest first. Look these up first. */
  requestIds: string[];
  /** The window to look in: 15 minutes before the report to a minute after. */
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
  /** ISO time it was logged. */
  occurredAt: string;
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

function timeOf(value: Date | string): number {
  const time = (typeof value === "string" ? new Date(value) : value).getTime();
  return Number.isNaN(time) ? Number.NaN : time;
}

function clipText(text: unknown, max: number): string | null {
  if (typeof text !== "string" || text.length === 0) return null;
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** A path on this site (not `//elsewhere`), or an http(s) address — never `javascript:`. */
const SAFE_HREF = /^(\/(?!\/)|https?:\/\/)/i;

function toLinked(record: ServerErrorRecord, matchedBy: LinkedServerError["matchedBy"]): LinkedServerError {
  const href = clipText(record.href, 2000);
  return {
    id: String(record.id).slice(0, 200),
    message: clipText(record.message, 1000) ?? "(no message)",
    occurredAt: new Date(timeOf(record.occurredAt)).toISOString(),
    requestId: clipText(record.requestId, 128),
    where: clipText(record.where, 300),
    // Only a link a browser can open safely: a path on this site, or http(s).
    href: href && SAFE_HREF.test(href) ? href : null,
    matchedBy,
  };
}

/**
 * Which of the host's candidates belong on the ticket: those logged under one
 * of the report's request ids; or, when none is, those logged in the window,
 * newest first. At most 10. Candidates with no usable time are left out.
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
    return [...byRequest].sort(newestFirst).slice(0, SERVER_ERRORS_SHOWN).map((record) => toLinked(record, "requestId"));
  }
  const from = query.from.getTime();
  const to = query.to.getTime();
  return usable
    .filter((record) => {
      const at = timeOf(record.occurredAt);
      return at >= from && at <= to;
    })
    .sort(newestFirst)
    .slice(0, SERVER_ERRORS_SHOWN)
    .map((record) => toLinked(record, "time"));
}
