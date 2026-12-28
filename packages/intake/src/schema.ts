import { sql } from "drizzle-orm";
import { bigint, index, integer, jsonb, pgTable, real, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { createdAt, idColumn, updatedAt } from "./columns.js";
import type { Cleanup, IssueContext } from "./check.js";
import type { AcceptedFix, StoredProposal } from "./proposals.js";
import type {
  IntakeCounts,
  IntakeRowStatus,
  IssueKind,
  IssueScope,
  IssueSeverity,
  IssueStatus,
  ResolutionMethod,
  UploadStatus,
} from "./types.js";

/**
 * THE HOLDING CELL. A file is uploaded into these tables and checked here;
 * nothing reaches the host's own tables until `commitUpload` hands the ready
 * rows to the target's writer. Every table carries a plain-text `tenant_id`
 * (no foreign key to a tenants table, the cross-package rule) and every query
 * in this package filters on it.
 *
 * Statuses are text with the allowed values in TypeScript (the house style):
 * one function, `transitionUpload`, moves an upload from one to the next, and
 * it does so with `UPDATE … WHERE status IN (…) RETURNING`, so two requests
 * can't both claim the same upload.
 */

/** One uploaded file and where it stands. */
export const intakeUploads = pgTable(
  "intake_upload",
  {
    id: idColumn(),
    tenantId: text("tenant_id").notNull(),
    targetKey: text("target_key").notNull(),
    fileName: text("file_name").notNull().default(""),
    /** SHA-256 of the file as uploaded. */
    contentHash: text("content_hash").notNull(),
    status: text("status").$type<UploadStatus>().notNull().default("uploaded"),
    /** The headings, in the file's order (corrections add any new ones at the end). */
    headers: jsonb("headers").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    counts: jsonb("counts").$type<IntakeCounts>().notNull().default(sql`'{}'::jsonb`),
    /** AI calls spent on this upload: the budget is claimed here, one call at a time. */
    aiCalls: integer("ai_calls").notNull().default(0),
    /** Why the file couldn't be read (status "failed"), in words. */
    error: text("error"),
    createdBy: text("created_by"),
    committedAt: timestamp("committed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("intake_upload_tenant_idx").on(t.tenantId, t.createdAt), index("intake_upload_tenant_status_idx").on(t.tenantId, t.status)],
);

/** One row of a file: its raw cells, what the checks made of them, and where it stands. */
export const intakeRows = pgTable(
  "intake_row",
  {
    id: idColumn(),
    uploadId: text("upload_id")
      .notNull()
      .references(() => intakeUploads.id, { onDelete: "cascade" }),
    tenantId: text("tenant_id").notNull(),
    /** 0-based position among the file's data rows. */
    rowIndex: integer("row_index").notNull(),
    /** The record number in the file, for "row 12" in a message. */
    line: integer("line").notNull(),
    /** The target's row key (null while a key field is empty). */
    rowKey: text("row_key"),
    /** The cells, by heading. A correction replaces them. */
    raw: jsonb("raw").$type<Record<string, string>>().notNull(),
    /** The checked values, by field key (null for a value that failed). */
    mapped: jsonb("mapped").$type<Record<string, string | number | boolean | null>>(),
    /** Columns kept beyond the fields. */
    extras: jsonb("extras").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    status: text("status").$type<IntakeRowStatus>().notNull().default("issue"),
    /** The issue groups this row is in (their signatures). */
    issueSignatures: jsonb("issue_signatures").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** The lines of the blocked rows holding this one back (a target's `commitTogether`); empty when it isn't held. */
    heldBy: jsonb("held_by").$type<number[]>().notNull().default(sql`'[]'::jsonb`),
    /** What the fields' declared transforms tidied (`{ field, transform, from, to }`). */
    cleanups: jsonb("cleanups").$type<Cleanup[]>().notNull().default(sql`'[]'::jsonb`),
    committedAt: timestamp("committed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("intake_row_upload_index_uidx").on(t.uploadId, t.rowIndex),
    index("intake_row_upload_key_idx").on(t.uploadId, t.rowKey),
    index("intake_row_tenant_idx").on(t.tenantId),
  ],
);

/** Which field each heading of an upload was read as, how, and how sure. */
export const intakeColumnMaps = pgTable(
  "intake_column_map",
  {
    id: idColumn(),
    uploadId: text("upload_id")
      .notNull()
      .references(() => intakeUploads.id, { onDelete: "cascade" }),
    tenantId: text("tenant_id").notNull(),
    column: text("column").notNull(),
    /** Null: not a field (kept as extras, raised, or dropped). */
    field: text("field"),
    method: text("method").$type<ResolutionMethod>().notNull(),
    confidence: real("confidence").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("intake_column_map_upload_column_uidx").on(t.uploadId, t.column), index("intake_column_map_tenant_idx").on(t.tenantId)],
);

/**
 * One ISSUE GROUP: every occurrence of one problem in one upload (one
 * signature). A thousand rows with the same unknown value are one row here,
 * one decision, and at most one AI call.
 */
export const intakeIssues = pgTable(
  "intake_issue",
  {
    id: idColumn(),
    uploadId: text("upload_id")
      .notNull()
      .references(() => intakeUploads.id, { onDelete: "cascade" }),
    tenantId: text("tenant_id").notNull(),
    signature: text("signature").notNull(),
    scope: text("scope").$type<IssueScope>().notNull(),
    kind: text("kind").$type<IssueKind>().notNull(),
    severity: text("severity").$type<IssueSeverity>().notNull(),
    status: text("status").$type<IssueStatus>().notNull().default("open"),
    /** The first row it occurs on (null for a column or whole-file problem). */
    rowIndex: integer("row_index"),
    rowIndexes: jsonb("row_indexes").$type<number[]>().notNull().default(sql`'[]'::jsonb`),
    count: integer("count").notNull().default(0),
    column: text("column"),
    field: text("field"),
    rawValue: text("raw_value"),
    message: text("message").notNull(),
    /** The deterministic "how to fix it in your file" words. */
    guidance: text("guidance").notNull(),
    context: jsonb("context").$type<IssueContext>().notNull().default(sql`'{}'::jsonb`),
    /** The AI's (or a person's) proposal, after the re-check. */
    proposal: jsonb("proposal").$type<StoredProposal>(),
    /** The fix that was accepted, which every later check applies. */
    applied: jsonb("applied").$type<AcceptedFix>(),
    aiAttempts: integer("ai_attempts").notNull().default(0),
    decidedBy: text("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("intake_issue_upload_signature_uidx").on(t.uploadId, t.signature),
    index("intake_issue_tenant_idx").on(t.tenantId),
    index("intake_issue_upload_status_idx").on(t.uploadId, t.status),
  ],
);

/**
 * A REMEMBERED ANSWER, tenant-wide: a heading that is a field (column_alias),
 * or a value that is a choice (value_alias, per field). The next upload's
 * ladder finds it before fuzzy and before any AI, so the same question is
 * never paid for twice.
 */
export const intakeRules = pgTable(
  "intake_rule",
  {
    id: idColumn(),
    tenantId: text("tenant_id").notNull(),
    targetKey: text("target_key").notNull(),
    kind: text("kind").$type<"column_alias" | "value_alias">().notNull(),
    /** The field a value_alias belongs to; "" for a column_alias. */
    field: text("field").notNull().default(""),
    fromNormalized: text("from_normalized").notNull(),
    to: text("to").notNull(),
    createdBy: text("created_by"),
    source: text("source").$type<"human" | "ai_accepted">().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("intake_rule_unique_uidx").on(t.tenantId, t.targetKey, t.kind, t.field, t.fromNormalized)],
);

/**
 * What happened, in order: uploads, checks, decisions, commits — and every AI
 * call, metered from the provider's own counts (tokens in and out, how long,
 * which issue group it was for, and its cost when the host gave rates).
 */
export const intakeEvents = pgTable(
  "intake_event",
  {
    id: idColumn(),
    tenantId: text("tenant_id").notNull(),
    uploadId: text("upload_id").references(() => intakeUploads.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    issueSignature: text("issue_signature"),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    model: text("model"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    ms: integer("ms"),
    costMicros: bigint("cost_micros", { mode: "number" }),
    createdBy: text("created_by"),
    createdAt: createdAt(),
  },
  (t) => [index("intake_event_upload_idx").on(t.uploadId, t.type), index("intake_event_tenant_idx").on(t.tenantId, t.createdAt)],
);

export type IntakeUploadRow = typeof intakeUploads.$inferSelect;
export type IntakeRowRow = typeof intakeRows.$inferSelect;
export type IntakeColumnMapRow = typeof intakeColumnMaps.$inferSelect;
export type IntakeIssueRow = typeof intakeIssues.$inferSelect;
export type IntakeRuleRow = typeof intakeRules.$inferSelect;
export type IntakeEventRow = typeof intakeEvents.$inferSelect;
