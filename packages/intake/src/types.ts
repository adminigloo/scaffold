import type { PgDatabase } from "drizzle-orm/pg-core";

/**
 * The types every module shares. A permissive DB type keeps the package free
 * of a Drizzle schema-generic mismatch across versions — the same pattern the
 * other @adminigloo packages use.
 *
 * TENANT SCOPING. Every read or write that names a row by id also takes the
 * tenant and filters by it; an id that is not the tenant's answers the same
 * "not found" as one that does not exist.
 */
export type IntakeDb = PgDatabase<any, any, any>;

export const FIELD_TYPES = ["string", "number", "money", "date", "boolean", "enum", "ref"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** An upload's life, one status at a time (`transitionUpload` is the only writer). */
export const UPLOAD_STATUSES = [
  "uploaded",
  "parsed",
  "checking",
  "needs_review",
  "ready",
  "committing",
  "partially_committed",
  "committed",
  "failed",
] as const;
export type UploadStatus = (typeof UPLOAD_STATUSES)[number];

/**
 * A row in the holding cell.
 *
 *   ok        passes every check
 *   issue     something blocks it (not yet left behind by a commit)
 *   fixed     passes because an accepted fix changed one of its values
 *   deferred  a commit went ahead without it; it waits for a correction
 *   excluded  someone chose to leave it out; never committed, never blocks
 *   committed handed to the host's writer
 */
export const ROW_STATUSES = ["ok", "issue", "fixed", "deferred", "excluded", "committed"] as const;
export type IntakeRowStatus = (typeof ROW_STATUSES)[number];

export const ISSUE_KINDS = [
  "unmapped_column",
  "unknown_column",
  "missing_required",
  "invalid_type",
  "unknown_enum",
  "unknown_ref",
  "invariant_violation",
  "duplicate_key",
] as const;
export type IssueKind = (typeof ISSUE_KINDS)[number];

export type IssueScope = "column" | "row" | "cell" | "batch";
export type IssueSeverity = "row_blocking" | "batch_blocking" | "warning";
export const ISSUE_STATUSES = ["open", "ai_proposed", "accepted", "rejected", "needs_source_fix", "resolved"] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

/** How a column or a value was matched: the ladder's rung, or who decided. */
export type ResolutionMethod = "exact" | "alias" | "learned" | "fuzzy" | "ai" | "human" | "unresolved";

/** One candidate a ref field could point at, as the host's `resolveRef` returns it. */
export interface RefCandidate {
  readonly id: string;
  readonly label: string;
}

/** What a target's callbacks are told about the work in hand. */
export interface IntakeContext {
  readonly tenantId: string;
  readonly targetKey: string;
  /** Null while checking a file that is not stored yet (a preview). */
  readonly uploadId: string | null;
}

/** A row's raw cells, by the file's own column headings. */
export type RawRow = Readonly<Record<string, string>>;

/** A row's checked values, by field key. Money is integer minor units (cents); dates are "YYYY-MM-DD". */
export type RowValues = Readonly<Record<string, string | number | boolean | null>>;

/** Counts kept on the upload, for a list screen. */
export interface IntakeCounts {
  readonly rows: number;
  readonly ok: number;
  readonly fixed: number;
  readonly issue: number;
  readonly deferred: number;
  readonly excluded: number;
  readonly committed: number;
  /**
   * Of the waiting rows, the ones with nothing wrong of their own: held only
   * because another row of the same group (a target's `commitTogether`) is
   * blocked.
   */
  readonly held: number;
  /** Rows a field's own declared transform tidied (spaces, case), excluded rows aside. */
  readonly tidied: number;
  /** Issue groups not yet resolved. */
  readonly openIssues: number;
  /** Of those, the ones that keep rows (or the whole file) out. */
  readonly blockingIssues: number;
}
