import { and, count, desc, eq, gte, ilike, isNull } from "drizzle-orm";
import { defineSignupTables, type SignupTables } from "./schema.js";
import type { SignupsDb } from "./suppression.js";

/**
 * The admin screen's data: count / new-this-month / by-source, a searchable
 * list, and a CSV export — the shape an earlier app's `marketing.ts` router ships
 * (`listSubscribers`, `getSubscriberStats`, `exportSubscribers`), generalized
 * off this package's two tables. `./ui.tsx`'s `SubscribersAdminPanel` is the
 * small screen; this module is its data, so a host can also build its own.
 *
 * Every query names its columns explicitly (never a bare `db.select().from(a)
 * .leftJoin(b)`) so the result shape is a plain, obvious object rather than
 * drizzle's nested per-table rows.
 */

export interface SignupStats {
  /** Every address ever signed up, suppressed or not. */
  readonly total: number;
  /** Signed up this calendar month (the host's clock, via `now`). */
  readonly newThisMonth: number;
  /** On the list and reachable — no `emailSuppressions` row. */
  readonly reachable: number;
  readonly bySource: readonly { readonly source: string; readonly count: number }[];
}

export async function signupStats(db: SignupsDb, tables: SignupTables = defineSignupTables(), now: Date = new Date()): Promise<SignupStats> {
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [totalRow, monthRow, reachableRow, bySourceRows] = await Promise.all([
    db.select({ n: count() }).from(tables.subscribers),
    db.select({ n: count() }).from(tables.subscribers).where(gte(tables.subscribers.createdAt, monthStart)),
    db
      .select({ n: count() })
      .from(tables.subscribers)
      .leftJoin(tables.emailSuppressions, eq(tables.emailSuppressions.email, tables.subscribers.email))
      .where(isNull(tables.emailSuppressions.email)),
    db
      .select({ source: tables.subscribers.source, n: count() })
      .from(tables.subscribers)
      .groupBy(tables.subscribers.source)
      .orderBy(desc(count())),
  ]);
  return {
    total: Number(totalRow[0]?.n ?? 0),
    newThisMonth: Number(monthRow[0]?.n ?? 0),
    reachable: Number(reachableRow[0]?.n ?? 0),
    bySource: bySourceRows.map((row) => ({ source: row.source, count: Number(row.n) })),
  };
}

export interface SubscriberListRow {
  readonly id: string;
  readonly email: string;
  readonly source: string;
  readonly sourcePath: string | null;
  readonly createdAt: Date;
  readonly lastSignedUpAt: Date;
  readonly unsubscribedAt: Date | null;
  /** True when the address has an `emailSuppressions` row (bounced, complained, or unsubscribed through any route). */
  readonly suppressed: boolean;
}

export interface ListSubscribersInput {
  /** Matched against the address, case-insensitively. */
  readonly search?: string;
  readonly source?: string;
  /** Default `false`: every row. `true`: only rows with no suppression. */
  readonly reachableOnly?: boolean;
  readonly page?: number;
  readonly pageSize?: number;
}

export interface ListSubscribersResult {
  readonly rows: readonly SubscriberListRow[];
  readonly total: number;
  readonly pages: number;
}

/** One row as `listColumns` selects it. Named explicitly (rather than left to drizzle's own inference through a join + a conditionally-`undefined` `where`) so a chain ending in `.limit()` with no `.offset()` — `exportSubscribersCsv`'s shape — can't collapse to `never`; see the git history on this file for the TS2339 that motivated it. */
interface ListRow {
  readonly id: string;
  readonly email: string;
  readonly source: string;
  readonly sourcePath: string | null;
  readonly createdAt: Date;
  readonly lastSignedUpAt: Date;
  readonly unsubscribedAt: Date | null;
  /** The joined `emailSuppressions.email`, or null when nothing joined. */
  readonly suppressedEmail: string | null;
}

/** The columns every list/export query selects, with `suppressedEmail` telling whether a suppression row joined. */
function listColumns(tables: SignupTables) {
  return {
    id: tables.subscribers.id,
    email: tables.subscribers.email,
    source: tables.subscribers.source,
    sourcePath: tables.subscribers.sourcePath,
    createdAt: tables.subscribers.createdAt,
    lastSignedUpAt: tables.subscribers.lastSignedUpAt,
    unsubscribedAt: tables.subscribers.unsubscribedAt,
    suppressedEmail: tables.emailSuppressions.email,
  };
}

function listConditions(tables: SignupTables, input: Pick<ListSubscribersInput, "search" | "source" | "reachableOnly">) {
  const conditions = [];
  if (input.source) conditions.push(eq(tables.subscribers.source, input.source));
  if (input.search) conditions.push(ilike(tables.subscribers.email, `%${input.search}%`));
  if (input.reachableOnly) conditions.push(isNull(tables.emailSuppressions.email));
  return conditions.length > 0 ? and(...conditions) : undefined;
}

export async function listSubscribers(
  db: SignupsDb,
  tables: SignupTables = defineSignupTables(),
  input: ListSubscribersInput = {},
): Promise<ListSubscribersResult> {
  const pageSize = Math.max(1, Math.min(input.pageSize ?? 50, 200));
  const page = Math.max(1, input.page ?? 1);
  const offset = (page - 1) * pageSize;
  const where = listConditions(tables, input);

  const [rows, totalRows] = await Promise.all([
    db
      .select(listColumns(tables))
      .from(tables.subscribers)
      .leftJoin(tables.emailSuppressions, eq(tables.emailSuppressions.email, tables.subscribers.email))
      .where(where)
      .orderBy(desc(tables.subscribers.createdAt))
      .limit(pageSize)
      .offset(offset) as Promise<ListRow[]>,
    db
      .select({ n: count() })
      .from(tables.subscribers)
      .leftJoin(tables.emailSuppressions, eq(tables.emailSuppressions.email, tables.subscribers.email))
      .where(where),
  ]);
  const total = Number(totalRows[0]?.n ?? 0);
  return {
    rows: rows.map(({ suppressedEmail, ...row }) => ({ ...row, suppressed: suppressedEmail !== null })),
    total,
    pages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/**
 * A value Excel, Google Sheets or LibreOffice would read as a formula rather
 * than text: one starting with `=`, `+`, `-` or `@`, or with a tab or
 * carriage return ahead of one (CSV injection, CWE-1236). An email address
 * can legally start with `-` or `+` (`-2+3@example.com` passes validation),
 * and the page a visitor signed up on is whatever the host passed in.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * One CSV value. A value a spreadsheet would run as a formula gets a leading
 * `'`, which every spreadsheet shows as text (OWASP's advice for CSV
 * injection); then RFC 4180: a value with a comma, quote or newline is
 * quoted, with `"` doubled.
 */
function csvField(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * Every matching row as CSV (header first), for the admin "Export CSV"
 * button. Takes the same filters as `listSubscribers` but ignores paging —
 * an export is the whole matching list, capped at `maxRows` (default
 * 50,000) so a runaway query can't hold a request open indefinitely.
 */
export async function exportSubscribersCsv(
  db: SignupsDb,
  tables: SignupTables = defineSignupTables(),
  input: Pick<ListSubscribersInput, "search" | "source" | "reachableOnly"> = {},
  maxRows = 50_000,
): Promise<string> {
  const where = listConditions(tables, input);
  const rows = (await db
    .select(listColumns(tables))
    .from(tables.subscribers)
    .leftJoin(tables.emailSuppressions, eq(tables.emailSuppressions.email, tables.subscribers.email))
    .where(where)
    .orderBy(desc(tables.subscribers.createdAt))
    .limit(maxRows)) as ListRow[];
  const header = ["email", "source", "source_path", "created_at", "last_signed_up_at", "unsubscribed_at", "suppressed"];
  const lines = rows.map((row) =>
    [
      row.email,
      row.source,
      row.sourcePath ?? "",
      row.createdAt.toISOString(),
      row.lastSignedUpAt.toISOString(),
      row.unsubscribedAt ? row.unsubscribedAt.toISOString() : "",
      row.suppressedEmail !== null ? "yes" : "no",
    ]
      .map((value) => csvField(String(value)))
      .join(","),
  );
  return [header.join(","), ...lines].join("\r\n");
}

// Re-exported so a host only needs "@adminigloo/signups/admin" for the whole admin surface.
export { defineSignupTables };
export type { SignupTables };
