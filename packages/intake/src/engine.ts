import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  aiCostMicros,
  allowListFor,
  buildEscalationPrompt,
  checkAgainstAllowList,
  escalationCandidates,
  escalationSamples,
  INTAKE_AI_DEFAULTS,
  readModelJson,
  type AiCallOutcome,
  type EscalationIssue,
  type IntakeAiOptions,
} from "./ai.js";
import { checkTable, INTAKE_COLUMNS, mapColumns, type CheckResult, type CheckRow, type ColumnMatch, type IssueContext, type IssueDraft, type LearnedRule, type RefCache } from "./check.js";
import { parseCsv, parseRows, unguardCsvCell, type ParsedTable } from "./csv.js";
import { buildDeferredCsv, selectCommitRows } from "./deferred.js";
import { describeThrown, IntakeError, type BlockingIssueSummary } from "./errors.js";
import { matchKey } from "./ladder.js";
import { isAdvisory, meetsConfidence, parseProposal, PROPOSAL_CONFIDENCES, type AcceptedFix, type Proposal, type StoredProposal } from "./proposals.js";
import {
  intakeColumnMaps,
  intakeEvents,
  intakeIssues,
  intakeRows,
  intakeRules,
  intakeUploads,
  type IntakeIssueRow,
  type IntakeRowRow,
  type IntakeUploadRow,
} from "./schema.js";
import { DeadlineError, settleWithLimit, withDeadline } from "./pool.js";
import { contentHash } from "./signature.js";
import { REVIEWABLE_STATUSES, transitionUpload } from "./status.js";
import type { IntakeField, IntakeTarget, ReadyRow } from "./target.js";
import { verifyFix } from "./verify.js";
import { CLOSE_SPELLING_WORDS, type CloseSpellingKind } from "./words.js";
import type {
  IntakeCounts,
  IntakeDb,
  IntakeRowStatus,
  IssueKind,
  IssueScope,
  IssueSeverity,
  IssueStatus,
  ResolutionMethod,
  RowValues,
  UploadStatus,
} from "./types.js";

/**
 * THE ENGINE: the holding cell, end to end.
 *
 *   const intake = createIntake({ db, targets: [productStock], ai: { provider } });
 *   const upload = await intake.upload({ tenantId, targetKey: "product_stock", fileName, csv, userId });
 *   await intake.escalateIssues({ tenantId, uploadId: upload.id, mayUseAi });   // only what failed
 *   await intake.acceptProposal({ tenantId, issueId, remember: true, userId });   // re-checked first
 *   await intake.commitUpload({ tenantId, uploadId: upload.id, userId });         // ready rows only
 *   const csv = await intake.exportDeferredCsv({ tenantId, uploadId: upload.id });
 *   await intake.reuploadCorrections({ tenantId, uploadId: upload.id, csv: fixed });
 *
 * Every call takes the tenant and filters by it. Status moves go through
 * `transitionUpload`'s atomic claim, so a commit and a correction can't both
 * run on one upload.
 */

export interface CreateIntakeOptions {
  readonly db: IntakeDb;
  readonly targets: readonly IntakeTarget[];
  /** The AI seam. Without it, escalation sends nothing and every issue keeps its deterministic guidance. */
  readonly ai?: IntakeAiOptions;
  /** Rows one upload may hold. Default 20000. */
  readonly maxRows?: number;
  /** Characters of CSV one upload may be. Default 10,000,000. */
  readonly maxFileChars?: number;
  /**
   * How long a claim ("checking", "committing") may stand before the next
   * request takes it over, in ms. A process that dies mid-check or mid-commit
   * leaves its claim behind; past this age it is let go (to needs_review, or
   * partially_committed when rows are already in) and the request goes on.
   * Default 15 minutes: far longer than an escalation at the default limits.
   */
  readonly claimTimeoutMs?: number;
  readonly now?: () => Date;
  /** Your own words for what this package says to a person (0.3). */
  readonly words?: IntakeWords;
}

/** Words a host may put in place of the package's own. */
export interface IntakeWords {
  /**
   * The explanation on a close spelling held for a person's OK, by what it
   * is close to: a field (`column`), a choice (`enum`) or a record (`ref`).
   * A sentence, or one made from the field it is about ("A close spelling of
   * a customer you have"). Defaults: `CLOSE_SPELLING_WORDS`.
   */
  readonly closeSpelling?: Partial<Record<CloseSpellingKind, string | ((field: Pick<IntakeField, "key" | "label" | "type">) => string)>>;
}

export interface UploadSummary {
  readonly id: string;
  readonly targetKey: string;
  readonly fileName: string;
  readonly status: UploadStatus;
  readonly counts: IntakeCounts;
  readonly aiCalls: number;
  readonly error: string | null;
  readonly createdBy: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly committedAt: Date | null;
}

export interface UploadDetail extends UploadSummary {
  readonly headers: readonly string[];
  readonly columns: readonly { readonly column: string; readonly field: string | null; readonly method: ResolutionMethod; readonly confidence: number }[];
}

export interface IssueGroup {
  readonly id: string;
  readonly uploadId: string;
  readonly signature: string;
  readonly scope: IssueScope;
  readonly kind: IssueKind;
  readonly severity: IssueSeverity;
  readonly status: IssueStatus;
  readonly rowIndex: number | null;
  readonly rowIndexes: readonly number[];
  readonly count: number;
  readonly column: string | null;
  readonly field: string | null;
  readonly rawValue: string | null;
  readonly message: string;
  readonly guidance: string;
  readonly context: IssueContext;
  readonly proposal: StoredProposal | null;
  readonly applied: AcceptedFix | null;
  readonly aiAttempts: number;
  readonly decidedBy: string | null;
  readonly decidedAt: Date | null;
}

export interface RowView {
  readonly id: string;
  readonly rowIndex: number;
  readonly line: number;
  readonly rowKey: string | null;
  readonly status: IntakeRowStatus;
  readonly raw: Readonly<Record<string, string>>;
  readonly values: RowValues | null;
  readonly extras: Readonly<Record<string, string>>;
  readonly issueSignatures: readonly string[];
  /** The lines of the blocked rows holding this one back (`commitTogether`); empty when it isn't held. */
  readonly heldBy: readonly number[];
}

export interface EscalationResult {
  readonly upload: UploadSummary;
  /** False when `mayUseAi` wasn't true or there's no provider: nothing was sent. */
  readonly mayUseAi: boolean;
  /** Groups the AI could help with (open, no proposal yet). A warning counts only while something blocks. */
  readonly eligible: number;
  /** Calls made (each one metered, whatever came back). */
  readonly calls: number;
  readonly outcomes: Readonly<Partial<Record<AiCallOutcome, number>>>;
  /** Groups left open because the upload's call budget ran out. */
  readonly skippedForBudget: number;
  readonly budget: { readonly used: number; readonly limit: number };
}

export interface ReviewResult {
  readonly issue: IssueGroup;
  readonly upload: UploadSummary;
  /** True when `remember` wrote a rule the next upload will use. */
  readonly remembered: boolean;
}

export interface CommitResult {
  readonly upload: UploadSummary;
  readonly committed: number;
  readonly deferred: number;
}

export interface CorrectionsResult {
  readonly upload: UploadSummary;
  /** Rows whose cells the corrected file replaced. */
  readonly replaced: number;
  /** Lines of the corrected file that matched no waiting row (no key or `_row`, or ones that aren't in the upload). */
  readonly unmatched: readonly number[];
  /** Lines naming a row that is already imported (left alone). */
  readonly alreadyCommitted: readonly number[];
  /** Lines naming a row an earlier line of the same file already corrected. */
  readonly duplicates: readonly number[];
  readonly escalation: EscalationResult | null;
  /**
   * The rows this file made ready, imported — only on an upload with rows
   * already in (partially_committed). Null otherwise: a correction never
   * starts an import; a person does, with `commitUpload`.
   */
  readonly commit: CommitResult | null;
}

export interface RuleView {
  readonly id: string;
  readonly targetKey: string;
  readonly kind: "column_alias" | "value_alias";
  readonly field: string;
  readonly fromNormalized: string;
  readonly to: string;
  readonly source: "human" | "ai_accepted";
  readonly createdBy: string | null;
  readonly createdAt: Date;
}

export interface UploadInput {
  readonly tenantId: string;
  readonly targetKey: string;
  readonly fileName?: string;
  /** CSV text, or… */
  readonly csv?: string;
  /**
   * …cells already read (an XLSX parsed in the browser, or a reader that
   * reshaped another system's export). `lines`, one per row, are the line
   * numbers guidance and the fix list name: the source file's own, which may
   * repeat (two rows built from one line). Default 2, 3, 4…
   */
  readonly table?: { readonly headers: readonly unknown[]; readonly rows: readonly (readonly unknown[])[]; readonly lines?: readonly number[] };
  readonly userId?: string | null;
}

type Scope = { readonly tenantId: string; readonly uploadId: string };

export interface Intake {
  readonly targets: readonly IntakeTarget[];
  target(key: string): IntakeTarget;
  upload(input: UploadInput): Promise<UploadSummary>;
  getUpload(input: Scope): Promise<UploadDetail | null>;
  listUploads(input: { tenantId: string; targetKey?: string; limit?: number }): Promise<UploadSummary[]>;
  listIssues(input: Scope & { includeResolved?: boolean }): Promise<IssueGroup[]>;
  listRows(input: Scope & { status?: IntakeRowStatus; offset?: number; limit?: number }): Promise<RowView[]>;
  recheck(input: Scope & { userId?: string | null }): Promise<UploadSummary>;
  escalateIssues(input: Scope & { mayUseAi: boolean; userId?: string | null }): Promise<EscalationResult>;
  acceptProposal(input: { tenantId: string; issueId: string; remember?: boolean; proposal?: unknown; userId?: string | null }): Promise<ReviewResult>;
  rejectProposal(input: { tenantId: string; issueId: string; note?: string; userId?: string | null }): Promise<ReviewResult>;
  markNeedsSourceFix(input: { tenantId: string; issueId: string; instructions?: string; userId?: string | null }): Promise<ReviewResult>;
  excludeRows(input: Scope & { rowIndexes: readonly number[]; userId?: string | null }): Promise<UploadSummary>;
  commitUpload(input: Scope & { userId?: string | null }): Promise<CommitResult>;
  reuploadCorrections(input: Scope & Omit<UploadInput, "tenantId" | "targetKey"> & { mayUseAi?: boolean; commit?: boolean }): Promise<CorrectionsResult>;
  exportDeferredCsv(input: Scope): Promise<string>;
  listRules(input: { tenantId: string; targetKey?: string }): Promise<RuleView[]>;
  removeRule(input: { tenantId: string; ruleId: string }): Promise<boolean>;
}

const CHUNK = 500;
const WAITING: readonly IntakeRowStatus[] = ["ok", "fixed", "issue", "deferred"];

function chunks<T>(list: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function toSummary(row: IntakeUploadRow): UploadSummary {
  return {
    id: row.id,
    targetKey: row.targetKey,
    fileName: row.fileName,
    status: row.status,
    counts: { ...EMPTY_COUNTS, ...(row.counts ?? {}) },
    aiCalls: row.aiCalls,
    error: row.error ?? null,
    createdBy: row.createdBy ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    committedAt: row.committedAt ?? null,
  };
}

function toIssueGroup(row: IntakeIssueRow): IssueGroup {
  return {
    id: row.id,
    uploadId: row.uploadId,
    signature: row.signature,
    scope: row.scope,
    kind: row.kind,
    severity: row.severity,
    status: row.status,
    rowIndex: row.rowIndex ?? null,
    rowIndexes: row.rowIndexes ?? [],
    count: row.count,
    column: row.column ?? null,
    field: row.field ?? null,
    rawValue: row.rawValue ?? null,
    message: row.message,
    guidance: row.guidance,
    context: row.context ?? { examples: [] },
    proposal: row.proposal ?? null,
    applied: row.applied ?? null,
    aiAttempts: row.aiAttempts,
    decidedBy: row.decidedBy ?? null,
    decidedAt: row.decidedAt ?? null,
  };
}

const EMPTY_COUNTS: IntakeCounts = { rows: 0, ok: 0, fixed: 0, issue: 0, deferred: 0, excluded: 0, committed: 0, held: 0, tidied: 0, openIssues: 0, blockingIssues: 0 };

/** The explanation on a close spelling, in the host's words or the package's, by what it is close to. */
function closeSpellingWords(kind: CloseSpellingKind, field: IntakeField | undefined, words: IntakeWords | undefined): string {
  const own = words?.closeSpelling?.[kind];
  if (typeof own === "string" && own.trim() !== "") return own;
  if (typeof own === "function" && field) {
    try {
      const said = own({ key: field.key, label: field.label, type: field.type });
      if (typeof said === "string" && said.trim() !== "") return said;
    } catch {
      /* a host's words that throw fall back to the package's */
    }
  }
  return CLOSE_SPELLING_WORDS[kind];
}

/**
 * A close spelling held for a person (`fuzzy: "suggest"`) becomes the
 * group's ready-made fix, from code: never sent to the AI, applied only once
 * a person accepts it (which re-checks it first). Its explanation says what
 * it is close to: a field's name, one of the choices, or a record.
 */
function codeProposalFor(draft: IssueDraft, target: IntakeTarget, words: IntakeWords | undefined): StoredProposal | null {
  const suggestion = draft.context.suggestion;
  if (!suggestion) return null;
  const base = (kind: CloseSpellingKind, field: IntakeField | undefined) => ({
    source: "code" as const,
    applyable: false,
    advisory: false,
    explanation: closeSpellingWords(kind, field, words),
  });
  const fieldOf = (key: string | null) => (key ? target.fields.find((f) => f.key === key) : undefined);
  if (draft.kind === "unmapped_column" && draft.column) {
    return { kind: "remap_column", column: draft.column, field: suggestion.id, ...base("column", fieldOf(suggestion.id)) };
  }
  if ((draft.kind === "unknown_enum" || draft.kind === "unknown_ref") && draft.field && draft.rawValue !== null) {
    return draft.kind === "unknown_ref"
      ? { kind: "map_value", field: draft.field, raw: draft.rawValue, refId: suggestion.id, ...base("ref", fieldOf(draft.field)) }
      : { kind: "map_value", field: draft.field, raw: draft.rawValue, value: suggestion.id, ...base("enum", fieldOf(draft.field)) };
  }
  return null;
}

/** The close spellings a person said no to on an upload's issues, by signature (`CheckTableInput.declined`). */
function declinedOf(issues: readonly Pick<IntakeIssueRow, "signature" | "context">[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const issue of issues) {
    const id = issue.context?.declined?.id;
    if (typeof id === "string" && id !== "") out.set(issue.signature, id);
  }
  return out;
}

function isBlocking(issue: Pick<IntakeIssueRow, "severity" | "status">): boolean {
  return issue.severity !== "warning" && issue.status !== "resolved";
}

function userOf(id: string | null | undefined): string | null {
  return typeof id === "string" && id.trim() !== "" ? id : null;
}

/** The engine over one database and a set of targets. */
export function createIntake(options: CreateIntakeOptions): Intake {
  const db = options.db;
  const maxRows = options.maxRows ?? 20_000;
  const maxFileChars = options.maxFileChars ?? 10_000_000;
  const claimTimeoutMs = options.claimTimeoutMs ?? 15 * 60_000;
  if (!Number.isInteger(claimTimeoutMs) || claimTimeoutMs < 1) throw new Error(`createIntake: claimTimeoutMs must be a whole number of ms (got ${String(claimTimeoutMs)})`);
  const clock = () => options.now?.() ?? new Date();
  const targets = new Map<string, IntakeTarget>();
  for (const target of options.targets) {
    if (targets.has(target.key)) throw new Error(`createIntake: two targets have the key ${JSON.stringify(target.key)}`);
    targets.set(target.key, target);
  }
  const ai = options.ai;
  const aiLimits = {
    maxCalls: ai?.maxCalls ?? INTAKE_AI_DEFAULTS.maxCalls,
    maxConcurrency: ai?.maxConcurrency ?? INTAKE_AI_DEFAULTS.maxConcurrency,
    timeoutMs: ai?.timeoutMs ?? INTAKE_AI_DEFAULTS.timeoutMs,
    maxTokens: ai?.maxTokens ?? INTAKE_AI_DEFAULTS.maxTokens,
    sampleRows: ai?.sampleRows ?? INTAKE_AI_DEFAULTS.sampleRows,
  };
  for (const [name, value] of Object.entries(aiLimits)) {
    if (!Number.isInteger(value) || value < (name === "maxCalls" || name === "sampleRows" ? 0 : 1)) {
      throw new Error(`createIntake: ai.${name} must be a whole number (got ${String(value)})`);
    }
  }
  if (ai?.context !== undefined && typeof ai.context !== "string") throw new Error("createIntake: ai.context is a sentence or two of text");
  if (ai?.minConfidence !== undefined && !PROPOSAL_CONFIDENCES.includes(ai.minConfidence)) {
    throw new Error(`createIntake: ai.minConfidence is "high", "medium" or "low" (got ${String(ai.minConfidence)})`);
  }
  const words = options.words;
  for (const [kind, said] of Object.entries(words?.closeSpelling ?? {})) {
    if (!(kind in CLOSE_SPELLING_WORDS)) throw new Error(`createIntake: words.closeSpelling has no "${kind}" (it has column, enum and ref)`);
    if (said !== undefined && typeof said !== "string" && typeof said !== "function") throw new Error(`createIntake: words.closeSpelling.${kind} is a sentence or a function that makes one`);
  }

  function targetFor(key: string): IntakeTarget {
    const target = targets.get(key);
    if (!target) throw new IntakeError("TARGET_UNKNOWN", "There's no import of that kind here.", { targetKey: key });
    return target;
  }

  async function logEvent(
    tenantId: string,
    uploadId: string | null,
    type: string,
    detail: Record<string, unknown> = {},
    extra: Partial<typeof intakeEvents.$inferInsert> = {},
  ): Promise<void> {
    await db.insert(intakeEvents).values({ tenantId, uploadId, type, detail, createdAt: clock(), ...extra });
  }

  async function loadUpload(tenantId: string, uploadId: string): Promise<IntakeUploadRow> {
    const [row] = await db
      .select()
      .from(intakeUploads)
      .where(and(eq(intakeUploads.id, uploadId), eq(intakeUploads.tenantId, tenantId)));
    if (!row) throw new IntakeError("NOT_FOUND", "That upload isn't here.", { uploadId });
    return row as IntakeUploadRow;
  }

  async function loadIssue(tenantId: string, issueId: string): Promise<IntakeIssueRow> {
    const [row] = await db
      .select()
      .from(intakeIssues)
      .where(and(eq(intakeIssues.id, issueId), eq(intakeIssues.tenantId, tenantId)));
    if (!row) throw new IntakeError("NOT_FOUND", "That issue isn't here.", { issueId });
    return row as IntakeIssueRow;
  }

  async function loadRows(tenantId: string, uploadId: string): Promise<IntakeRowRow[]> {
    return (await db
      .select()
      .from(intakeRows)
      .where(and(eq(intakeRows.uploadId, uploadId), eq(intakeRows.tenantId, tenantId)))
      .orderBy(asc(intakeRows.rowIndex))) as IntakeRowRow[];
  }

  async function loadIssues(tenantId: string, uploadId: string): Promise<IntakeIssueRow[]> {
    return (await db
      .select()
      .from(intakeIssues)
      .where(and(eq(intakeIssues.uploadId, uploadId), eq(intakeIssues.tenantId, tenantId)))) as IntakeIssueRow[];
  }

  async function loadRules(tenantId: string, targetKey: string): Promise<LearnedRule[]> {
    const rows = await db
      .select()
      .from(intakeRules)
      .where(and(eq(intakeRules.tenantId, tenantId), eq(intakeRules.targetKey, targetKey)));
    return rows.map((r) => ({ kind: r.kind, field: r.field, fromNormalized: r.fromNormalized, to: r.to }));
  }

  function checkRowsOf(rows: readonly IntakeRowRow[]): CheckRow[] {
    return rows.map((r) => ({
      rowIndex: r.rowIndex,
      line: r.line,
      raw: r.raw,
      ...(r.status === "committed" || r.status === "excluded" ? { status: r.status } : {}),
    }));
  }

  function fixesOf(issues: readonly IntakeIssueRow[]): AcceptedFix[] {
    return issues.map((i) => i.applied).filter((a): a is AcceptedFix => a !== null && a !== undefined);
  }

  function parseInput(input: { csv?: string; table?: UploadInput["table"] }): ParsedTable {
    if (typeof input.csv === "string") {
      if (input.csv.length > maxFileChars) {
        throw new IntakeError("FILE_TOO_LARGE", `That file is too big to check at once (the most is ${maxFileChars.toLocaleString("en-US")} characters). Split it and upload the parts.`);
      }
      return parseCsv(input.csv);
    }
    if (input.table && Array.isArray(input.table.headers) && Array.isArray(input.table.rows)) {
      const lines = input.table.lines;
      if (lines !== undefined) {
        if (!Array.isArray(lines) || lines.length !== input.table.rows.length || !lines.every((n) => Number.isInteger(n) && n > 0)) {
          throw new IntakeError("INVALID_INPUT", "Give one line number (a whole number above 0) for each row, or none.");
        }
      }
      return parseRows(input.table.headers, input.table.rows, lines ? { lines } : {});
    }
    throw new IntakeError("INVALID_INPUT", "Send the file as CSV text, or its cells as headers and rows.");
  }

  async function countsFor(tenantId: string, uploadId: string): Promise<IntakeCounts> {
    const rowCounts = await db
      .select({ status: intakeRows.status, n: sql<number>`count(*)::int` })
      .from(intakeRows)
      .where(and(eq(intakeRows.uploadId, uploadId), eq(intakeRows.tenantId, tenantId)))
      .groupBy(intakeRows.status);
    const issues = await db
      .select({ severity: intakeIssues.severity, status: intakeIssues.status })
      .from(intakeIssues)
      .where(and(eq(intakeIssues.uploadId, uploadId), eq(intakeIssues.tenantId, tenantId)));
    const [extra] = await db
      .select({
        held: sql<number>`count(*) filter (where ${intakeRows.status} in ('issue', 'deferred') and jsonb_array_length(${intakeRows.heldBy}) > 0)::int`,
        tidied: sql<number>`count(*) filter (where ${intakeRows.status} <> 'excluded' and jsonb_array_length(${intakeRows.cleanups}) > 0)::int`,
      })
      .from(intakeRows)
      .where(and(eq(intakeRows.uploadId, uploadId), eq(intakeRows.tenantId, tenantId)));
    const by = Object.fromEntries(rowCounts.map((r) => [r.status, Number(r.n)])) as Partial<Record<IntakeRowStatus, number>>;
    return {
      rows: rowCounts.reduce((sum, r) => sum + Number(r.n), 0),
      ok: by.ok ?? 0,
      fixed: by.fixed ?? 0,
      issue: by.issue ?? 0,
      deferred: by.deferred ?? 0,
      excluded: by.excluded ?? 0,
      committed: by.committed ?? 0,
      held: Number(extra?.held ?? 0),
      tidied: Number(extra?.tidied ?? 0),
      openIssues: issues.filter((i) => i.status !== "resolved").length,
      blockingIssues: issues.filter(isBlocking).length,
    };
  }

  /**
   * Run the checks over an upload and write what they found: the column
   * map, each waiting row's values and status, and the issue groups (new ones
   * open, vanished ones resolved, a returning one reopened). The upload must
   * be claimed ("checking") by the caller.
   */
  async function runCheck(upload: IntakeUploadRow, refCache: RefCache = new Map()): Promise<{ result: CheckResult; counts: IntakeCounts; blocking: boolean }> {
    const target = targetFor(upload.targetKey);
    const rows = await loadRows(upload.tenantId, upload.id);
    const existing = await loadIssues(upload.tenantId, upload.id);
    const rules = await loadRules(upload.tenantId, upload.targetKey);
    const result = await checkTable({
      target,
      headers: upload.headers,
      rows: checkRowsOf(rows),
      rules,
      fixes: fixesOf(existing),
      ctx: { tenantId: upload.tenantId, targetKey: upload.targetKey, uploadId: upload.id },
      refCache,
      declined: declinedOf(existing),
    });
    const now = clock();
    const checked = new Map(result.rows.map((r) => [r.rowIndex, r] as const));
    const rowUpdates = rows
      .filter((r) => r.status !== "committed" && r.status !== "excluded")
      .map((r) => {
        const c = checked.get(r.rowIndex);
        const status: IntakeRowStatus = !c ? r.status : c.blocked ? (r.status === "deferred" ? "deferred" : "issue") : c.fixed ? "fixed" : "ok";
        return {
          id: r.id,
          status,
          row_key: c?.rowKey ?? null,
          mapped: c ? c.values : null,
          extras: c ? c.extras : {},
          issue_signatures: c ? c.signatures : [],
          held_by: c ? c.heldBy : [],
          cleanups: c ? c.cleanups : [],
        };
      });
    const bySignature = new Map(existing.map((i) => [i.signature, i] as const));
    const seen = new Set<string>();
    const inserts: (typeof intakeIssues.$inferInsert)[] = [];
    const updates: Record<string, unknown>[] = [];
    for (const draft of result.issues) {
      seen.add(draft.signature);
      const base = {
        scope: draft.scope,
        kind: draft.kind,
        severity: draft.severity,
        row_index: draft.rowIndexes[0] ?? null,
        row_indexes: draft.rowIndexes,
        count: draft.rowIndexes.length,
        column: draft.column,
        field: draft.field,
        raw_value: draft.rawValue,
        message: draft.message,
        guidance: draft.guidance,
        context: draft.context,
      };
      const before = bySignature.get(draft.signature);
      const suggested = codeProposalFor(draft, target, words);
      if (before) {
        const reopened = before.status === "resolved";
        updates.push({ id: before.id, ...base, status: reopened ? "open" : before.status, clear_proposal: reopened, code_proposal: suggested });
      } else {
        inserts.push({
          uploadId: upload.id,
          tenantId: upload.tenantId,
          signature: draft.signature,
          scope: draft.scope,
          kind: draft.kind,
          severity: draft.severity,
          status: "open",
          rowIndex: draft.rowIndexes[0] ?? null,
          rowIndexes: [...draft.rowIndexes],
          count: draft.rowIndexes.length,
          column: draft.column,
          field: draft.field,
          rawValue: draft.rawValue,
          message: draft.message,
          guidance: draft.guidance,
          context: draft.context,
          ...(suggested ? { proposal: suggested } : {}),
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    const vanished = existing.filter((i) => !seen.has(i.signature) && i.status !== "resolved").map((i) => i.id);

    await db.transaction(async (tx) => {
      await tx.delete(intakeColumnMaps).where(and(eq(intakeColumnMaps.uploadId, upload.id), eq(intakeColumnMaps.tenantId, upload.tenantId)));
      if (result.columns.length > 0) {
        await tx.insert(intakeColumnMaps).values(
          result.columns.map((c: ColumnMatch) => ({
            uploadId: upload.id,
            tenantId: upload.tenantId,
            column: c.column,
            field: c.field,
            method: c.method,
            confidence: c.confidence,
            createdAt: now,
          })),
        );
      }
      for (const part of chunks(rowUpdates)) {
        await tx.execute(sql`
          update intake_row as r set
            status = x.status,
            row_key = x.row_key,
            mapped = x.mapped,
            extras = x.extras,
            issue_signatures = x.issue_signatures,
            held_by = x.held_by,
            cleanups = x.cleanups,
            updated_at = ${now.toISOString()}::timestamptz
          from jsonb_to_recordset(${JSON.stringify(part)}::jsonb)
            as x(id text, status text, row_key text, mapped jsonb, extras jsonb, issue_signatures jsonb, held_by jsonb, cleanups jsonb)
          where r.id = x.id and r.tenant_id = ${upload.tenantId}`);
      }
      for (const part of chunks(inserts)) await tx.insert(intakeIssues).values(part);
      for (const part of chunks(updates)) {
        await tx.execute(sql`
          update intake_issue as i set
            scope = x.scope,
            kind = x.kind,
            severity = x.severity,
            status = x.status,
            row_index = x.row_index,
            row_indexes = x.row_indexes,
            count = x.count,
            "column" = x."column",
            field = x.field,
            raw_value = x.raw_value,
            message = x.message,
            guidance = x.guidance,
            context = x.context,
            proposal = case when x.clear_proposal then x.code_proposal else coalesce(i.proposal, x.code_proposal) end,
            updated_at = ${now.toISOString()}::timestamptz
          from jsonb_to_recordset(${JSON.stringify(part)}::jsonb)
            as x(id text, scope text, kind text, severity text, status text, row_index int, row_indexes jsonb, count int,
                 "column" text, field text, raw_value text, message text, guidance text, context jsonb, clear_proposal boolean,
                 code_proposal jsonb)
          where i.id = x.id and i.tenant_id = ${upload.tenantId}`);
      }
      for (const part of chunks(vanished)) {
        await tx
          .update(intakeIssues)
          .set({ status: "resolved", updatedAt: now })
          .where(and(inArray(intakeIssues.id, part), eq(intakeIssues.tenantId, upload.tenantId)));
      }
    });
    const counts = await countsFor(upload.tenantId, upload.id);
    return { result, counts, blocking: counts.blockingIssues > 0 };
  }

  /**
   * Check, then let go of the claim: partially_committed once any row is in
   * (it stays an upload with rows imported), else needs_review when something
   * blocks, else ready.
   */
  async function checkAndRelease(upload: IntakeUploadRow, refCache?: RefCache): Promise<IntakeUploadRow> {
    const { counts, blocking } = await runCheck(upload, refCache);
    return transitionUpload(db, {
      tenantId: upload.tenantId,
      uploadId: upload.id,
      from: ["checking"],
      to: counts.committed > 0 ? "partially_committed" : blocking ? "needs_review" : "ready",
      patch: { counts },
      now: clock(),
    });
  }

  /**
   * A claim whose process died (killed mid-check or mid-commit) would hold the
   * upload forever. Once it's older than `claimTimeoutMs` it is let go, to
   * partially_committed when rows are already in, else needs_review (the next
   * check settles ready). The move is conditional on the claim still being
   * that old, so two requests can't both take it over.
   */
  async function releaseStaleClaim(upload: IntakeUploadRow): Promise<IntakeUploadRow> {
    if (upload.status !== "checking" && upload.status !== "committing") return upload;
    const cutoff = new Date(clock().getTime() - claimTimeoutMs);
    if (upload.updatedAt.getTime() >= cutoff.getTime()) return upload;
    const counts = await countsFor(upload.tenantId, upload.id);
    try {
      const released = await transitionUpload(db, {
        tenantId: upload.tenantId,
        uploadId: upload.id,
        from: [upload.status],
        to: counts.committed > 0 ? "partially_committed" : "needs_review",
        patch: { counts },
        staleBefore: cutoff,
        now: clock(),
      });
      await logEvent(upload.tenantId, upload.id, "claim_released", { status: upload.status, claimedAt: upload.updatedAt.toISOString(), to: released.status });
      return released;
    } catch (error) {
      if (error instanceof IntakeError && error.type === "STATUS_CONFLICT") return loadUpload(upload.tenantId, upload.id);
      throw error;
    }
  }

  /**
   * Claim a reviewable upload ("checking"), do `work`, re-check and let go.
   * If `work` throws, the upload goes back to the status it had.
   */
  async function underClaim<T>(
    tenantId: string,
    uploadId: string,
    work: (upload: IntakeUploadRow) => Promise<T>,
    refCache?: RefCache,
  ): Promise<{ value: T; upload: IntakeUploadRow }> {
    const before = await releaseStaleClaim(await loadUpload(tenantId, uploadId));
    const from = REVIEWABLE_STATUSES.includes(before.status) ? [before.status] : [...REVIEWABLE_STATUSES];
    const claimed = await transitionUpload(db, { tenantId, uploadId, from, to: "checking", now: clock() });
    let value: T;
    try {
      value = await work(claimed);
    } catch (error) {
      await transitionUpload(db, { tenantId, uploadId, from: ["checking"], to: before.status, now: clock() }).catch(() => undefined);
      throw error;
    }
    try {
      const fresh = await loadUpload(tenantId, uploadId);
      return { value, upload: await checkAndRelease(fresh, refCache) };
    } catch (error) {
      await transitionUpload(db, { tenantId, uploadId, from: ["checking"], to: before.status, now: clock() }).catch(() => undefined);
      throw error;
    }
  }

  /** What a sandbox re-check reads: the upload's rows, its issues (for the accepted fixes) and rules, and the "before" check, made once and shared. */
  interface VerifyData {
    readonly rows: readonly IntakeRowRow[];
    readonly issues: readonly IntakeIssueRow[];
    readonly rules: readonly LearnedRule[];
    readonly refCache: RefCache;
    before?: Promise<CheckResult>;
  }

  /**
   * RE-VERIFY (`verifyFix`, the pure re-check): the proposal in a sandbox over
   * every row of the upload, every fix already accepted, plus this one.
   * Whole upload, not just the group's rows: a batch check (a product's
   * variants, which may name at most three options between them) needs every
   * row of its group, or a right fix on one row looks like a broken group.
   * Nothing is written.
   */
  async function verifyProposal(
    upload: IntakeUploadRow,
    issue: EscalationIssue,
    proposal: Proposal,
    source: "ai" | "human",
    data: VerifyData,
  ): Promise<{ ok: true; fix: AcceptedFix } | { ok: false; reason: string }> {
    const check = {
      target: targetFor(upload.targetKey),
      headers: upload.headers,
      rows: checkRowsOf(data.rows),
      rules: data.rules,
      ctx: { tenantId: upload.tenantId, targetKey: upload.targetKey, uploadId: upload.id },
      refCache: data.refCache,
      declined: declinedOf(data.issues),
    };
    const fixes = fixesOf(data.issues);
    data.before ??= checkTable({ ...check, fixes });
    const verdict = await verifyFix({ check, fixes, issue, proposal, source, before: data.before });
    return verdict.ok ? { ok: true, fix: verdict.fix } : verdict;
  }

  function asEscalationIssue(row: IntakeIssueRow): EscalationIssue {
    return {
      signature: row.signature,
      kind: row.kind,
      scope: row.scope,
      column: row.column ?? null,
      field: row.field ?? null,
      rawValue: row.rawValue ?? null,
      rowIndexes: row.rowIndexes ?? [],
      message: row.message,
      guidance: row.guidance,
      context: row.context ?? { examples: [] },
    };
  }

  function downgrade(issue: EscalationIssue, reason: string, from: Proposal | null, model: string | null): StoredProposal {
    return {
      kind: "cannot_fix",
      sourceFixInstructions: `${issue.guidance} (${reason})`,
      source: "ai",
      applyable: false,
      advisory: false,
      reason,
      ...(from ? { downgradedFrom: from } : {}),
      ...(model ? { model } : {}),
    };
  }

  async function escalateClaimed(upload: IntakeUploadRow, userId: string | null, refCache: RefCache): Promise<Omit<EscalationResult, "upload" | "mayUseAi">> {
    const provider = ai!.provider;
    const model = provider.model ?? null;
    const target = targetFor(upload.targetKey);
    // Check first: a rule learned since the last check (on another upload) or
    // a record the host has added since settles what it can, for free, so the
    // AI only sees what still fails NOW.
    const { blocking } = await runCheck(upload, refCache);
    const rows = await loadRows(upload.tenantId, upload.id);
    const issues = await loadIssues(upload.tenantId, upload.id);
    const rules = await loadRules(upload.tenantId, upload.targetKey);
    const columns = mapColumns(target, upload.headers, rules, fixesOf(issues));
    const mappedFields = new Set(columns.filter((c) => c.field).map((c) => c.field!));

    // The same selection a recorded walkthrough makes (`escalationCandidates`):
    // open groups with no suggestion yet, blocking first; a warning only while
    // something blocks (an unmapped column may be the missing required one).
    void blocking;
    const candidates = escalationCandidates(
      target,
      issues.map((row) => ({ ...asEscalationIssue(row), severity: row.severity, status: row.status, hasProposal: Boolean(row.proposal), row })),
      mappedFields,
    ).map(({ issue, allow }) => ({ row: issue.row, issue, allow }));

    const outcomes: Partial<Record<AiCallOutcome, number>> = {};
    let calls = 0;
    let skippedForBudget = 0;
    const data: VerifyData = { rows, issues, rules, refCache };

    async function claimCall(): Promise<boolean> {
      const [claimed] = await db
        .update(intakeUploads)
        .set({ aiCalls: sql`${intakeUploads.aiCalls} + 1` })
        .where(and(eq(intakeUploads.id, upload.id), eq(intakeUploads.tenantId, upload.tenantId), sql`${intakeUploads.aiCalls} < ${aiLimits.maxCalls}`))
        .returning({ aiCalls: intakeUploads.aiCalls });
      return Boolean(claimed);
    }

    const samplesFor = (issue: EscalationIssue) => escalationSamples(issue, rows, aiLimits.sampleRows, upload.headers);

    // At most maxConcurrency calls in flight; a failed one never stops the rest.
    const settled = await settleWithLimit(candidates, aiLimits.maxConcurrency, async ({ row, issue, allow }) => {
      if (!(await claimCall())) {
        skippedForBudget += 1;
        return;
      }
      calls += 1;
      const prompt = buildEscalationPrompt(target, issue, allow, samplesFor(issue), ai!.context !== undefined ? { context: ai!.context } : {});
      const started = Date.now();
      let text: string | null = null;
      let usage = { inputTokens: 0, outputTokens: 0 };
      let outcome: AiCallOutcome = "error";
      let stored: StoredProposal | null = null;
      let status: IssueStatus = "open";
      let failure: string | null = null;
      let confidence: string | null = null;
      try {
        const reply = await withDeadline(aiLimits.timeoutMs, (signal) => provider.complete(prompt, { maxTokens: aiLimits.maxTokens, signal }));
        text = typeof reply?.text === "string" ? reply.text : "";
        usage = {
          inputTokens: Math.max(0, Math.trunc(Number(reply?.usage?.inputTokens) || 0)),
          outputTokens: Math.max(0, Math.trunc(Number(reply?.usage?.outputTokens) || 0)),
        };
      } catch (error) {
        failure = describeThrown(error);
        outcome = error instanceof DeadlineError ? "timeout" : "error";
      }
      // From here the call is paid for: whatever happens next, it is
      // metered (the event row and recordUsage) exactly once.
      try {
        if (text !== null) {
          const proposal = parseProposal(readModelJson(text));
          if (!proposal) {
            outcome = "unparseable";
            stored = downgrade(issue, "The AI's answer couldn't be read, so it wasn't used.", null, model);
            status = "needs_source_fix";
          } else {
            confidence = proposal.confidence ?? null;
            const allowed = checkAgainstAllowList(proposal, allow, target);
            const floor = ai!.minConfidence;
            if (!allowed.ok) {
              outcome = "rejected";
              stored = downgrade(issue, `The AI's suggestion wasn't used: ${allowed.reason}`, proposal, model);
              status = "needs_source_fix";
            } else if (allowed.proposal.kind !== "cannot_fix" && floor && !meetsConfidence(allowed.proposal.confidence, floor)) {
              // Below the host's floor: kept for the record, never offered.
              outcome = "downgraded";
              const said = allowed.proposal.confidence ? `it said ${allowed.proposal.confidence}` : "it didn't say how sure it was";
              stored = downgrade(issue, `The AI wasn't sure enough of its suggestion (${said}), so it wasn't used.`, allowed.proposal, model);
              status = "needs_source_fix";
            } else if (allowed.proposal.kind === "cannot_fix") {
              outcome = "cannot_fix";
              stored = { ...allowed.proposal, source: "ai", applyable: false, advisory: false, ...(model ? { model } : {}) };
              status = "needs_source_fix";
            } else if (isAdvisory(allowed.proposal)) {
              outcome = "advisory";
              stored = { ...allowed.proposal, source: "ai", applyable: false, advisory: true, ...(model ? { model } : {}) };
              status = "ai_proposed";
            } else {
              let verdict: Awaited<ReturnType<typeof verifyProposal>> | null = null;
              try {
                verdict = await verifyProposal(upload, issue, allowed.proposal, "ai", data);
              } catch (error) {
                // The re-check couldn't run (the host's lookup threw): an
                // answer that wasn't re-checked is never offered. The
                // group stays open; a later escalation may ask again.
                failure = `The re-check couldn't run: ${describeThrown(error)}`;
                outcome = "error";
              }
              if (verdict?.ok) {
                outcome = "applyable";
                stored = { ...allowed.proposal, source: "ai", applyable: true, advisory: false, ...(model ? { model } : {}) };
                status = "ai_proposed";
              } else if (verdict) {
                outcome = "downgraded";
                stored = downgrade(issue, verdict.reason, allowed.proposal, model);
                status = "needs_source_fix";
              }
            }
          }
        }
        const touched = await db
          .update(intakeIssues)
          .set({ aiAttempts: sql`${intakeIssues.aiAttempts} + 1`, updatedAt: clock(), ...(stored ? { proposal: stored, status } : {}) })
          // The answer lands only on a group that is still waiting for one:
          // a person's decision made meanwhile is never overwritten.
          .where(and(eq(intakeIssues.id, row.id), eq(intakeIssues.tenantId, upload.tenantId), eq(intakeIssues.status, "open"), isNull(intakeIssues.proposal)))
          .returning({ id: intakeIssues.id });
        if (touched.length === 0) {
          await db
            .update(intakeIssues)
            .set({ aiAttempts: sql`${intakeIssues.aiAttempts} + 1`, updatedAt: clock() })
            .where(and(eq(intakeIssues.id, row.id), eq(intakeIssues.tenantId, upload.tenantId)));
        }
      } finally {
        const ms = Date.now() - started;
        outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
        const costMicros = ai!.rates ? aiCostMicros(usage, ai!.rates) : null;
        await logEvent(
          upload.tenantId,
          upload.id,
          "ai_call",
          { outcome, kind: issue.kind, ...(confidence ? { confidence } : {}), ...(failure ? { error: failure.slice(0, 300) } : {}) },
          { issueSignature: issue.signature, model, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, ms, costMicros, createdBy: userId },
        );
        if (ai!.recordUsage) {
          try {
            await ai!.recordUsage({
              tenantId: upload.tenantId,
              uploadId: upload.id,
              signature: issue.signature,
              model,
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              ms,
              costMicros,
              outcome,
            });
          } catch {
            /* a broken recorder must not lose the answer; the event row has it */
          }
        }
      }
    });
    // Every call has finished (and been metered) before the claim is let go.
    const failed = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) throw failed.reason;
    const [after] = await db
      .select({ aiCalls: intakeUploads.aiCalls })
      .from(intakeUploads)
      .where(and(eq(intakeUploads.id, upload.id), eq(intakeUploads.tenantId, upload.tenantId)));
    return {
      eligible: candidates.length,
      calls,
      outcomes,
      skippedForBudget,
      budget: { used: after?.aiCalls ?? upload.aiCalls, limit: aiLimits.maxCalls },
    };
  }

  async function escalateIssues(input: Scope & { mayUseAi: boolean; userId?: string | null }): Promise<EscalationResult> {
    const upload = await loadUpload(input.tenantId, input.uploadId);
    targetFor(upload.targetKey);
    const userId = userOf(input.userId);
    // FAIL CLOSED: only a literal `true` and a provider send anything.
    if (input.mayUseAi !== true || !ai) {
      await logEvent(upload.tenantId, upload.id, "ai_off", { reason: input.mayUseAi !== true ? "not_allowed" : "no_provider" }, { createdBy: userId });
      const blocking = upload.counts.blockingIssues > 0;
      const open = (await loadIssues(upload.tenantId, upload.id)).filter((i) => i.status === "open" && !i.proposal && (blocking || i.severity !== "warning")).length;
      return {
        upload: toSummary(upload),
        mayUseAi: false,
        eligible: open,
        calls: 0,
        outcomes: {},
        skippedForBudget: 0,
        budget: { used: upload.aiCalls, limit: aiLimits.maxCalls },
      };
    }
    const refCache: RefCache = new Map();
    const { value, upload: released } = await underClaim(input.tenantId, input.uploadId, (claimed) => escalateClaimed(claimed, userId, refCache), refCache);
    if (value.calls === 0 && value.skippedForBudget > 0) {
      throw new IntakeError("AI_BUDGET_EXCEEDED", `This upload has used all ${aiLimits.maxCalls} of its AI checks. What's left keeps its own instructions; fix those rows in the file, or decide them by hand.`, {
        uploadId: upload.id,
        used: value.budget.used,
        limit: value.budget.limit,
      });
    }
    return { upload: toSummary(released), mayUseAi: true, ...value };
  }

  async function issueView(tenantId: string, issueId: string): Promise<IssueGroup> {
    return toIssueGroup(await loadIssue(tenantId, issueId));
  }

  async function upload(input: UploadInput): Promise<UploadSummary> {
    const target = targetFor(input.targetKey);
    const userId = userOf(input.userId);
    const table = parseInput(input);
    if (table.rows.length > maxRows) {
      throw new IntakeError("FILE_TOO_LARGE", `That file has ${table.rows.length.toLocaleString("en-US")} rows; the most one upload can hold is ${maxRows.toLocaleString("en-US")}. Split it and upload the parts.`);
    }
    const now = clock();
    const hash = await contentHash(typeof input.csv === "string" ? input.csv : JSON.stringify(input.table ?? null));
    const headers = table.headers.filter((h) => !(INTAKE_COLUMNS as readonly string[]).includes(h));
    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(intakeUploads)
        .values({
          tenantId: input.tenantId,
          targetKey: target.key,
          fileName: (input.fileName ?? "").slice(0, 300),
          contentHash: hash,
          status: "uploaded",
          headers,
          createdBy: userId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      const uploadRow = row as IntakeUploadRow;
      const heldRows = table.rows.map((cells, rowIndex) => ({
        uploadId: uploadRow.id,
        tenantId: input.tenantId,
        rowIndex,
        line: table.lines[rowIndex] ?? rowIndex + 2,
        raw: Object.fromEntries(table.headers.map((h, i) => [h, cells[i] ?? ""] as const).filter(([h]) => headers.includes(h))),
        status: "issue" as const,
        createdAt: now,
        updatedAt: now,
      }));
      for (const part of chunks(heldRows)) await tx.insert(intakeRows).values(part);
      return uploadRow;
    });
    await logEvent(input.tenantId, created.id, "uploaded", { fileName: created.fileName, rows: table.rows.length, columns: headers.length }, { createdBy: userId });
    if (headers.length === 0 || table.rows.length === 0) {
      const unreadable =
        headers.length === 0
          ? "No row in the file looks like column headings. Put the headings in the first row and upload it again."
          : "The file has headings but no rows under them.";
      await transitionUpload(db, { tenantId: input.tenantId, uploadId: created.id, from: ["uploaded"], to: "failed", patch: { error: unreadable }, now: clock() });
      throw new IntakeError("PARSE_FAILED", unreadable, { uploadId: created.id });
    }
    await transitionUpload(db, {
      tenantId: input.tenantId,
      uploadId: created.id,
      from: ["uploaded"],
      to: "parsed",
      patch: { counts: { ...EMPTY_COUNTS, rows: table.rows.length, issue: table.rows.length } },
      now: clock(),
    });
    const checking = await transitionUpload(db, { tenantId: input.tenantId, uploadId: created.id, from: ["parsed"], to: "checking", now: clock() });
    try {
      const released = await checkAndRelease(checking);
      await logEvent(input.tenantId, created.id, "checked", { counts: released.counts }, { createdBy: userId });
      return toSummary(released);
    } catch (error) {
      await transitionUpload(db, {
        tenantId: input.tenantId,
        uploadId: created.id,
        from: ["checking"],
        to: "failed",
        patch: { error: "The checks couldn't finish. Try the upload again." },
        now: clock(),
      }).catch(() => undefined);
      throw error;
    }
  }

  async function decide(
    input: { tenantId: string; issueId: string; userId?: string | null | undefined },
    status: IssueStatus,
    proposal: StoredProposal | null | undefined,
    eventType: string,
    detail: Record<string, unknown>,
  ): Promise<ReviewResult> {
    const issue = await loadIssue(input.tenantId, input.issueId);
    const userId = userOf(input.userId);
    if (issue.status === "resolved") throw new IntakeError("INVALID_INPUT", "That problem is already gone; there's nothing to decide.", { issueId: issue.id });
    /** `onlyIfReviewable`: write only while the upload is reviewable, in the same statement (no claim, so no read-then-write gap). */
    const write = async (onlyIfReviewable: boolean): Promise<boolean> => {
      const reviewable = db
        .select({ id: intakeUploads.id })
        .from(intakeUploads)
        .where(and(eq(intakeUploads.id, issue.uploadId), eq(intakeUploads.tenantId, input.tenantId), inArray(intakeUploads.status, [...REVIEWABLE_STATUSES])));
      const written = await db
        .update(intakeIssues)
        .set({
          status,
          decidedBy: userId,
          decidedAt: clock(),
          updatedAt: clock(),
          applied: null,
          ...(proposal !== undefined ? { proposal } : {}),
        })
        .where(and(eq(intakeIssues.id, issue.id), eq(intakeIssues.tenantId, input.tenantId), ...(onlyIfReviewable ? [inArray(intakeIssues.uploadId, reviewable)] : [])))
        .returning({ id: intakeIssues.id });
      if (written.length === 0) return false;
      await logEvent(input.tenantId, issue.uploadId, eventType, { issueId: issue.id, kind: issue.kind, ...detail }, { issueSignature: issue.signature, createdBy: userId });
      return true;
    };
    let uploadRow: IntakeUploadRow;
    if (issue.applied) {
      // Undoing an accepted fix changes what the rows are: re-check under a claim.
      uploadRow = (await underClaim(input.tenantId, issue.uploadId, () => write(false))).upload;
    } else {
      await releaseStaleClaim(await loadUpload(input.tenantId, issue.uploadId));
      if (!(await write(true))) {
        const latest = await loadUpload(input.tenantId, issue.uploadId);
        throw new IntakeError("STATUS_CONFLICT", "This upload can't be changed now.", { uploadId: latest.id, status: latest.status, expected: [...REVIEWABLE_STATUSES] });
      }
      const counts = await countsFor(input.tenantId, issue.uploadId);
      // Not while someone holds a claim: its own release writes the counts, and its claim time must stay its own.
      await db
        .update(intakeUploads)
        .set({ counts, updatedAt: clock() })
        .where(and(eq(intakeUploads.id, issue.uploadId), eq(intakeUploads.tenantId, input.tenantId), inArray(intakeUploads.status, [...REVIEWABLE_STATUSES])));
      uploadRow = await loadUpload(input.tenantId, issue.uploadId);
    }
    return { issue: await issueView(input.tenantId, issue.id), upload: toSummary(uploadRow), remembered: false };
  }

  /**
   * Commit the upload's ready rows. `only` (row ids) narrows a partial commit
   * to those rows (a correction imports the rows IT made ready); an atomic
   * target always goes all or nothing.
   */
  async function commitRows(input: Scope & { userId?: string | null }, only?: ReadonlySet<string>): Promise<CommitResult> {
    const { tenantId, uploadId } = input;
    const userId = userOf(input.userId);
    const before = await releaseStaleClaim(await loadUpload(tenantId, uploadId));
    const target = targetFor(before.targetKey);
    // THE CLAIM: one UPDATE … WHERE status IN (…) RETURNING. A second commit
    // (or a correction) arriving now finds "committing" and is refused.
    await transitionUpload(db, { tenantId, uploadId, from: [...REVIEWABLE_STATUSES], to: "committing", now: clock() });
    const previous = REVIEWABLE_STATUSES.includes(before.status) ? before.status : "needs_review";
    const letGo = async (to: UploadStatus) => {
      const counts = await countsFor(tenantId, uploadId);
      return transitionUpload(db, { tenantId, uploadId, from: ["committing"], to, patch: { counts }, now: clock() });
    };
    try {
      const rows = (await loadRows(tenantId, uploadId)).filter((r) => WAITING.includes(r.status));
      const issues = await loadIssues(tenantId, uploadId);
      const blockingIssues = issues.filter(isBlocking);
      const allReady = rows.filter((r) => r.status === "ok" || r.status === "fixed");
      // Whole groups only (`commitTogether`): `only` widens to every ready row
      // of a group it touches, and a group with a row still waiting stays out.
      const candidates = rows.map((r) => ({ id: r.id, status: r.status, values: r.mapped ?? null, row: r }));
      const ready = selectCommitRows(target, candidates, only && target.commitMode === "partial" ? only : undefined).map((c) => c.row);
      const blocked = rows.filter((r) => r.status === "issue" || r.status === "deferred");
      if (target.commitMode === "atomic" && (blocked.length > 0 || blockingIssues.length > 0)) {
        const blocking: BlockingIssueSummary[] = blockingIssues.map((i) => ({ issueId: i.id, kind: i.kind, severity: i.severity, count: i.count, message: i.message }));
        await letGo(previous);
        await logEvent(tenantId, uploadId, "commit_blocked", { blocking: blocking.length, rows: blocked.length }, { createdBy: userId });
        throw new IntakeError(
          "BATCH_BLOCKED",
          `Nothing was imported: this import is all or nothing, and ${blockingIssues.length === 1 ? "one problem keeps" : `${blockingIssues.length} problems keep`} ${blocked.length === 1 ? "a row" : `${blocked.length} rows`} out. Fix ${blockingIssues.length === 1 ? "it" : "them"}, then import again.`,
          { uploadId, blocking, blockedRows: blocked.length },
        );
      }
      const readyRows: ReadyRow[] = ready.map((r) => ({
        rowIndex: r.rowIndex,
        line: r.line,
        rowKey: r.rowKey ?? `#${r.line}`,
        values: r.mapped ?? {},
        extras: r.extras ?? {},
      }));
      const now = clock();
      await db.transaction(async (tx) => {
        if (readyRows.length > 0) {
          await target.commit(readyRows, { tenantId, targetKey: target.key, uploadId, userId, db: tx });
          for (const part of chunks(ready.map((r) => r.id))) {
            await tx
              .update(intakeRows)
              .set({ status: "committed", committedAt: now, updatedAt: now })
              .where(and(inArray(intakeRows.id, part), eq(intakeRows.tenantId, tenantId)));
          }
        }
        for (const part of chunks(blocked.filter((r) => r.status === "issue").map((r) => r.id))) {
          await tx
            .update(intakeRows)
            .set({ status: "deferred", updatedAt: now })
            .where(and(inArray(intakeRows.id, part), eq(intakeRows.tenantId, tenantId)));
        }
      });
      const counts = await countsFor(tenantId, uploadId);
      // Rows still waiting: the blocked ones, and ready ones a narrowed commit left for a person.
      const left = blocked.length + (allReady.length - ready.length);
      const final: UploadStatus = left === 0 ? "committed" : counts.committed > 0 ? "partially_committed" : previous;
      const done = await transitionUpload(db, {
        tenantId,
        uploadId,
        from: ["committing"],
        to: final,
        patch: { counts, ...(readyRows.length > 0 ? { committedAt: now } : {}) },
        now: clock(),
      });
      await logEvent(tenantId, uploadId, "committed", { committed: readyRows.length, deferred: blocked.length, status: final }, { createdBy: userId });
      return { upload: toSummary(done), committed: readyRows.length, deferred: blocked.length };
    } catch (error) {
      if (error instanceof IntakeError && error.type === "BATCH_BLOCKED") throw error;
      await letGo(previous).catch(() => undefined);
      const writerSaid = describeThrown(error).slice(0, 500);
      await logEvent(tenantId, uploadId, "commit_failed", { error: writerSaid }, { createdBy: userId }).catch(() => undefined);
      throw new IntakeError("COMMIT_FAILED", "The rows couldn't be saved, so nothing was imported. Try again; if it keeps failing, tell whoever runs the site.", {
        uploadId,
        reason: writerSaid,
      });
    }
  }

  /**
   * A corrected file for an upload's waiting rows. Each line is matched to a
   * row: by `_row` (the line an exported row came from) when the key agrees or
   * was itself the thing corrected, else by the row key, computed by the same
   * checks that keyed the upload's rows.
   */
  async function corrections(
    input: Scope & Omit<UploadInput, "tenantId" | "targetKey"> & { mayUseAi?: boolean; commit?: boolean },
  ): Promise<CorrectionsResult> {
    const { tenantId, uploadId } = input;
    const userId = userOf(input.userId);
    const existing = await loadUpload(tenantId, uploadId);
    const target = targetFor(existing.targetKey);
    const table = parseInput(input);
    if (table.headers.length === 0 || table.rows.length === 0) {
      throw new IntakeError("PARSE_FAILED", "The corrected file has no rows under its headings.", { uploadId });
    }
    if (table.rows.length > maxRows) throw new IntakeError("FILE_TOO_LARGE", "The corrected file has more rows than an upload can hold.", { uploadId });
    const replaced: number[] = [];
    const replacedIds = new Set<string>();
    const unmatched: number[] = [];
    const alreadyCommitted: number[] = [];
    const duplicates: number[] = [];
    const refCache: RefCache = new Map();
    let importStarted = false;
    const { upload: released } = await underClaim(
      tenantId,
      uploadId,
      async (claimed) => {
        const rows = await loadRows(tenantId, uploadId);
        importStarted = rows.some((r) => r.status === "committed");
        const issues = await loadIssues(tenantId, uploadId);
        const rules = await loadRules(tenantId, claimed.targetKey);
        const dataHeaders = table.headers.filter((h) => !(INTAKE_COLUMNS as readonly string[]).includes(h));
        const rowColumn = table.headers.indexOf("_row");
        const lines = table.rows.map((cells, i) => {
          const raw: Record<string, string> = {};
          table.headers.forEach((h, c) => {
            // A cell the export guarded with a ' comes back as it was uploaded.
            if (dataHeaders.includes(h)) raw[h] = unguardCsvCell(cells[c] ?? "");
          });
          const named = rowColumn >= 0 && (cells[rowColumn] ?? "").trim() !== "" ? Number((cells[rowColumn] ?? "").trim()) : NaN;
          return { line: table.lines[i] ?? i + 2, raw, rowRef: Number.isInteger(named) && named > 0 ? named : null };
        });
        // Each line's key, by the same checks (and the same accepted fixes and
        // rules) that keyed the upload's rows: "1.0" finds the row keyed "1".
        let keys: (string | null)[];
        if (target.rowKey.length > 0) {
          const keyed = await checkTable({
            target,
            headers: dataHeaders,
            rows: lines.map((l, i) => ({ rowIndex: i, line: l.line, raw: l.raw })),
            rules,
            // A fix pinned to rows names the upload's rows, not this file's.
            fixes: fixesOf(issues).filter((f) => !f.rows || f.rows.length === 0),
            ctx: { tenantId, targetKey: claimed.targetKey, uploadId },
            refCache,
          });
          const keyOf = new Map(keyed.rows.map((r) => [r.rowIndex, r.rowKey] as const));
          keys = lines.map((_, i) => keyOf.get(i) ?? null);
        } else keys = lines.map((l) => (l.rowRef !== null ? `#${l.rowRef}` : null));
        const byKey = new Map<string, IntakeRowRow>();
        const byLine = new Map<number, IntakeRowRow>();
        // A line shared by two waiting rows (a reader built both from one
        // source line) can't name either: those lines match by key instead.
        const sharedLines = new Set<number>();
        const waitingLines = new Set<number>();
        for (const r of rows) {
          if (r.status === "issue" || r.status === "deferred") {
            if (waitingLines.has(r.line)) sharedLines.add(r.line);
            waitingLines.add(r.line);
          }
        }
        for (const r of rows) {
          const key = target.rowKey.length > 0 ? r.rowKey : `#${r.line}`;
          if (key) byKey.set(key, r);
          if (!sharedLines.has(r.line)) byLine.set(r.line, r);
        }
        const now = clock();
        const writes: { id: string; raw: Record<string, string> }[] = [];
        lines.forEach(({ line, raw, rowRef }, i) => {
          const key = keys[i] ?? null;
          let match = key ? byKey.get(key) : undefined;
          if (target.rowKey.length > 0 && rowRef !== null) {
            // `_row` names the waiting row this line was exported from. It wins
            // when the key agrees, when either side has no key (an empty key is
            // what's being fixed), or when the line's key names no row (the key
            // itself was corrected). A key naming a DIFFERENT row keeps it.
            const named = byLine.get(rowRef);
            if (
              named &&
              (named.status === "issue" || named.status === "deferred") &&
              (key === null || named.rowKey === null || named.rowKey === key || !byKey.has(key))
            ) {
              match = named;
            }
          }
          if (!match) return void unmatched.push(line);
          if (match.status === "committed") return void alreadyCommitted.push(line);
          if (match.status === "excluded") return void unmatched.push(line);
          if (replacedIds.has(match.id)) return void duplicates.push(line);
          replacedIds.add(match.id);
          writes.push({ id: match.id, raw });
          replaced.push(line);
        });
        for (const part of chunks(writes)) {
          await db.execute(sql`
            update intake_row as r set raw = x.raw, updated_at = ${now.toISOString()}::timestamptz
            from jsonb_to_recordset(${JSON.stringify(part)}::jsonb) as x(id text, raw jsonb)
            where r.id = x.id and r.tenant_id = ${tenantId} and r.upload_id = ${uploadId}`);
        }
        const headers = [...claimed.headers, ...dataHeaders.filter((h) => !claimed.headers.includes(h))];
        if (headers.length !== claimed.headers.length) {
          await db.update(intakeUploads).set({ headers, updatedAt: now }).where(and(eq(intakeUploads.id, uploadId), eq(intakeUploads.tenantId, tenantId)));
        }
        await logEvent(
          tenantId,
          uploadId,
          "corrections_uploaded",
          { fileName: (input.fileName ?? "").slice(0, 300), replaced: replaced.length, unmatched: unmatched.length, alreadyCommitted: alreadyCommitted.length, duplicates: duplicates.length },
          { createdBy: userId },
        );
      },
      refCache,
    );
    // The AI only on what still fails after the corrections, and only when allowed.
    let escalation: EscalationResult | null = null;
    if (input.mayUseAi === true && ai && released.counts.openIssues > 0) {
      try {
        escalation = await escalateIssues({ tenantId, uploadId, mayUseAi: true, userId });
      } catch (error) {
        if (!(error instanceof IntakeError && error.type === "AI_BUDGET_EXCEEDED")) throw error;
      }
    }
    // A correction finishes an import a person already started (rows of this
    // upload are in), and brings in only the rows THIS file made ready (with
    // the rest of their group, for a target that commits together). It never
    // starts an import, so rows nobody committed aren't handed to the writer.
    // An atomic target never has rows in until all of them go, so its
    // corrections only fix; a person imports.
    let commit: CommitResult | null = null;
    if (input.commit !== false && importStarted && replacedIds.size > 0) {
      const latest = await loadUpload(tenantId, uploadId);
      const nowReady = (await loadRows(tenantId, uploadId)).filter((r) => replacedIds.has(r.id) && (r.status === "ok" || r.status === "fixed"));
      if (nowReady.length > 0 && REVIEWABLE_STATUSES.includes(latest.status)) {
        commit = await commitRows({ tenantId, uploadId, userId }, new Set(nowReady.map((r) => r.id)));
      }
    }
    const final = await loadUpload(tenantId, uploadId);
    return { upload: toSummary(final), replaced: replaced.length, unmatched, alreadyCommitted, duplicates, escalation, commit };
  }

  async function exportDeferred(tenantId: string, uploadId: string): Promise<string> {
    const uploadRow = await loadUpload(tenantId, uploadId);
    const target = targetFor(uploadRow.targetKey);
    const rows = (await loadRows(tenantId, uploadId)).filter((r) => r.status === "deferred" || r.status === "issue");
    const issues = (await loadIssues(tenantId, uploadId)).filter((i) => i.status !== "resolved");
    return buildDeferredCsv(
      uploadRow.headers as string[],
      rows.map((r) => ({ line: r.line, raw: r.raw, issueSignatures: r.issueSignatures ?? [], heldBy: r.heldBy ?? [] })),
      issues.map((i) => ({ signature: i.signature, message: i.message, guidance: i.guidance, proposal: i.proposal ?? null })),
      { noun: target.commitTogether?.noun ?? "group" },
    );
  }

  const engine: Intake = {
    targets: [...targets.values()],
    target: targetFor,
    upload,

    async getUpload({ tenantId, uploadId }) {
      const [row] = await db
        .select()
        .from(intakeUploads)
        .where(and(eq(intakeUploads.id, uploadId), eq(intakeUploads.tenantId, tenantId)));
      if (!row) return null;
      const columns = await db
        .select()
        .from(intakeColumnMaps)
        .where(and(eq(intakeColumnMaps.uploadId, uploadId), eq(intakeColumnMaps.tenantId, tenantId)));
      const order = new Map((row.headers as string[]).map((h, i) => [h, i] as const));
      return {
        ...toSummary(row as IntakeUploadRow),
        headers: row.headers as string[],
        columns: columns
          .sort((a, b) => (order.get(a.column) ?? 0) - (order.get(b.column) ?? 0))
          .map((c) => ({ column: c.column, field: c.field ?? null, method: c.method, confidence: c.confidence })),
      };
    },

    async listUploads({ tenantId, targetKey, limit }) {
      const rows = await db
        .select()
        .from(intakeUploads)
        .where(targetKey ? and(eq(intakeUploads.tenantId, tenantId), eq(intakeUploads.targetKey, targetKey)) : eq(intakeUploads.tenantId, tenantId))
        .orderBy(desc(intakeUploads.createdAt))
        .limit(Math.min(Math.max(1, Math.trunc(limit ?? 50)), 200));
      return rows.map((r) => toSummary(r as IntakeUploadRow));
    },

    async listIssues({ tenantId, uploadId, includeResolved }) {
      await loadUpload(tenantId, uploadId);
      const rows = await loadIssues(tenantId, uploadId);
      const rank = (s: IssueSeverity) => (s === "batch_blocking" ? 0 : s === "row_blocking" ? 1 : 2);
      return rows
        .filter((r) => includeResolved || r.status !== "resolved")
        .sort((a, b) => rank(a.severity) - rank(b.severity) || b.count - a.count || a.signature.localeCompare(b.signature))
        .map(toIssueGroup);
    },

    async listRows({ tenantId, uploadId, status, offset, limit }) {
      await loadUpload(tenantId, uploadId);
      const rows = await db
        .select()
        .from(intakeRows)
        .where(and(eq(intakeRows.uploadId, uploadId), eq(intakeRows.tenantId, tenantId), ...(status ? [eq(intakeRows.status, status)] : [])))
        .orderBy(asc(intakeRows.rowIndex))
        .offset(Math.max(0, Math.trunc(offset ?? 0)))
        .limit(Math.min(Math.max(1, Math.trunc(limit ?? 100)), 1000));
      return rows.map((r) => ({
        id: r.id,
        rowIndex: r.rowIndex,
        line: r.line,
        rowKey: r.rowKey ?? null,
        status: r.status,
        raw: r.raw,
        values: r.mapped ?? null,
        extras: r.extras ?? {},
        issueSignatures: r.issueSignatures ?? [],
        heldBy: r.heldBy ?? [],
      }));
    },

    async recheck({ tenantId, uploadId }) {
      return toSummary((await underClaim(tenantId, uploadId, async () => undefined)).upload);
    },

    escalateIssues,

    async acceptProposal(input) {
      const issue = await loadIssue(input.tenantId, input.issueId);
      const userId = userOf(input.userId);
      if (issue.status === "resolved") throw new IntakeError("INVALID_INPUT", "That problem is already gone; there's nothing to accept.", { issueId: issue.id });
      let remembered = false;
      const refCache: RefCache = new Map();
      const { upload: released } = await underClaim(
        input.tenantId,
        issue.uploadId,
        async (claimed) => {
          const target = targetFor(claimed.targetKey);
          const human = input.proposal !== undefined && input.proposal !== null;
          let proposal: Proposal;
          if (human) {
            const parsed = parseProposal(input.proposal);
            if (!parsed) throw new IntakeError("INVALID_PROPOSAL", "That isn't a fix this import understands.", { issueId: issue.id });
            const rules = await loadRules(claimed.tenantId, claimed.targetKey);
            const issues = await loadIssues(claimed.tenantId, claimed.id);
            const mapped = new Set(mapColumns(target, claimed.headers, rules, fixesOf(issues)).filter((c) => c.field).map((c) => c.field!));
            const allow = allowListFor(target, asEscalationIssue(issue), mapped);
            if (!allow) {
              throw new IntakeError("INVALID_PROPOSAL", "This problem can't be fixed here; it has to be fixed in the file (or the rows left out).", { issueId: issue.id });
            }
            const allowed = checkAgainstAllowList(parsed, allow, target);
            if (!allowed.ok) throw new IntakeError("INVALID_PROPOSAL", allowed.reason, { issueId: issue.id, reason: allowed.reason });
            proposal = allowed.proposal;
          } else {
            const stored = issue.proposal;
            if (!stored) throw new IntakeError("INVALID_PROPOSAL", "There's no suggestion on this problem to accept.", { issueId: issue.id });
            if (stored.kind === "cannot_fix") {
              throw new IntakeError("INVALID_PROPOSAL", "There's nothing to apply: this has to be fixed in the file.", { issueId: issue.id, reason: stored.reason ?? null });
            }
            const { source: _s, applyable: _a, advisory: _v, reason: _r, downgradedFrom: _d, model: _m, ...plain } = stored as StoredProposal & Record<string, unknown>;
            proposal = plain as unknown as Proposal;
          }
          if (proposal.kind === "cannot_fix") {
            throw new IntakeError("INVALID_PROPOSAL", "A \"cannot fix\" isn't something to accept; mark it as needing a fix in the file instead.", { issueId: issue.id });
          }
          const advisory = isAdvisory(proposal);
          // A close spelling code found is a person's fix once they say yes.
          const fixAuthor: "ai" | "human" = human || issue.proposal?.source !== "ai" ? "human" : "ai";
          let fix: AcceptedFix = { proposal, signature: issue.signature, source: fixAuthor, ...(proposal.kind === "transform" && proposal.rows ? { rows: proposal.rows } : {}) };
          if (!advisory) {
            const rows = await loadRows(claimed.tenantId, claimed.id);
            const issues = await loadIssues(claimed.tenantId, claimed.id);
            const rules = await loadRules(claimed.tenantId, claimed.targetKey);
            // The group as it stands now (a correction may have changed its rows since it was read).
            const current = issues.find((i) => i.id === issue.id) ?? issue;
            const verdict = await verifyProposal(claimed, asEscalationIssue(current), proposal, fixAuthor, { rows, issues, rules, refCache });
            if (!verdict.ok) throw new IntakeError("INVALID_PROPOSAL", verdict.reason, { issueId: issue.id, reason: verdict.reason });
            fix = verdict.fix;
          }
          const stored: StoredProposal = human ? { ...proposal, source: "human", applyable: !advisory, advisory } : (issue.proposal as StoredProposal);
          if (proposal.kind === "leave_out") {
            // The one fix that changes which rows there are: the re-check found
            // these rows still waiting, and only now, with a person's yes, are
            // they left out (as excludeRows would).
            const leaving = [...(fix.rows ?? [])];
            for (const part of chunks(leaving)) {
              await db
                .update(intakeRows)
                .set({ status: "excluded", updatedAt: clock() })
                .where(and(eq(intakeRows.uploadId, claimed.id), eq(intakeRows.tenantId, input.tenantId), inArray(intakeRows.rowIndex, part), inArray(intakeRows.status, [...WAITING])));
            }
            await logEvent(claimed.tenantId, claimed.id, "rows_excluded", { rowIndexes: leaving.slice(0, 1000), count: leaving.length, issueId: issue.id }, { issueSignature: issue.signature, createdBy: userId });
          }
          await db
            .update(intakeIssues)
            .set({ status: "accepted", applied: fix, proposal: stored, decidedBy: userId, decidedAt: clock(), updatedAt: clock() })
            .where(and(eq(intakeIssues.id, issue.id), eq(intakeIssues.tenantId, input.tenantId)));
          await logEvent(claimed.tenantId, claimed.id, "proposal_accepted", { issueId: issue.id, kind: proposal.kind, source: fixAuthor, advisory }, { issueSignature: issue.signature, createdBy: userId });
          if (input.remember === true && (proposal.kind === "remap_column" || proposal.kind === "map_value")) {
            const rule =
              proposal.kind === "remap_column"
                ? { kind: "column_alias" as const, field: "", fromNormalized: matchKey(proposal.column), to: proposal.field }
                : { kind: "value_alias" as const, field: proposal.field, fromNormalized: matchKey(proposal.raw), to: proposal.refId ?? proposal.value ?? "" };
            if (rule.fromNormalized !== "" && rule.to !== "") {
              const ruleSource = fixAuthor === "ai" ? ("ai_accepted" as const) : ("human" as const);
              await db
                .insert(intakeRules)
                .values({ tenantId: claimed.tenantId, targetKey: claimed.targetKey, ...rule, createdBy: userId, source: ruleSource, createdAt: clock() })
                .onConflictDoUpdate({
                  target: [intakeRules.tenantId, intakeRules.targetKey, intakeRules.kind, intakeRules.field, intakeRules.fromNormalized],
                  set: { to: rule.to, source: ruleSource, createdBy: userId, createdAt: clock() },
                });
              remembered = true;
              await logEvent(claimed.tenantId, claimed.id, "rule_learned", { ...rule, source: ruleSource }, { issueSignature: issue.signature, createdBy: userId });
            }
          }
        },
        refCache,
      );
      return { issue: await issueView(input.tenantId, issue.id), upload: toSummary(released), remembered };
    },

    async rejectProposal(input) {
      const note = input.note ? { note: String(input.note).slice(0, 1000) } : {};
      const issue = await loadIssue(input.tenantId, input.issueId);
      const suggestion = issue.proposal?.source === "code" && issue.status === "open" && !issue.applied ? issue.context?.suggestion?.id : undefined;
      if (!suggestion) return decide(input, "rejected", undefined, "proposal_rejected", note);
      // A close spelling code held, and a person said no: the suggestion
      // goes, the problem stays open (so AI help may be asked about it, or a
      // person picks another choice), and that spelling isn't offered again
      // for this value. Re-checked under a claim, so its words say so.
      const userId = userOf(input.userId);
      const { upload: released } = await underClaim(input.tenantId, issue.uploadId, async (claimed) => {
        // Only while it is still that open suggestion (a decision made in between wins).
        const written = await db
          .update(intakeIssues)
          .set({
            status: "open",
            proposal: null,
            context: { ...(issue.context ?? { examples: [] }), declined: { id: suggestion } },
            decidedBy: userId,
            decidedAt: clock(),
            updatedAt: clock(),
          })
          .where(
            and(
              eq(intakeIssues.id, issue.id),
              eq(intakeIssues.tenantId, input.tenantId),
              eq(intakeIssues.status, "open"),
              isNull(intakeIssues.applied),
              sql`${intakeIssues.proposal}->>'source' = 'code'`,
            ),
          )
          .returning({ id: intakeIssues.id });
        if (written.length === 0) throw new IntakeError("STATUS_CONFLICT", "That problem changed while you were deciding; look at it again.", { issueId: issue.id });
        await logEvent(claimed.tenantId, claimed.id, "proposal_rejected", { issueId: issue.id, kind: issue.kind, source: "code", declined: suggestion, ...note }, { issueSignature: issue.signature, createdBy: userId });
      });
      return { issue: await issueView(input.tenantId, issue.id), upload: toSummary(released), remembered: false };
    },

    async markNeedsSourceFix(input) {
      const instructions = typeof input.instructions === "string" ? input.instructions.trim().slice(0, 2000) : "";
      const proposal: StoredProposal | undefined = instructions
        ? { kind: "cannot_fix", sourceFixInstructions: instructions, source: "human", applyable: false, advisory: false }
        : undefined;
      return decide(input, "needs_source_fix", proposal, "needs_source_fix", {});
    },

    async excludeRows({ tenantId, uploadId, rowIndexes, userId }) {
      const wanted = [...new Set(rowIndexes.filter((n) => Number.isInteger(n) && n >= 0))];
      if (wanted.length === 0) throw new IntakeError("INVALID_INPUT", "Choose the rows to leave out.");
      const { upload: released } = await underClaim(tenantId, uploadId, async (claimed) => {
        for (const part of chunks(wanted)) {
          await db
            .update(intakeRows)
            .set({ status: "excluded", updatedAt: clock() })
            .where(
              and(
                eq(intakeRows.uploadId, claimed.id),
                eq(intakeRows.tenantId, tenantId),
                inArray(intakeRows.rowIndex, part),
                inArray(intakeRows.status, [...WAITING]),
              ),
            );
        }
        await logEvent(tenantId, claimed.id, "rows_excluded", { rowIndexes: wanted.slice(0, 1000), count: wanted.length }, { createdBy: userOf(userId) });
      });
      return toSummary(released);
    },

    async commitUpload(input) {
      return commitRows(input);
    },

    async reuploadCorrections(input) {
      return corrections(input);
    },

    async exportDeferredCsv({ tenantId, uploadId }) {
      return exportDeferred(tenantId, uploadId);
    },

    async listRules({ tenantId, targetKey }) {
      const rows = await db
        .select()
        .from(intakeRules)
        .where(targetKey ? and(eq(intakeRules.tenantId, tenantId), eq(intakeRules.targetKey, targetKey)) : eq(intakeRules.tenantId, tenantId))
        .orderBy(desc(intakeRules.createdAt));
      return rows.map((r) => ({
        id: r.id,
        targetKey: r.targetKey,
        kind: r.kind,
        field: r.field,
        fromNormalized: r.fromNormalized,
        to: r.to,
        source: r.source,
        createdBy: r.createdBy ?? null,
        createdAt: r.createdAt,
      }));
    },

    async removeRule({ tenantId, ruleId }) {
      const gone = await db
        .delete(intakeRules)
        .where(and(eq(intakeRules.id, ruleId), eq(intakeRules.tenantId, tenantId)))
        .returning({ id: intakeRules.id });
      if (gone.length > 0) await logEvent(tenantId, null, "rule_removed", { ruleId });
      return gone.length > 0;
    },
  };
  return engine;
}
