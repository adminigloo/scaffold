import { matchKey, resolveLadder, valueShape, type LadderCandidate } from "./ladder.js";
import type { AcceptedFix, Proposal } from "./proposals.js";
import { issueSignature } from "./signature.js";
import type { IntakeField, IntakeTarget, InvariantRow } from "./target.js";
import { applyTransform, isoDate, parseBoolean, parseMoney, type CellValue, type TransformFailureCode, type TransformStep } from "./transforms.js";
import { isModelWritten, withoutRowNumbers } from "./words.js";
import type {
  FieldType,
  IntakeContext,
  IntakeRowStatus,
  IssueKind,
  IssueScope,
  IssueSeverity,
  RawRow,
  RefCandidate,
  ResolutionMethod,
  RowValues,
} from "./types.js";

/**
 * THE CHECKS, as one pure pass over a table: map the columns, check every
 * value, run the target's row and batch invariants, find duplicate keys, and
 * group every failure by its signature. No database; the only I/O is the
 * host's `resolveRef`, cached per distinct value. The server runs this on
 * every upload, re-check and correction, and runs it AGAIN in a sandbox on
 * every fix before anyone may apply it — the same validators both times.
 */

/** Columns this package writes into a corrected file; never data, never mapped. */
export const INTAKE_COLUMNS = ["_row", "_issues", "_how_to_fix"] as const;

/** A remembered answer, tenant-wide: a heading that IS a field, a value that IS a choice. */
export interface LearnedRule {
  readonly kind: "column_alias" | "value_alias";
  /** The field a value_alias belongs to ("" for a column_alias). */
  readonly field: string;
  /** `matchKey` of the heading or value. */
  readonly fromNormalized: string;
  /** The field key, the enum value or the ref id. */
  readonly to: string;
}

export interface CheckRow {
  readonly rowIndex: number;
  readonly line: number;
  readonly raw: RawRow;
  /** A committed row is still read (duplicates, batch sums) but raises nothing; an excluded row is skipped. */
  readonly status?: IntakeRowStatus;
}

export interface ColumnMatch {
  readonly column: string;
  readonly field: string | null;
  readonly method: ResolutionMethod;
  readonly confidence: number;
  /** Where an unmapped column's values are kept on the row (extras), or null when they're dropped. */
  readonly extrasKey: string | null;
  /** For an unmapped column: the closest field and how close (the ladder's nearest miss). */
  readonly nearest?: { readonly field: string; readonly score: number };
  /** A close spelling held for a person's yes (`fuzzyColumns: "suggest"`): the field it looks like. */
  readonly suggestion?: { readonly field: string; readonly score: number };
}

/** Text a field's own declared transform changed (spaces, case): shown as tidied, never as a fix. */
export interface Cleanup {
  readonly field: string;
  readonly transform: string;
  readonly from: string;
  readonly to: string;
}

export interface CheckedRow {
  readonly rowIndex: number;
  readonly line: number;
  /**
   * The row's key across uploads, or null when a key field is empty: each key
   * field's checked value (its text when the value failed), joined by U+001F.
   */
  readonly rowKey: string | null;
  readonly values: RowValues;
  readonly extras: Readonly<Record<string, string>>;
  /** Every issue group this row is in. */
  readonly signatures: readonly string[];
  /** True when a blocking issue covers it. */
  readonly blocked: boolean;
  /** True when an accepted fix changed one of its values. */
  readonly fixed: boolean;
  /**
   * The lines of the blocked rows holding this one back (a target's
   * `commitTogether`), when it has no blocking problem of its own; empty
   * otherwise. A held row is `blocked` too.
   */
  readonly heldBy: readonly number[];
  /** What the fields' declared transforms tidied on this row. */
  readonly cleanups: readonly Cleanup[];
  readonly status: IntakeRowStatus | undefined;
}

export interface IssueContext {
  /** Up to five distinct raw values, for a screen and the AI. */
  readonly examples: readonly string[];
  readonly fieldType?: FieldType;
  /** A ref's candidates (the AI may only choose among these). */
  readonly candidates?: readonly RefCandidate[];
  readonly invariantKey?: string;
  readonly group?: string;
  /** The checker's reason, e.g. "has more than two decimal places". */
  readonly reason?: string;
  /** The same reason as a code (`too_many_decimals`), for a program to branch on. */
  readonly reasonCode?: TransformFailureCode;
  /** The ladder's nearest miss. */
  readonly nearest?: { readonly id: string; readonly score: number };
  /** A close spelling held for a person's yes: the choice, record id or field it looks like. */
  readonly suggestion?: { readonly id: string; readonly score: number };
  /**
   * A close spelling a person said no to (`rejectProposal` on code's
   * suggestion): the choice, record id or field it looked like. It isn't
   * offered again for this value; it stays the nearest miss, and the AI is
   * told a person rejected it.
   */
  readonly declined?: { readonly id: string };
}

/** One issue group: every place one problem occurs. */
export interface IssueDraft {
  readonly signature: string;
  readonly kind: IssueKind;
  readonly scope: IssueScope;
  readonly severity: IssueSeverity;
  readonly column: string | null;
  readonly field: string | null;
  readonly rawValue: string | null;
  /** The rows it covers; empty for a column or a whole-file problem (it covers every row). */
  readonly rowIndexes: readonly number[];
  readonly message: string;
  /** What a person can do, deterministic: the "fix it in your file" words when nobody (or no AI) can fix it here. */
  readonly guidance: string;
  readonly context: IssueContext;
}

export interface CheckResult {
  readonly columns: readonly ColumnMatch[];
  readonly rows: readonly CheckedRow[];
  readonly issues: readonly IssueDraft[];
}

/** Lookups made by `resolveRef`, shared across runs so a sandbox re-check asks the host nothing twice. */
export type RefCache = Map<string, Promise<readonly RefCandidate[]>>;

export interface CheckTableInput {
  readonly target: IntakeTarget;
  readonly headers: readonly string[];
  readonly rows: readonly CheckRow[];
  readonly rules?: readonly LearnedRule[];
  readonly fixes?: readonly AcceptedFix[];
  readonly ctx: IntakeContext;
  readonly refCache?: RefCache;
  /**
   * Close spellings a person said no to, by issue signature: the id each
   * one looked like. That value is no longer held with it as a suggestion
   * (the engine keeps these on the issue, `context.declined`).
   */
  readonly declined?: ReadonlyMap<string, string>;
}

const MAX_CANDIDATES = 50;
const KEY_SEPARATOR = "\u001f";

const METHOD_RANK: Readonly<Record<ResolutionMethod, number>> = {
  human: 0,
  ai: 0,
  exact: 1,
  alias: 2,
  learned: 3,
  fuzzy: 4,
  unresolved: 9,
};

function fixMethod(fix: AcceptedFix): ResolutionMethod {
  return fix.source === "ai" ? "ai" : "human";
}

function isReserved(column: string): boolean {
  return (INTAKE_COLUMNS as readonly string[]).includes(column);
}

/**
 * Which field each heading is: an accepted remap first, then the ladder
 * (exact key or label, alias, learned rule, fuzzy). One column per field: two
 * headings landing on one field keep the surer one, and the other is
 * unmapped.
 */
export function mapColumns(
  target: IntakeTarget,
  headers: readonly string[],
  rules: readonly LearnedRule[] = [],
  fixes: readonly AcceptedFix[] = [],
): ColumnMatch[] {
  const fieldKeys = new Set(target.fields.map((f) => f.key));
  const remaps = new Map<string, { field: string; method: ResolutionMethod }>();
  const newFields = new Map<string, string>();
  for (const fix of fixes) {
    if (fix.proposal.kind === "remap_column" && fieldKeys.has(fix.proposal.field)) {
      remaps.set(matchKey(fix.proposal.column), { field: fix.proposal.field, method: fixMethod(fix) });
    }
    if (fix.proposal.kind === "new_field") newFields.set(matchKey(fix.proposal.column), fix.proposal.suggestedKey);
  }
  const learned = new Map<string, { id: string }>();
  for (const rule of rules) if (rule.kind === "column_alias") learned.set(rule.fromNormalized, { id: rule.to });
  const candidates: LadderCandidate[] = target.fields.map((f) => ({ id: f.key, names: [f.key, f.label], aliases: f.aliases ?? [] }));

  const draft = headers
    .filter((column) => !isReserved(column))
    .map((column) => {
      const remap = remaps.get(matchKey(column));
      if (remap) return { column, field: remap.field as string | null, method: remap.method, confidence: 1, nearest: undefined as { field: string; score: number } | undefined, suggested: false };
      const hit = resolveLadder(column, { candidates, learned });
      if (hit.id !== null && hit.method === "fuzzy" && target.fuzzyColumns === "suggest") {
        // A close spelling waits for a person: the column stays unplaced, with the field it looks like.
        return { column, field: null, method: "unresolved" as ResolutionMethod, confidence: hit.confidence, nearest: { field: hit.id, score: hit.confidence }, suggested: true };
      }
      const nearest = hit.id === null && hit.runnerUp && hit.runnerUp.score > 0 ? { field: hit.runnerUp.id, score: hit.runnerUp.score } : undefined;
      return { column, field: hit.id, method: hit.method, confidence: hit.confidence, nearest, suggested: false };
    });

  // One column per field: the surest keeps it.
  const winner = new Map<string, number>();
  draft.forEach((entry, index) => {
    if (!entry.field) return;
    const heldBy = winner.get(entry.field);
    if (heldBy === undefined) return void winner.set(entry.field, index);
    const other = draft[heldBy]!;
    const better =
      METHOD_RANK[entry.method] < METHOD_RANK[other.method] ||
      (METHOD_RANK[entry.method] === METHOD_RANK[other.method] && entry.confidence > other.confidence);
    if (better) winner.set(entry.field, index);
  });

  return draft.map((entry, index): ColumnMatch => {
    const mapped = entry.field !== null && winner.get(entry.field) === index;
    if (mapped) return { column: entry.column, field: entry.field, method: entry.method, confidence: entry.confidence, extrasKey: null };
    const extrasKey = newFields.get(matchKey(entry.column)) ?? (target.extras === "keep" ? entry.column : null);
    // A column that lost its field to a surer one remembers the field it lost.
    const nearest = entry.field !== null ? { field: entry.field, score: entry.confidence } : entry.nearest;
    // A held close spelling is offered only while its field has no column of its own.
    const suggestion = "suggested" in entry && entry.suggested && nearest && !winner.has(nearest.field) ? nearest : undefined;
    return {
      column: entry.column,
      field: null,
      method: "unresolved",
      confidence: entry.confidence,
      extrasKey,
      ...(nearest ? { nearest } : {}),
      ...(suggestion ? { suggestion } : {}),
    };
  });
}

type Coerced = { ok: true; value: string | number | boolean } | { ok: false; reason: string; code?: TransformFailureCode };

const NUMBER = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?$/;
const ISO_DATE = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** The default check for a value of `type`: no settings, no guessing between formats. */
export function coerceValue(value: CellValue, type: Exclude<FieldType, "enum" | "ref">): Coerced {
  if (value === null) return { ok: false, reason: "is empty", code: "empty" };
  switch (type) {
    case "string":
      return { ok: true, value: String(value).trim() };
    case "number": {
      if (typeof value === "number") return Number.isFinite(value) ? { ok: true, value } : { ok: false, reason: "isn't a number", code: "not_a_number" };
      const text = String(value).trim().replace(/\s/g, "");
      if (text === "" || !NUMBER.test(text) || !/\d/.test(text)) return { ok: false, reason: "isn't a number", code: "not_a_number" };
      const n = Number(text.replace(/,/g, ""));
      return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, reason: "isn't a number", code: "not_a_number" };
    }
    case "money": {
      if (typeof value === "number") {
        return Number.isSafeInteger(value) ? { ok: true, value } : { ok: false, reason: "isn't a whole number of cents", code: "not_an_amount" };
      }
      const parsed = parseMoney(value, { decimal: ".", parensNegative: true });
      return parsed.ok ? { ok: true, value: parsed.value as number } : { ok: false, reason: parsed.reason, ...(parsed.code ? { code: parsed.code } : {}) };
    }
    case "date": {
      const match = ISO_DATE.exec(String(value).trim());
      const iso = match ? isoDate(Number(match[1]), Number(match[2]), Number(match[3])) : null;
      return iso ? { ok: true, value: iso } : { ok: false, reason: "isn't a date written year-month-day", code: "not_a_date" };
    }
    case "boolean": {
      const parsed = parseBoolean(value);
      return parsed.ok ? { ok: true, value: parsed.value as boolean } : { ok: false, reason: parsed.reason, code: "not_yes_no" };
    }
  }
}

const TYPE_HINT: Readonly<Record<FieldType, string>> = {
  string: "text",
  number: "a number like 1234.5",
  money: "an amount like 1234.56",
  date: "a date written year-month-day, like 2024-12-31",
  boolean: "yes or no",
  enum: "one of the choices",
  ref: "a name that is already on record",
};

function quoteValue(raw: string): string {
  const one = raw.replace(/\s+/g, " ").trim();
  return `"${one.length > 60 ? `${one.slice(0, 57)}...` : one}"`;
}

function listOf(names: readonly string[], max = 8): string {
  const shown = names.slice(0, max).join(", ");
  return names.length > max ? `${shown} (and ${names.length - max} more)` : shown;
}

function severityRank(s: IssueSeverity): number {
  return s === "batch_blocking" ? 0 : s === "row_blocking" ? 1 : 2;
}

interface MutableIssue {
  signature: string;
  kind: IssueKind;
  scope: IssueScope;
  severity: IssueSeverity;
  column: string | null;
  field: string | null;
  rawValue: string | null;
  rowIndexes: number[];
  message: string;
  guidance: string;
  context: { examples: string[] } & Omit<IssueContext, "examples">;
}

type CellOutcome =
  | { ok: true; value: string | number | boolean | null; fixed: boolean; cleanups?: readonly Cleanup[] }
  | { ok: false; issue: Omit<MutableIssue, "rowIndexes" | "context"> & { context: Omit<IssueContext, "examples"> }; example: string };

/**
 * Check a whole table. Never throws for bad data — every problem is an issue
 * group in the result. It throws only when the host's `resolveRef` does.
 */
export async function checkTable(input: CheckTableInput): Promise<CheckResult> {
  const { target, ctx } = input;
  const fixes = input.fixes ?? [];
  const rules = input.rules ?? [];
  const refCache: RefCache = input.refCache ?? new Map();
  const columns = mapColumns(target, input.headers, rules, fixes);
  const fieldColumn = new Map<string, string>();
  for (const c of columns) if (c.field) fieldColumn.set(c.field, c.column);
  const fieldsByKey = new Map(target.fields.map((f) => [f.key, f] as const));

  // Learned value answers per field: the tenant's rules, then this upload's accepted map_value fixes (which win).
  const valueAnswers = new Map<string, Map<string, { id: string; method: ResolutionMethod }>>();
  const answersFor = (field: string) => {
    let map = valueAnswers.get(field);
    if (!map) valueAnswers.set(field, (map = new Map()));
    return map;
  };
  for (const rule of rules) if (rule.kind === "value_alias") answersFor(rule.field).set(rule.fromNormalized, { id: rule.to, method: "learned" });
  const typeFixes = new Map<string, { step: TransformStep; fix: AcceptedFix }>();
  const rowFixes: { field: string; step: TransformStep; rows: Set<number> }[] = [];
  for (const fix of fixes) {
    const p = fix.proposal;
    if (p.kind === "map_value") {
      const to = p.refId ?? p.value;
      if (to !== undefined) answersFor(p.field).set(matchKey(p.raw), { id: to, method: fixMethod(fix) });
    }
    if (p.kind === "transform") {
      const step: TransformStep = p.params ? { name: p.transform, params: p.params } : { name: p.transform };
      if (fix.rows && fix.rows.length > 0) rowFixes.push({ field: p.field, step, rows: new Set(fix.rows) });
      else typeFixes.set(`${p.field}${KEY_SEPARATOR}${fix.signature}`, { step, fix });
    }
  }

  const issues = new Map<string, MutableIssue>();
  const add = (
    draft: Omit<MutableIssue, "rowIndexes" | "context"> & { context?: Omit<IssueContext, "examples"> },
    rowIndex: number | null,
    ...examples: readonly (string | null)[]
  ): MutableIssue => {
    let issue = issues.get(draft.signature);
    if (!issue) {
      issue = { ...draft, rowIndexes: [], context: { ...(draft.context ?? {}), examples: [] } };
      issues.set(draft.signature, issue);
    }
    if (rowIndex !== null) issue.rowIndexes.push(rowIndex);
    for (const example of examples) {
      if (example !== null && example !== "" && issue.context.examples.length < 5 && !issue.context.examples.includes(example)) {
        issue.context.examples.push(example);
      }
    }
    return issue;
  };

  const live = input.rows.filter((r) => r.status !== "excluded");
  const committed = new Set(live.filter((r) => r.status === "committed").map((r) => r.rowIndex));

  // 1. Columns.
  const unmappedFields = target.fields.filter((f) => !fieldColumn.has(f.key));
  const fieldNames = target.fields.map((f) => f.label);
  for (const c of columns) {
    if (c.field !== null) continue;
    const examples = live.map((r) => (r.raw[c.column] ?? "").trim()).filter((v) => v !== "");
    if (examples.length === 0) continue;
    const accepted = fixes.some((f) => f.proposal.kind === "new_field" && matchKey(f.proposal.column) === matchKey(c.column));
    if (accepted) continue;
    const base = { column: c.column, field: null, rawValue: c.column, scope: "column" as const, severity: "warning" as const };
    if (unmappedFields.length > 0) {
      const signature = issueSignature("unmapped_column", matchKey(c.column));
      // A close heading a person said no to is only the nearest miss now.
      const declined = c.suggestion && input.declined?.get(signature) === c.suggestion.field ? c.suggestion.field : null;
      const suggestion = declined ? undefined : c.suggestion;
      add(
        {
          ...base,
          signature,
          kind: "unmapped_column",
          message: suggestion
            ? `The column "${c.column}" looks like ${fieldsByKey.get(suggestion.field)?.label ?? suggestion.field} (a close spelling); it waits for your OK.`
            : `The column "${c.column}" doesn't match any field.`,
          guidance: `Rename the column "${c.column}" to one of: ${listOf(unmappedFields.map((f) => f.label))}, or remove it if it isn't needed. Then upload the file again.`,
          context: {
            ...(c.nearest ? { nearest: { id: c.nearest.field, score: c.nearest.score } } : {}),
            ...(suggestion ? { suggestion: { id: suggestion.field, score: suggestion.score } } : {}),
            ...(declined ? { declined: { id: declined } } : {}),
          },
        },
        null,
        ...examples.slice(0, 20),
      );
    } else if (target.extras === "propose") {
      add(
        {
          ...base,
          signature: issueSignature("unknown_column", matchKey(c.column)),
          kind: "unknown_column",
          message: `The column "${c.column}" isn't one of this import's fields.`,
          guidance: `It will be left out unless someone adds it as a new field. To bring it in as one of the fields (${listOf(fieldNames)}), rename the column.`,
        },
        null,
        ...examples.slice(0, 20),
      );
    }
  }
  for (const field of target.fields) {
    if (!field.required || fieldColumn.has(field.key)) continue;
    add(
      {
        signature: issueSignature("missing_required", "column", field.key),
        kind: "missing_required",
        scope: "column",
        severity: "batch_blocking",
        column: null,
        field: field.key,
        rawValue: null,
        message: `No column in the file holds ${field.label}, which every row needs.`,
        guidance: `Add a column headed "${field.label}" (or rename the column that holds it), then upload the file again.`,
        context: { fieldType: field.type },
      },
      null,
    );
  }

  // 2. Every value of every row.
  async function refCandidates(field: IntakeField, value: string): Promise<readonly RefCandidate[]> {
    const key = `${field.key}${KEY_SEPARATOR}${matchKey(value)}`;
    let pending = refCache.get(key);
    if (!pending) {
      pending = field.resolveRef!(value, ctx).then((list) => (Array.isArray(list) ? list.slice(0, MAX_CANDIDATES) : []));
      refCache.set(key, pending);
    }
    return pending;
  }

  /**
   * A fuzzy hit on a `fuzzy: "suggest"` field is held for a person's yes;
   * one a person already said no to (`declined`) is neither taken nor held,
   * only the nearest miss. Anything else unresolved keeps its runner-up.
   */
  function closeSpelling(
    field: IntakeField,
    hit: ReturnType<typeof resolveLadder>,
    signature: string,
  ): { held: boolean; declined: boolean; context: Pick<IssueContext, "suggestion" | "nearest" | "declined"> } {
    const fuzzy = hit.id !== null && hit.method === "fuzzy";
    if (fuzzy && field.fuzzy === "suggest") {
      if (input.declined?.get(signature) === hit.id) {
        return { held: false, declined: true, context: { nearest: { id: hit.id!, score: hit.confidence }, declined: { id: hit.id! } } };
      }
      return { held: true, declined: false, context: { suggestion: { id: hit.id!, score: hit.confidence } } };
    }
    return { held: false, declined: false, context: hit.runnerUp ? { nearest: hit.runnerUp } : {} };
  }

  async function checkCell(field: IntakeField & { transformSteps: readonly TransformStep[] }, raw: string, rowIndex: number): Promise<CellOutcome> {
    const missing = (): CellOutcome =>
      field.required
        ? {
            ok: false,
            example: "",
            issue: {
              signature: issueSignature("missing_required", field.key),
              kind: "missing_required",
              scope: "cell",
              severity: "row_blocking",
              column: fieldColumn.get(field.key) ?? null,
              field: field.key,
              rawValue: null,
              message: `${field.label} is empty.`,
              guidance: `Fill in ${field.label} on these rows in your file, then upload the corrections.`,
              context: { fieldType: field.type },
            },
          }
        : { ok: true, value: null, fixed: false };
    if (raw.trim() === "") return missing();
    let value: CellValue = raw;
    const cleanups: Cleanup[] = [];
    for (const step of field.transformSteps) {
      const transformed = applyTransform(value, step);
      if (!transformed.ok) return invalid(field, raw, transformed.reason, transformed.code);
      // Text in, different text out: the row was tidied. A reading (a date,
      // an amount) isn't a cleanup, and neither is a close spelling.
      if (typeof value === "string" && typeof transformed.value === "string" && transformed.value !== value) {
        cleanups.push({ field: field.key, transform: step.name, from: value, to: transformed.value });
      }
      value = transformed.value;
    }
    if (value === null || (typeof value === "string" && value.trim() === "")) return missing();
    const text = typeof value === "string" ? value.trim() : String(value);
    const done = (outcome: CellOutcome): CellOutcome => (outcome.ok && cleanups.length > 0 ? { ...outcome, cleanups } : outcome);

    if (field.type === "enum") {
      const candidates = (field.enumValues ?? []).map((c) => ({ id: c.value, names: [c.value, c.label], aliases: c.aliases ?? [] }));
      const hit = resolveLadder(text, {
        candidates,
        learned: valueAnswers.get(field.key) ?? new Map(),
        ...(field.fuzzyThreshold !== undefined ? { threshold: field.fuzzyThreshold } : {}),
        near: (field.fuzzyRule ?? "near") === "near",
      });
      const signature = issueSignature("unknown_enum", field.key, matchKey(text));
      const close = closeSpelling(field, hit, signature);
      if (hit.id !== null && !close.held && !close.declined) return done({ ok: true, value: hit.id, fixed: hit.method === "ai" || hit.method === "human" });
      const labels = (field.enumValues ?? []).map((c) => c.label);
      const looksLike = close.held ? (field.enumValues ?? []).find((c) => c.value === hit.id)?.label ?? hit.id! : null;
      return {
        ok: false,
        example: text,
        issue: {
          signature,
          kind: "unknown_enum",
          scope: "cell",
          severity: "row_blocking",
          column: fieldColumn.get(field.key) ?? null,
          field: field.key,
          rawValue: text,
          message: looksLike
            ? `${quoteValue(text)} looks like ${looksLike} (a close spelling) for ${field.label}; it waits for your OK.`
            : `${quoteValue(text)} isn't one of the choices for ${field.label}.`,
          guidance: `Change ${quoteValue(text)} to one of: ${listOf(labels)}, in your file, then upload the corrections.`,
          context: { fieldType: field.type, ...close.context },
        },
      };
    }

    if (field.type === "ref") {
      const candidates = await refCandidates(field, text);
      const hit = resolveLadder(text, {
        candidates: candidates.map((c) => ({ id: c.id, names: [c.label, c.id] })),
        learned: valueAnswers.get(field.key) ?? new Map(),
        trustLearned: true,
        ...(field.fuzzyThreshold !== undefined ? { threshold: field.fuzzyThreshold } : {}),
        near: field.fuzzyRule === "near",
      });
      const signature = issueSignature("unknown_ref", field.key, matchKey(text));
      const close = closeSpelling(field, hit, signature);
      if (hit.id !== null && !close.held && !close.declined) return done({ ok: true, value: hit.id, fixed: hit.method === "ai" || hit.method === "human" });
      const looksLike = close.held ? candidates.find((c) => c.id === hit.id)?.label ?? hit.id! : null;
      return {
        ok: false,
        example: text,
        issue: {
          signature,
          kind: "unknown_ref",
          scope: "cell",
          severity: "row_blocking",
          column: fieldColumn.get(field.key) ?? null,
          field: field.key,
          rawValue: text,
          message: looksLike
            ? `${quoteValue(text)} looks like ${looksLike} (a close spelling) for ${field.label}; it waits for your OK.`
            : `${quoteValue(text)} doesn't match any ${field.label} on record.`,
          guidance: `Write ${field.label} exactly as it is on record${candidates.length ? ` (for example ${listOf(candidates.map((c) => c.label), 3)})` : ""}, or add ${quoteValue(text)} first. Then upload the corrections.`,
          context: { fieldType: field.type, candidates, ...close.context },
        },
      };
    }

    const type = field.type;
    let coerced = coerceValue(value, type);
    let fixed = false;
    if (!coerced.ok) {
      const signature = issueSignature("invalid_type", field.key, valueShape(raw));
      const fix = typeFixes.get(`${field.key}${KEY_SEPARATOR}${signature}`);
      if (!fix) return invalid(field, raw, coerced.reason, coerced.code);
      const rewritten = applyTransform(value, fix.step);
      if (!rewritten.ok) return invalid(field, raw, `${rewritten.reason} (after the accepted fix, ${fix.step.name})`, rewritten.code);
      coerced = coerceValue(rewritten.value, type);
      if (!coerced.ok) return invalid(field, raw, `${coerced.reason} (after the accepted fix, ${fix.step.name})`, coerced.code);
      fixed = true;
    }
    let final: string | number | boolean = coerced.value;
    for (const rowFix of rowFixes) {
      if (rowFix.field !== field.key || !rowFix.rows.has(rowIndex)) continue;
      const rewritten = applyTransform(final, rowFix.step);
      const again = rewritten.ok ? coerceValue(rewritten.value, type) : rewritten;
      if (!again.ok) return invalid(field, raw, `${again.reason} (after the accepted fix, ${rowFix.step.name})`, again.code);
      final = again.value;
      fixed = true;
    }
    return done({ ok: true, value: final, fixed });
  }

  function invalid(field: IntakeField, raw: string, reason: string, code?: TransformFailureCode): CellOutcome {
    return {
      ok: false,
      example: raw.trim(),
      issue: {
        signature: issueSignature("invalid_type", field.key, valueShape(raw)),
        kind: "invalid_type",
        scope: "cell",
        severity: "row_blocking",
        column: fieldColumn.get(field.key) ?? null,
        field: field.key,
        rawValue: raw.trim(),
        message: `${quoteValue(raw)} ${reason} (${field.label}).`,
        guidance: `Write ${field.label} as ${TYPE_HINT[field.type]} in your file, then upload the corrections.`,
        context: { fieldType: field.type, reason, ...(code ? { reasonCode: code } : {}) },
      },
    };
  }

  interface Working {
    row: CheckRow;
    values: Record<string, string | number | boolean | null>;
    extras: Record<string, string>;
    rowKey: string | null;
    cellIssueFields: Set<string>;
    fixed: boolean;
    cleanups: Cleanup[];
  }
  const working: Working[] = [];
  for (const row of live) {
    const checkedValues: Record<string, string | number | boolean | null> = {};
    const cellIssueFields = new Set<string>();
    const cleanups: Cleanup[] = [];
    let fixed = false;
    for (const field of target.fields) {
      const column = fieldColumn.get(field.key);
      if (!column) {
        checkedValues[field.key] = null;
        if (field.required) cellIssueFields.add(field.key);
        continue;
      }
      const outcome = await checkCell(field, row.raw[column] ?? "", row.rowIndex);
      if (outcome.ok) {
        checkedValues[field.key] = outcome.value;
        fixed ||= outcome.fixed;
        if (outcome.cleanups) cleanups.push(...outcome.cleanups);
      } else {
        checkedValues[field.key] = null;
        cellIssueFields.add(field.key);
        add(outcome.issue, row.rowIndex, outcome.example);
      }
    }
    const extras: Record<string, string> = {};
    for (const c of columns) {
      if (c.field !== null || c.extrasKey === null) continue;
      const v = row.raw[c.column];
      if (v !== undefined && v.trim() !== "") extras[c.extrasKey] = v;
    }
    let rowKey: string | null = `#${row.line}`;
    if (target.rowKey.length > 0) {
      // From the checked value when it passed ("1.0" and "1" are one Line, a
      // ref is its id), so the same record keys the same in every upload; from
      // the cell's text when it failed, so the row can still be named.
      const parts = target.rowKey.map((key) => {
        const column = fieldColumn.get(key);
        if (!column) return "";
        const value = cellIssueFields.has(key) ? null : checkedValues[key];
        const text = value === null || value === undefined ? (row.raw[column] ?? "") : String(value);
        return text.replace(/\s+/g, " ").trim();
      });
      rowKey = parts.some((p) => p === "") ? null : parts.join(KEY_SEPARATOR);
    }
    working.push({ row, values: checkedValues, extras, rowKey, cellIssueFields, fixed, cleanups });
  }

  // 3. Row invariants: only on rows whose values they read passed.
  for (const invariant of target.invariants ?? []) {
    if (invariant.scope !== "row") continue;
    for (const w of working) {
      const reads = invariant.fields ?? target.fields.map((f) => f.key);
      if (reads.some((f) => w.cellIssueFields.has(f))) continue;
      const failure = invariant.check(w.values, { rowIndex: w.row.rowIndex, line: w.row.line });
      if (!failure) continue;
      add(
        {
          signature: issueSignature("invariant_violation", invariant.key),
          kind: "invariant_violation",
          scope: "row",
          severity: invariant.severity ?? "row_blocking",
          column: null,
          field: invariant.fields?.[0] ?? null,
          rawValue: null,
          message: invariant.label ? `${invariant.label}: ${failure}` : failure,
          guidance: `Correct these rows in your file so that ${invariant.label ?? "the check passes"}, then upload the corrections.`,
          context: { invariantKey: invariant.key },
        },
        w.row.rowIndex,
        failure,
      );
    }
  }

  // 4. Duplicate keys.
  if (target.rowKey.length > 0) {
    const byKey = new Map<string, Working[]>();
    for (const w of working) {
      if (w.rowKey === null) continue;
      const list = byKey.get(w.rowKey) ?? [];
      list.push(w);
      byKey.set(w.rowKey, list);
    }
    const keyLabel = target.rowKey.map((k) => fieldsByKey.get(k)?.label ?? k).join(" + ");
    for (const [key, list] of byKey) {
      if (list.length < 2) continue;
      const shown = key.split(KEY_SEPARATOR).join(" / ");
      const sig = issueSignature("duplicate_key", key);
      for (const w of list) {
        add(
          {
            signature: sig,
            kind: "duplicate_key",
            scope: "row",
            severity: "row_blocking",
            column: null,
            field: target.rowKey[0] ?? null,
            rawValue: shown,
            message: `${list.length} rows have the same ${keyLabel}, ${quoteValue(shown)}.`,
            guidance: `Keep one row per ${keyLabel}: remove the extra rows (rows ${list.map((x) => x.row.line).join(", ")}) or give each its own ${keyLabel}, then upload the corrections.`,
          },
          w.row.rowIndex,
          shown,
        );
      }
    }
  }

  // 5. Batch invariants, over every row still in the file.
  const invariantRows: InvariantRow[] = working.map((w) => ({
    rowIndex: w.row.rowIndex,
    line: w.row.line,
    values: w.values,
    hasCellIssues: w.cellIssueFields.size > 0,
  }));
  const lineOf = new Map(working.map((w) => [w.row.rowIndex, w.row.line] as const));
  for (const invariant of target.invariants ?? []) {
    if (invariant.scope !== "batch") continue;
    for (const failure of invariant.check(invariantRows)) {
      const rows = [...failure.rowIndexes];
      // Rows built from one source line (lines may repeat) name that line once.
      const lines = [...new Set(rows.map((i) => lineOf.get(i)).filter((n): n is number => n !== undefined))];
      const issue = add(
        {
          signature: issueSignature("invariant_violation", invariant.key, failure.group ?? ""),
          kind: "invariant_violation",
          scope: "batch",
          severity: invariant.severity ?? "batch_blocking",
          column: null,
          field: invariant.fields?.[0] ?? null,
          rawValue: failure.group ?? null,
          message: failure.message,
          guidance: `Correct ${lines.length ? `rows ${listOf(lines.map(String), 12)}` : "the file"} so that ${invariant.label ?? "the check passes"}, then upload the corrections.`,
          context: { invariantKey: invariant.key, ...(failure.group !== undefined ? { group: failure.group } : {}) },
        },
        null,
        failure.message,
      );
      for (const i of rows) if (!issue.rowIndexes.includes(i)) issue.rowIndexes.push(i);
    }
  }

  // 6. Committed rows raise nothing; a row issue left with no rows is gone.
  const pending = working.filter((w) => !committed.has(w.row.rowIndex));
  const out: IssueDraft[] = [];
  for (const issue of issues.values()) {
    const rows = issue.rowIndexes.filter((i) => !committed.has(i));
    const wholeFile = issue.scope === "column" || (issue.scope === "batch" && issue.rowIndexes.length === 0);
    if (!wholeFile && rows.length === 0) continue;
    if (wholeFile && pending.length === 0) continue;
    out.push({ ...issue, rowIndexes: [...new Set(rows)].sort((a, b) => a - b) });
  }
  out.sort(
    (a, b) =>
      severityRank(a.severity) - severityRank(b.severity) ||
      b.rowIndexes.length - a.rowIndexes.length ||
      a.kind.localeCompare(b.kind) ||
      a.signature.localeCompare(b.signature),
  );

  const covering = new Map<number, string[]>();
  const blockedRows = new Set<number>();
  let blocksAll = false;
  for (const issue of out) {
    const blocking = issue.severity !== "warning";
    const wholeFile = issue.scope === "column" || (issue.scope === "batch" && issue.rowIndexes.length === 0);
    if (wholeFile) {
      if (blocking) blocksAll = true;
      continue;
    }
    for (const i of issue.rowIndexes) {
      const list = covering.get(i) ?? [];
      list.push(issue.signature);
      covering.set(i, list);
      if (blocking) blockedRows.add(i);
    }
  }
  const wholeFileSignatures = out
    .filter((i) => i.scope === "column" || (i.scope === "batch" && i.rowIndexes.length === 0))
    .map((i) => i.signature);

  // 7. Rows that go in together: a group with a blocked row holds the rest.
  // No issue group is raised for them: the problem is the other row's, and
  // fixing it frees the whole group.
  const heldBy = new Map<number, number[]>();
  if (target.commitTogether && !blocksAll) {
    const together = target.commitTogether.field;
    const column = fieldColumn.get(together);
    const groups = new Map<string, Working[]>();
    for (const w of working) {
      if (committed.has(w.row.rowIndex)) continue;
      const value = w.values[together];
      const name = (value === null || value === undefined ? (column ? (w.row.raw[column] ?? "") : "") : String(value)).replace(/\s+/g, " ").trim();
      if (name === "") continue;
      const list = groups.get(name) ?? [];
      list.push(w);
      groups.set(name, list);
    }
    for (const members of groups.values()) {
      const holding = members.filter((w) => blockedRows.has(w.row.rowIndex)).map((w) => w.row.line);
      if (holding.length === 0) continue;
      for (const w of members) if (!blockedRows.has(w.row.rowIndex)) heldBy.set(w.row.rowIndex, [...new Set(holding)].sort((a, b) => a - b));
    }
  }

  const rows: CheckedRow[] = working.map((w) => {
    const isCommitted = committed.has(w.row.rowIndex);
    const held = heldBy.get(w.row.rowIndex) ?? [];
    return {
      rowIndex: w.row.rowIndex,
      line: w.row.line,
      rowKey: w.rowKey,
      values: w.values,
      extras: w.extras,
      signatures: isCommitted ? [] : [...(covering.get(w.row.rowIndex) ?? []), ...wholeFileSignatures],
      blocked: !isCommitted && (blocksAll || blockedRows.has(w.row.rowIndex) || held.length > 0),
      fixed: w.fixed,
      heldBy: held,
      cleanups: w.cleanups,
      status: w.row.status,
    };
  });

  return { columns, rows, issues: out };
}

/**
 * What a proposal does, in one plain sentence (for a screen and the event
 * log). A model's own instructions (a cannot_fix it wrote) come without the
 * row numbers it cited (`withoutRowNumbers`); a person's, or code's, are as
 * they were written.
 */
export function describeProposal(proposal: Proposal, target: IntakeTarget): string {
  const label = (key: string) => target.fields.find((f) => f.key === key)?.label ?? key;
  switch (proposal.kind) {
    case "remap_column":
      return `Read the column "${proposal.column}" as ${label(proposal.field)}.`;
    case "map_value": {
      const field = target.fields.find((f) => f.key === proposal.field);
      const choice = field?.enumValues?.find((c) => c.value === proposal.value)?.label ?? proposal.value ?? proposal.refId ?? "";
      return `Read ${quoteValue(proposal.raw)} as ${choice} (${label(proposal.field)}).`;
    }
    case "transform":
      // "in 1 row", "in 3 rows": a person reads this, so never "row(s)".
      return `Run ${proposal.transform}${proposal.params ? ` ${JSON.stringify(proposal.params)}` : ""} on ${label(proposal.field)}${proposal.rows?.length ? ` in ${proposal.rows.length} ${proposal.rows.length === 1 ? "row" : "rows"}` : ""}.`;
    case "new_enum_value":
      return `Add "${proposal.label ?? proposal.value}" as a new choice for ${label(proposal.field)} (a person decides).`;
    case "new_field":
      return `Keep the column "${proposal.column}" as a new ${proposal.type} field, ${proposal.suggestedKey} (a person decides).`;
    case "leave_out":
      return `Leave out the rows whose ${label(proposal.field)} is ${quoteValue(proposal.raw)}: they aren't going ahead.`;
    case "cannot_fix":
      return isModelWritten(proposal as { source?: string; reason?: string }) ? withoutRowNumbers(proposal.sourceFixInstructions) : proposal.sourceFixInstructions;
  }
}

