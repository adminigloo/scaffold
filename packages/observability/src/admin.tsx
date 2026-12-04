import { Fragment, useId, type ReactElement, type ReactNode } from "react";
import { AdminStyles, useAdminStyles } from "./admin-styles.js";
import type { ErrorStatus } from "./queries.js";

export type { ErrorStatus } from "./queries.js";

/**
 * `@adminigloo/observability/admin` — data-less, controlled React over
 * `error_log`, in the spirit of `@adminigloo/feedback`'s `./board`:
 * `ErrorList` and `ErrorDetail` render exactly what they are given and call
 * back on every action; neither ever fetches. A host wires them to
 * `listErrors` / `getError` / `setErrorResolved` (this package's own `.`
 * entry) however it already talks to its database — a server component, a
 * tRPC procedure, a plain route — and the admin-full overlay in create-app is
 * one worked example, not the only correct one.
 *
 * Styling is injected and `aob`-prefixed, like the board's own `aib`
 * classes: a package class name means nothing to a consumer's own CSS build,
 * and the one thing that must not happen is this component silently
 * depending on a host's Tailwind config being present.
 */

/** One row of the list — the fields a triage screen reads at a glance. */
export interface ErrorRowView {
  readonly fingerprint: string;
  readonly message: string;
  readonly source?: string | null;
  readonly occurrences: number;
  readonly firstSeenAt: Date | string;
  readonly lastSeenAt: Date | string;
  /** Present and non-null means resolved. */
  readonly resolvedAt?: Date | string | null;
}

/** Everything `ErrorRowView` has, plus what only one row at a time needs to show in full. */
export interface ErrorDetailView extends ErrorRowView {
  readonly stack?: string | null;
  readonly context?: Record<string, unknown> | null;
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

const defaultFormatTime = (date: Date): string => date.toLocaleString();

function StatusBadge({ resolved }: { resolved: boolean }): ReactElement {
  return (
    <span className={`aob-badge ${resolved ? "aob-badge-resolved" : "aob-badge-open"}`}>
      {resolved ? "Resolved" : "Open"}
    </span>
  );
}

export interface ErrorListProps {
  readonly rows: readonly ErrorRowView[];
  readonly status: ErrorStatus;
  readonly onStatusChange: (status: ErrorStatus) => void;
  /** A row was clicked or activated from the keyboard. Pass this to make the message a real control. */
  readonly onSelect?: (row: ErrorRowView) => void;
  readonly selectedFingerprint?: string | null;
  readonly onResolve?: (fingerprint: string) => void | Promise<void>;
  readonly onReopen?: (fingerprint: string) => void | Promise<void>;
  /** The fingerprint whose Resolve/Reopen is in flight. Disables only that row's button. */
  readonly busyFingerprint?: string | null;
  readonly formatTime?: (date: Date) => string;
  readonly theme?: "auto" | "light" | "dark";
  /** Shown in place of the table when `rows` is empty. Default: a plain sentence. */
  readonly emptyState?: ReactNode;
  /**
   * How many errors match across every page, when `rows` is one page of them
   * (`listErrors` returns it as `total`). The count shows this instead of
   * `rows.length`. Default: `rows.length`.
   */
  readonly total?: number;
}

/**
 * The list screen: a status filter, a count, and a table of distinct bugs —
 * message, source, occurrences, first/last seen, an open/resolved badge, and
 * a Resolve or Reopen button per row. `rows` is shown exactly as given: no
 * sorting, no client-side filtering by `status` — that filter is a control
 * whose VALUE this component reports through `onStatusChange`, for the host
 * to re-query with.
 */
export function ErrorList(props: ErrorListProps): ReactElement {
  useAdminStyles();
  const formatTime = props.formatTime ?? defaultFormatTime;
  const statusId = useId();
  const captionId = useId();
  const total = props.total ?? props.rows.length;

  return (
    <div className="aob-root" data-aob-theme={props.theme ?? "auto"}>
      <AdminStyles />
      <div className="aob-toolbar">
        <label htmlFor={statusId} className="aob-sr">
          Status
        </label>
        <select
          id={statusId}
          className="aob-select"
          value={props.status}
          onChange={(event) => props.onStatusChange(event.target.value as ErrorStatus)}
        >
          <option value="open">Open</option>
          <option value="resolved">Resolved</option>
          <option value="all">All</option>
        </select>
        <span className="aob-count" aria-live="polite">
          {total.toLocaleString("en-US")} {total === 1 ? "error" : "errors"}
        </span>
      </div>

      {props.rows.length === 0 ? (
        <p className="aob-empty">{props.emptyState ?? "No errors to show."}</p>
      ) : (
        // Seven columns never fit a phone: the table scrolls inside this
        // region instead of widening the page. Focusable, so a keyboard user
        // can scroll it too.
        <div className="aob-table-scroll" role="region" aria-labelledby={captionId} tabIndex={0}>
        <table className="aob-table">
          <caption id={captionId} className="aob-sr">
            Application errors, {props.status}
          </caption>
          <thead>
            <tr>
              <th scope="col">Message</th>
              <th scope="col">Source</th>
              <th scope="col">Occurrences</th>
              <th scope="col">First seen</th>
              <th scope="col">Last seen</th>
              <th scope="col">Status</th>
              <th scope="col">
                <span className="aob-sr">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {props.rows.map((row) => (
              <ErrorRow
                key={row.fingerprint}
                row={row}
                selected={props.selectedFingerprint === row.fingerprint}
                busy={props.busyFingerprint === row.fingerprint}
                onSelect={props.onSelect}
                onResolve={props.onResolve}
                onReopen={props.onReopen}
                formatTime={formatTime}
              />
            ))}
          </tbody>
        </table>
        </div>
      )}
    </div>
  );
}

function ErrorRow({
  row,
  selected,
  busy,
  onSelect,
  onResolve,
  onReopen,
  formatTime,
}: {
  row: ErrorRowView;
  selected: boolean;
  busy: boolean;
  onSelect: ((row: ErrorRowView) => void) | undefined;
  onResolve: ((fingerprint: string) => void | Promise<void>) | undefined;
  onReopen: ((fingerprint: string) => void | Promise<void>) | undefined;
  formatTime: (date: Date) => string;
}): ReactElement {
  const resolved = row.resolvedAt !== null && row.resolvedAt !== undefined;

  return (
    <tr className={selected ? "aob-row-selected" : undefined}>
      <td>
        {onSelect ? (
          <button type="button" className="aob-row-btn" onClick={() => onSelect(row)} aria-current={selected ? "true" : undefined}>
            {row.message}
          </button>
        ) : (
          row.message
        )}
        <div className="aob-fp">{row.fingerprint}</div>
      </td>
      <td className="aob-meta">{row.source ?? "—"}</td>
      <td className="aob-count-cell">{row.occurrences.toLocaleString()}</td>
      <td className="aob-meta">{formatTime(toDate(row.firstSeenAt))}</td>
      <td className="aob-meta">{formatTime(toDate(row.lastSeenAt))}</td>
      <td>
        <StatusBadge resolved={resolved} />
      </td>
      <td>
        {resolved
          ? onReopen && (
              <button
                type="button"
                className="aob-btn"
                disabled={busy}
                onClick={() => onReopen(row.fingerprint)}
                aria-label={`Reopen: ${row.message}`}
              >
                Reopen
              </button>
            )
          : onResolve && (
              <button
                type="button"
                className="aob-btn aob-btn-primary"
                disabled={busy}
                onClick={() => onResolve(row.fingerprint)}
                aria-label={`Resolve: ${row.message}`}
              >
                Resolve
              </button>
            )}
      </td>
    </tr>
  );
}

export interface ErrorDetailProps {
  readonly error: ErrorDetailView;
  readonly onResolve?: () => void | Promise<void>;
  readonly onReopen?: () => void | Promise<void>;
  readonly onClose?: () => void;
  /** Disables Resolve/Reopen while a change is in flight. */
  readonly busy?: boolean;
  readonly formatTime?: (date: Date) => string;
  readonly theme?: "auto" | "light" | "dark";
}

/**
 * One bug, in full: the whole message, its stack in a `<pre>`, its context as
 * a readable key/value list, occurrences, both timestamps, and Resolve or
 * Reopen. No fetching — `error` is whatever the host's `getError` (or a
 * cached row from `ErrorList`) already produced.
 */
export function ErrorDetail(props: ErrorDetailProps): ReactElement {
  useAdminStyles();
  const formatTime = props.formatTime ?? defaultFormatTime;
  const { error } = props;
  const resolved = error.resolvedAt !== null && error.resolvedAt !== undefined;
  const contextEntries = error.context ? Object.entries(error.context) : [];
  const titleId = useId();

  return (
    <div className="aob-root aob-detail" data-aob-theme={props.theme ?? "auto"} role="region" aria-labelledby={titleId}>
      <AdminStyles />
      <div className="aob-detail-head">
        <h2 id={titleId} className="aob-detail-title">
          {error.message}
        </h2>
        {props.onClose && (
          <button type="button" className="aob-btn" onClick={props.onClose} aria-label="Close">
            <span aria-hidden="true">&times;</span>
          </button>
        )}
      </div>

      <StatusBadge resolved={resolved} />

      <dl className="aob-kv">
        <dt>Fingerprint</dt>
        <dd className="aob-fp">{error.fingerprint}</dd>
        <dt>Source</dt>
        <dd>{error.source ?? "—"}</dd>
        <dt>Occurrences</dt>
        <dd>{error.occurrences.toLocaleString()}</dd>
        <dt>First seen</dt>
        <dd>{formatTime(toDate(error.firstSeenAt))}</dd>
        <dt>Last seen</dt>
        <dd>{formatTime(toDate(error.lastSeenAt))}</dd>
        {resolved && error.resolvedAt !== null && error.resolvedAt !== undefined ? (
          <Fragment>
            <dt>Resolved</dt>
            <dd>{formatTime(toDate(error.resolvedAt))}</dd>
          </Fragment>
        ) : null}
      </dl>

      {error.stack ? (
        <section>
          <h3 className="aob-detail-h">Stack</h3>
          <pre className="aob-pre">{error.stack}</pre>
        </section>
      ) : null}

      {contextEntries.length > 0 ? (
        <section>
          <h3 className="aob-detail-h">Context</h3>
          <dl className="aob-kv">
            {contextEntries.flatMap(([key, value]) => [
              <dt key={`${key}:k`}>{key}</dt>,
              <dd key={`${key}:v`}>{describeContextValue(value)}</dd>,
            ])}
          </dl>
        </section>
      ) : null}

      <div className="aob-detail-actions">
        {!resolved && props.onResolve ? (
          <button type="button" className="aob-btn aob-btn-primary" disabled={props.busy} onClick={() => props.onResolve?.()}>
            Resolve
          </button>
        ) : null}
        {resolved && props.onReopen ? (
          <button type="button" className="aob-btn" disabled={props.busy} onClick={() => props.onReopen?.()}>
            Reopen
          </button>
        ) : null}
      </div>
    </div>
  );
}

function describeContextValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
