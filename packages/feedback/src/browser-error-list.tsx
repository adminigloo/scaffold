import type { ReactElement } from "react";
import { safeErrorHref } from "./server-errors";

/**
 * A browser error captured with the report — the widget's recentErrors, as
 * the ticket stores them (0.14.0: newest first, with their time and stack).
 * Every field is optional so a row from an older widget, or a host's own
 * capture, still renders.
 */
export interface TicketErrorView {
  id?: string | null;
  /** `error`, `unhandledRejection`, `consoleError`, `failedRequest`, or a client's own. */
  type?: string | null;
  message?: string | null;
  stack?: string | null;
  /** When it happened, in milliseconds since 1970. */
  timestamp?: number | null;
  url?: string | null;
  lineNumber?: number | null;
  columnNumber?: number | null;
  /** A failed request's id (its `x-request-id`), to find the server's side of it. */
  requestId?: string | null;
  /** The same error repeated (0.15.0): how many times; absent or 1 for once. */
  count?: number | null;
  /** When the first of the repeats happened (0.15.0), in milliseconds since 1970. */
  firstTimestamp?: number | null;
}

/** How many times a row happened, when it is more than once (a stored count, or nothing). */
function repeatsOf(error: TicketErrorView): number | null {
  const count = error.count;
  return typeof count === "number" && Number.isInteger(count) && count > 1 ? count : null;
}

/**
 * Plain labels, not the wire's camelCase. A Map, not an object literal: the
 * type is whatever the reporter's browser sent, and on a plain object
 * `"__proto__"` or `"constructor"` looks up Object.prototype's own members
 * (an object as a React child, which crashed the whole panel).
 */
const TYPE_LABELS: ReadonlyMap<string, string> = new Map([
  ["error", "Script error"],
  ["unhandledRejection", "Unhandled promise"],
  ["consoleError", "Console error"],
  ["failedRequest", "Failed request"],
]);

/**
 * Something that broke (an uncaught error, a request that failed) in the
 * danger colour; a console.error the page logged itself in the warning one.
 */
const TYPE_TONES: ReadonlyMap<string, "danger" | "warn"> = new Map([
  ["error", "danger"],
  ["unhandledRejection", "danger"],
  ["failedRequest", "danger"],
  ["consoleError", "warn"],
]);

/** Where it was raised: the script (or request path), with its line and column when known. */
function sourceLine(error: TicketErrorView): string | null {
  if (!error.url) return null;
  const position = [error.lineNumber, error.columnNumber].filter((n): n is number => typeof n === "number").join(":");
  return position ? `${error.url}:${position}` : error.url;
}

function dateOf(timestamp: number | null | undefined): Date | null {
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp) || timestamp <= 0) return null;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date;
}

function dateOfIso(value: string | null | undefined): Date | null {
  if (typeof value !== "string" || !value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** To the second: errors a moment apart are told apart by it. */
function defaultFormatErrorTime(date: Date): string {
  return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" });
}

export interface BrowserErrorListProps {
  errors: ReadonlyArray<TicketErrorView>;
  /** The time on each row. Default: the viewer's own clock, to the second; the full date is its tooltip. */
  formatTime?: (date: Date) => string;
}

/**
 * The browser errors a ticket carries, as a readable list: newest first, each
 * with its time, a plain label for what kind it was, the message, a failed
 * request's id, and the stack (with the source line on top) folded away.
 * The ticket panel shows it under "Browser errors"; a host with its own
 * ticket page can render it too. Ported from Ask Lou's BrowserErrorList
 * (dallin-humphrey, cb11e5b6) onto the board's own tokens.
 */
export function BrowserErrorList({ errors, formatTime = defaultFormatErrorTime }: BrowserErrorListProps): ReactElement {
  if (errors.length === 0) return <p className="aib-errs-none">None recorded</p>;

  // A stable sort: rows with the same time (or none, from an older widget)
  // keep the order they were stored in.
  const newestFirst = [...errors].sort((a, b) => (dateOf(b.timestamp)?.getTime() ?? 0) - (dateOf(a.timestamp)?.getTime() ?? 0));

  return (
    <ul className="aib-errs">
      {newestFirst.map((error, index) => {
        const type = typeof error.type === "string" && error.type ? error.type : "error";
        const label = TYPE_LABELS.get(type) ?? type;
        const tone = TYPE_TONES.get(type) ?? "danger";
        const source = sourceLine(error);
        const when = dateOf(error.timestamp);
        const repeats = repeatsOf(error);
        const firstWhen = dateOf(error.firstTimestamp) ?? when;
        const folded = [source ? `at ${source}` : null, error.stack ?? null].filter(Boolean).join("\n");
        return (
          // Index first: ids come from the reporter's browser and may repeat.
          <li key={`${index}:${error.id ?? ""}`} className="aib-err" data-testid="browser-error">
            <div className="aib-err-head">
              {when ? (
                <time className="aib-err-time" dateTime={when.toISOString()} title={when.toLocaleString("en-US")}>
                  {formatTime(when)}
                </time>
              ) : null}
              <span className={`aib-err-kind aib-err-${tone}`}>{label}</span>
              {repeats !== null ? (
                // The same error, repeated: one row with how many times (0.15.0).
                <span
                  className="aib-err-count"
                  title={`Happened ${repeats} times${firstWhen ? `, first at ${firstWhen.toLocaleString("en-US")}` : ""}`}
                >
                  <span aria-hidden="true">×{repeats}</span>
                  <span className="aib-sr">{`Happened ${repeats} times${firstWhen ? `, first at ${formatTime(firstWhen)}` : ""}`}</span>
                </span>
              ) : null}
            </div>
            <p className="aib-err-msg">{error.message || "(no message)"}</p>
            {error.requestId ? (
              <p className="aib-err-meta">
                Request ID <code>{error.requestId}</code>
              </p>
            ) : null}
            {folded ? (
              <details className="aib-err-more">
                <summary>{error.stack ? "Stack" : "Source"}</summary>
                <pre>{folded}</pre>
              </details>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** A server error linked to a ticket — the admin ticket route's `serverErrors` (0.14.0). */
export interface ServerErrorView {
  id?: string | null;
  message?: string | null;
  /** ISO time it was logged (for a one-row-per-error log, last seen). */
  occurredAt?: string | null;
  /** ISO time a one-row-per-error log first saw it: the error had been happening since then. */
  firstSeenAt?: string | null;
  requestId?: string | null;
  where?: string | null;
  /** Where staff open it in the host's own error page. */
  href?: string | null;
  /** `requestId`: the failure the person hit. `time`: logged around when they reported. */
  matchedBy?: "requestId" | "time" | string | null;
}

export interface ServerErrorListProps {
  /**
   * The linked errors ([] when the log had none), "loading" while the log is
   * asked, or "unavailable" when it couldn't be reached — which must never
   * read as "none found".
   */
  errors: ReadonlyArray<ServerErrorView> | "loading" | "unavailable";
  /** The time on each row. Default: the viewer's own clock, to the second. */
  formatTime?: (date: Date) => string;
}

/**
 * The server errors behind a report: the ones logged under the request ids
 * of its failed requests ("Same request" — the failure the person hit), or,
 * when none matched, the ones logged in the 15 minutes before it ("Around
 * the time" — a lead, not a cause). Each opens in the host's own error page
 * when it gave an address. While the log is asked, and when it couldn't be
 * reached, it says so: an error log that is down is not an all-clear.
 */
export function ServerErrorList({ errors, formatTime = defaultFormatErrorTime }: ServerErrorListProps): ReactElement {
  if (errors === "loading") {
    return (
      <p className="aib-errs-none" role="status">
        Looking in the server's error log…
      </p>
    );
  }
  if (errors === "unavailable") {
    return (
      <p className="aib-errs-none" role="status" data-testid="server-errors-unavailable">
        <span className="aib-err-kind aib-err-warn">Not checked</span> Couldn't reach the server's error log, so its errors for this report
        aren't shown. Open the ticket again to retry.
      </p>
    );
  }
  if (errors.length === 0) return <p className="aib-errs-none">None found in the server's error log</p>;
  return (
    <ul className="aib-errs">
      {errors.map((error, index) => {
        const when = dateOfIso(error.occurredAt);
        const since = dateOfIso(error.firstSeenAt);
        const exact = error.matchedBy === "requestId";
        const href = safeErrorHref(error.href);
        const meta = [
          error.where,
          error.requestId ? `Request ID ${error.requestId}` : null,
          since && when && since < when ? `First seen ${since.toLocaleString("en-US")}` : null,
        ].filter(Boolean);
        return (
          // Index first: ids come from the host's log and may repeat.
          <li key={`${index}:${error.id ?? ""}`} className="aib-err" data-testid="server-error">
            <div className="aib-err-head">
              {when ? (
                <time className="aib-err-time" dateTime={when.toISOString()} title={when.toLocaleString("en-US")}>
                  {formatTime(when)}
                </time>
              ) : null}
              <span className={`aib-err-kind ${exact ? "aib-err-danger" : "aib-err-warn"}`}>{exact ? "Same request" : "Around the time"}</span>
            </div>
            <p className="aib-err-msg">
              {href ? (
                <a href={href} target="_blank" rel="noreferrer">
                  {error.message || "(no message)"}
                </a>
              ) : (
                error.message || "(no message)"
              )}
            </p>
            {meta.length > 0 ? <p className="aib-err-meta">{meta.join(" · ")}</p> : null}
          </li>
        );
      })}
    </ul>
  );
}
