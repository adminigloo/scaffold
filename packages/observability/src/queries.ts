import { sql, type SQL } from "drizzle-orm";
import type { ErrorReporterDb } from "./reporter.js";
import type { ErrorLogRow } from "./schema.js";
import { rowsFrom, toBigInt } from "./sql-rows.js";

/**
 * Read (and resolve/reopen) `error_log`, over the same minimal
 * `{ execute(sql): PromiseLike<unknown> }` handle `createErrorReporter`
 * takes — never the query builder, for the reason `reporter.ts` already
 * gives: importing the `errorLog` table VALUE would drag `drizzle-orm/pg-core`
 * into this package's barrel. Every statement here is built with drizzle's
 * `sql` tag, which parameterises every interpolated value; nothing in this
 * file ever splices a caller-supplied string into the query text.
 */

export type ErrorStatus = "open" | "resolved" | "all";

export interface ListErrorsOptions {
  /** Default `"open"` — the admin screen's own default, and the thing a dashboard actually wants on load. */
  readonly status?: ErrorStatus;
  /** Clamped to [1, 200]. Default 50. */
  readonly limit?: number;
  /** Clamped to [0, 100_000]. Default 0. */
  readonly offset?: number;
  /** Matched against the fingerprint, the message and the source, case-insensitively. */
  readonly search?: string;
}

export interface ListErrorsResult {
  readonly rows: readonly ErrorLogRow[];
  /** How many rows match `status` and `search`, ignoring `limit`/`offset` — what a "Page 2 of …" needs. */
  readonly total: number;
}

export interface ErrorCounts {
  /** `resolved_at is null`. */
  readonly open: number;
  /** Fired again today (by `last_seen_at`), resolved or not — "is anything on fire right now". */
  readonly seenToday: number;
  /** First seen today (by `first_seen_at`) — a fingerprint that didn't exist yesterday. */
  readonly newToday: number;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const MAX_OFFSET = 100_000;

function boundedLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(limit)));
}

function boundedOffset(offset: number | undefined): number {
  if (offset === undefined || !Number.isFinite(offset) || offset < 0) return 0;
  return Math.min(MAX_OFFSET, Math.trunc(offset));
}

function statusCondition(status: ErrorStatus): SQL | null {
  if (status === "open") return sql`"resolved_at" is null`;
  if (status === "resolved") return sql`"resolved_at" is not null`;
  return null;
}

/**
 * `%`, `_` and `\` mean themselves in the search box, matching the
 * convention `@adminigloo/feedback`'s board search already set — typing a
 * literal underscore should not silently become "any one character".
 */
function likePattern(search: string): string {
  return `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

function whereClause(conditions: SQL[]): SQL {
  return conditions.length === 0 ? sql`` : sql`where ${sql.join(conditions, sql` and `)}`;
}

function toDate(value: unknown): Date {
  return value instanceof Date ? value : new Date(value as string | number);
}

/** `execute()`'s raw row -> `ErrorLogRow`, the one place every column's wire shape is decided. */
function rowFromRaw(raw: Record<string, unknown>): ErrorLogRow {
  const resolvedAt = raw["resolved_at"];
  return {
    id: toBigInt(raw["id"]),
    fingerprint: String(raw["fingerprint"]),
    message: String(raw["message"]),
    stack: (raw["stack"] as string | null) ?? null,
    source: (raw["source"] as string | null) ?? null,
    tenantId: (raw["tenant_id"] as string | null) ?? null,
    userId: (raw["user_id"] as string | null) ?? null,
    context: raw["context"] ?? null,
    occurrences: Number(raw["occurrences"]),
    firstSeenAt: toDate(raw["first_seen_at"]),
    lastSeenAt: toDate(raw["last_seen_at"]),
    resolvedAt: resolvedAt === null || resolvedAt === undefined ? null : toDate(resolvedAt),
  };
}

/** The columns every query below selects, in `ErrorLogRow`'s own order. One list, so adding a column means one edit. */
const SELECT_COLUMNS = sql`"id", "fingerprint", "message", "stack", "source", "tenant_id", "user_id", "context", "occurrences", "first_seen_at", "last_seen_at", "resolved_at"`;

/**
 * Unresolved first, then most recent — the same ordering `recentErrors`
 * (create-app's admin router) already used, so moving a project onto this
 * helper changes nothing a viewer would notice.
 */
export async function listErrors(
  db: ErrorReporterDb,
  options: ListErrorsOptions = {},
): Promise<ListErrorsResult> {
  const status = options.status ?? "open";
  const limit = boundedLimit(options.limit);
  const offset = boundedOffset(options.offset);
  const search = options.search?.trim();

  const conditions: SQL[] = [];
  const statusSql = statusCondition(status);
  if (statusSql) conditions.push(statusSql);
  if (search) {
    const pattern = likePattern(search);
    conditions.push(
      sql`("fingerprint" ilike ${pattern} or "message" ilike ${pattern} or "source" ilike ${pattern})`,
    );
  }
  const where = whereClause(conditions);

  // Two round trips rather than one `count(*) over()` window column: the
  // window form omits `total` entirely on a zero-row page, which would make
  // "no matches" indistinguishable from "the count query itself is broken" —
  // and an admin screen's traffic is low enough that the second query is not
  // a cost worth that ambiguity.
  const [rowsResult, totalResult] = await Promise.all([
    db.execute(sql`
      select ${SELECT_COLUMNS}
      from "error_log"
      ${where}
      order by ("resolved_at" is null) desc, "last_seen_at" desc
      limit ${limit}
      offset ${offset}
    `),
    db.execute(sql`select count(*)::int as "n" from "error_log" ${where}`),
  ]);

  const total = Number(rowsFrom(totalResult)[0]?.["n"] ?? 0);
  return { rows: rowsFrom(rowsResult).map(rowFromRaw), total };
}

/** One bug by its fingerprint, or `null` — the same "not found" an unknown id gets everywhere else in this scaffold. */
export async function getError(
  db: ErrorReporterDb,
  fingerprint: string,
): Promise<ErrorLogRow | null> {
  const result = await db.execute(sql`
    select ${SELECT_COLUMNS}
    from "error_log"
    where "fingerprint" = ${fingerprint}
    limit 1
  `);
  const row = rowsFrom(result)[0];
  return row ? rowFromRaw(row) : null;
}

/**
 * Mark a fingerprint resolved or reopen it, by hand — the admin screen's
 * Resolve/Reopen button. `resolved: true` stamps `now()`; `false` clears the
 * stamp, exactly as `createErrorReporter`'s own upsert does when the bug
 * fires again on its own. Returns the updated row, or `null` for a
 * fingerprint that doesn't exist (an unresolved typo in a URL, never a
 * reason to throw from an admin action).
 */
export async function setErrorResolved(
  db: ErrorReporterDb,
  fingerprint: string,
  resolved: boolean,
): Promise<ErrorLogRow | null> {
  const result = await db.execute(sql`
    update "error_log"
    set "resolved_at" = ${resolved ? sql`now()` : sql`null`}
    where "fingerprint" = ${fingerprint}
    returning ${SELECT_COLUMNS}
  `);
  const row = rowsFrom(result)[0];
  return row ? rowFromRaw(row) : null;
}

/**
 * The three numbers an admin dashboard's summary row wants. One query, one
 * round trip, each count independent of the other two (`filter`, not three
 * separate `WHERE`-scoped statements).
 *
 * `now` is a parameter, not `Date.now()` read inside this function, for the
 * reason every other clock-dependent helper in this package takes one: a
 * fixed instant is what makes "newToday" testable without waiting for
 * midnight. "Today" is computed as UTC midnight IN THIS FUNCTION, in
 * JavaScript, rather than with Postgres's `date_trunc`, which truncates in
 * the database SESSION's configured time zone — a value this package has no
 * way to know and no business depending on.
 */
export async function errorCounts(
  db: ErrorReporterDb,
  options: { readonly now?: Date } = {},
): Promise<ErrorCounts> {
  const now = options.now ?? new Date();
  const startOfDayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  const result = await db.execute(sql`
    select
      count(*) filter (where "resolved_at" is null) as "open",
      count(*) filter (where "last_seen_at" >= ${startOfDayUtc}) as "seen_today",
      count(*) filter (where "first_seen_at" >= ${startOfDayUtc}) as "new_today"
    from "error_log"
  `);
  const row = rowsFrom(result)[0];
  return {
    open: Number(row?.["open"] ?? 0),
    seenToday: Number(row?.["seen_today"] ?? 0),
    newToday: Number(row?.["new_today"] ?? 0),
  };
}
