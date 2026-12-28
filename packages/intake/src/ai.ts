import type { IssueContext } from "./check.js";
import { matchKey } from "./ladder.js";
import type { Proposal, ProposalConfidence, ProposalKind } from "./proposals.js";
import type { IntakeTarget } from "./target.js";
import { TRANSFORM_DESCRIPTIONS, TRANSFORMS_FOR_TYPE, validateTransformStep, type TransformName } from "./transforms.js";
import type { FieldType, IssueKind, IssueScope, IssueSeverity, IssueStatus, RawRow, RefCandidate } from "./types.js";

/**
 * THE AI SEAM. The package ships no SDK and no client and never reads a key:
 * the host passes something that can `complete` a prompt. Only issue groups
 * the deterministic ladder left open reach it; it sees one group at a time,
 * a closed list of what it may choose, the failing values and a few rows; and
 * whatever it answers is parsed leniently, validated with zod, checked
 * against that list, and RE-CHECKED by the same validators before anyone may
 * apply it.
 *
 * Build the provider only where the host's own rules allow a model call —
 * @adminigloo/ai's `mayCallModels()` is true only inside the running app —
 * and pass `mayUseAi` per call from the company's own switch. Either one
 * off, and nothing is sent.
 */

export interface IntakeAiUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface IntakeAiProvider {
  /** The model id, recorded on every metered call. */
  readonly model?: string;
  complete(
    prompt: { readonly system: string; readonly user: string },
    opts: { readonly maxTokens: number; readonly signal?: AbortSignal },
  ): Promise<{ readonly text: string; readonly usage: IntakeAiUsage }>;
}

/**
 * Micros per MILLION tokens, whole numbers — the same shape as
 * @adminigloo/ai's `TokenRate` ($1.00 per MTok is 1_000_000), so the host can
 * pass the row it already keeps.
 */
export interface IntakeTokenRate {
  readonly inputMicrosPerMTok: number;
  readonly outputMicrosPerMTok: number;
}

/** One metered call, as the host's recorder hears it (create-app would write it to ai_usage). */
export interface IntakeAiCallUsage {
  readonly tenantId: string;
  readonly uploadId: string;
  readonly signature: string;
  readonly model: string | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly ms: number;
  /** Null when no `rates` were given. */
  readonly costMicros: number | null;
  readonly outcome: AiCallOutcome;
}

export type AiCallOutcome = "applyable" | "advisory" | "cannot_fix" | "downgraded" | "rejected" | "unparseable" | "timeout" | "error";

export interface IntakeAiOptions {
  readonly provider: IntakeAiProvider;
  /** The most calls one upload may make, ever (corrections included). Default 25. */
  readonly maxCalls?: number;
  /** Calls in flight at once. Default 4. */
  readonly maxConcurrency?: number;
  /** One call's limit; a slower one is abandoned and the group stays open. Default 20000. */
  readonly timeoutMs?: number;
  /** Output tokens per call. Default 400. */
  readonly maxTokens?: number;
  /** Rows shown with each problem. Default 3. */
  readonly sampleRows?: number;
  readonly rates?: IntakeTokenRate;
  /** Hears every metered call (after it is written to intake_event). Awaited and contained. */
  readonly recordUsage?: (usage: IntakeAiCallUsage) => void | Promise<void>;
  /**
   * The host's own words, added to the end of every prompt's system rules
   * (2,000 characters at most): what the business is, and that every
   * suggestion waits for a person's Accept, so a best-fit pick is wanted.
   */
  readonly context?: string;
  /**
   * The least confidence a suggestion may have and still be offered. An
   * answer below it (or with none: that counts as "low") is kept as
   * cannot_fix with the group's own guidance, its outcome "downgraded".
   * Default: no floor.
   */
  readonly minConfidence?: ProposalConfidence;
}

export const INTAKE_AI_DEFAULTS = { maxCalls: 25, maxConcurrency: 4, timeoutMs: 20_000, maxTokens: 400, sampleRows: 3 } as const;

/** round((in × inRate + out × outRate) / 1 000 000), in micros. */
export function aiCostMicros(usage: IntakeAiUsage, rates: IntakeTokenRate): number {
  return Math.round((usage.inputTokens * rates.inputMicrosPerMTok + usage.outputTokens * rates.outputMicrosPerMTok) / 1_000_000);
}

/** What an issue group looks like to the AI seam (a stored group or a fresh draft). */
export interface EscalationIssue {
  readonly signature: string;
  readonly kind: IssueKind;
  readonly scope: IssueScope;
  readonly column: string | null;
  readonly field: string | null;
  readonly rawValue: string | null;
  readonly rowIndexes: readonly number[];
  readonly message: string;
  readonly guidance: string;
  readonly context: IssueContext;
}

/**
 * THE CLOSED LIST for one issue group: the only proposal kinds, fields,
 * choices, record ids, transforms and rows an answer may name.
 */
export interface AllowList {
  readonly kinds: readonly ProposalKind[];
  readonly column: string | null;
  readonly field: string | null;
  readonly raw: string | null;
  readonly remapFields: readonly { readonly key: string; readonly label: string; readonly type: FieldType }[];
  readonly values: readonly { readonly value: string; readonly label: string }[];
  readonly refs: readonly RefCandidate[];
  readonly transforms: readonly TransformName[];
  readonly transformFields: readonly string[];
  readonly rows: readonly number[];
}

/**
 * The closed list for an issue group, or null when the AI has nothing to
 * offer it (a missing value, a duplicate key, a record with no candidates):
 * those keep their deterministic guidance and never cost a call.
 */
export function allowListFor(target: IntakeTarget, issue: EscalationIssue, mappedFields: ReadonlySet<string>): AllowList | null {
  const field = issue.field ? target.fields.find((f) => f.key === issue.field) : undefined;
  const empty = { column: issue.column, field: issue.field, raw: issue.rawValue, remapFields: [], values: [], refs: [], transforms: [], transformFields: [], rows: [] };
  switch (issue.kind) {
    case "unmapped_column": {
      const remapFields = target.fields.filter((f) => !mappedFields.has(f.key)).map((f) => ({ key: f.key, label: f.label, type: f.type }));
      const kinds: ProposalKind[] = [];
      if (remapFields.length > 0) kinds.push("remap_column");
      if (target.extras === "propose") kinds.push("new_field");
      if (kinds.length === 0) return null;
      return { ...empty, kinds: [...kinds, "cannot_fix"], remapFields };
    }
    case "unknown_column":
      return target.extras === "propose" ? { ...empty, kinds: ["new_field", "cannot_fix"] } : null;
    case "invalid_type": {
      if (!field) return null;
      // A price with real digits past the cents can't be fixed by any built-in
      // transform (none rounds), so the question would have no answer.
      if (issue.context.reasonCode === "too_many_decimals") return null;
      const transforms = field.fixTransforms ?? TRANSFORMS_FOR_TYPE[field.type];
      return transforms.length > 0 ? { ...empty, kinds: ["transform", "cannot_fix"], transforms, transformFields: [field.key] } : null;
    }
    case "unknown_enum": {
      if (!field?.enumValues) return null;
      const kinds: ProposalKind[] = [
        "map_value",
        ...(field.allowNewValues === false ? [] : (["new_enum_value"] as const)),
        ...(field.offerLeaveOut === true ? (["leave_out"] as const) : []),
        "cannot_fix",
      ];
      return { ...empty, kinds, values: field.enumValues.map((c) => ({ value: c.value, label: c.label })) };
    }
    case "unknown_ref": {
      const refs = issue.context.candidates ?? [];
      const kinds: ProposalKind[] = ["map_value", ...(field?.offerLeaveOut === true ? (["leave_out"] as const) : []), "cannot_fix"];
      return refs.length > 0 ? { ...empty, kinds, refs } : null;
    }
    case "invariant_violation": {
      // Only the fixes the target declared for this check; none by default,
      // and a check with none keeps its own guidance and costs no call.
      const invariant = target.invariants.find((i) => i.key === issue.context.invariantKey);
      const transforms = invariant?.fixTransforms ?? [];
      const fields = invariant?.fields ?? [];
      if (transforms.length === 0 || fields.length === 0 || issue.rowIndexes.length === 0) return null;
      return { ...empty, kinds: ["transform", "cannot_fix"], transforms, transformFields: [...fields], rows: issue.rowIndexes };
    }
    case "missing_required":
    case "duplicate_key":
      return null;
  }
}

export const INTAKE_SYSTEM_PROMPT = [
  "You fix problems in rows a business is importing from a spreadsheet.",
  "Code has already checked the file; you see only one problem it could not settle on its own.",
  "Rules:",
  '- Choose exactly ONE fix whose "kind" is listed in "allowed.kinds".',
  "- Copy field keys, choice values, record ids, transform names and row numbers exactly as listed. Never invent one: anything not listed is thrown away.",
  "- If no listed fix is right, answer cannot_fix with one or two plain sentences telling the person what to change in their own file.",
  '- Add an "explanation": one plain sentence a shop owner would understand, saying why this fix fits, and a "confidence": "high", "medium" or "low".',
  '- Never write a row or line number in your words ("explanation", "sourceFixInstructions"): the person\'s screen numbers rows its own way. Say "this row" or "these rows".',
  "- Answer with a single JSON object and nothing else.",
].join("\n");

/** Added to the rules when the problem's field has the host's `aiGuidance`. */
export const HOW_TO_CHOOSE_RULE =
  '- "howToChoose" is this business\'s own rules for this field: follow them, and pick the best fit rather than cannot_fix wherever they say to.';

/** The most of the host's words one prompt carries: a field's `aiGuidance`, a choice's `description`, `context`. */
export const PROMPT_LIMITS = { guidanceLines: 20, guidanceLineChars: 300, meansChars: 200, meansTotalChars: 6000, contextChars: 2000 } as const;

const SHAPES: Readonly<Record<ProposalKind, string>> = {
  remap_column: '{"kind":"remap_column","column":"<the column>","field":"<a field key from allowed.fields>","explanation":"<one plain sentence>"}',
  map_value:
    '{"kind":"map_value","field":"<field key>","raw":"<the value>","value":"<a choice value>","explanation":"<one plain sentence>"} (or "refId":"<a record id>" for records)',
  transform: '{"kind":"transform","field":"<field key>","transform":"<a transform name>","params":{},"explanation":"<one plain sentence>"}',
  new_enum_value: '{"kind":"new_enum_value","field":"<field key>","value":"<new choice value>","label":"<its name>","explanation":"<one plain sentence>"}',
  new_field:
    '{"kind":"new_field","column":"<the column>","suggestedKey":"<snake_case key>","type":"string|number|money|date|boolean","explanation":"<one plain sentence>"}',
  leave_out:
    '{"kind":"leave_out","field":"<field key>","raw":"<the value>","explanation":"<one plain sentence>"} (only when the value says it isn\'t going ahead: cancelled, lost, declined; a person then leaves these rows out)',
  cannot_fix: '{"kind":"cannot_fix","sourceFixInstructions":"<what to change in the file, in plain words>","explanation":"<one plain sentence>"}',
};

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

/** What the host adds to every prompt (`IntakeAiOptions`). */
export interface EscalationPromptOptions {
  /** The host's own words, added to the end of the system rules. */
  readonly context?: string;
}

/** A sample row as a prompt shows it: its cells, and the file's line when known. */
export interface EscalationSample {
  readonly rowIndex: number;
  /** The file's own line, shown to the model instead of the 0-based index (0.3). */
  readonly line?: number;
  readonly raw: RawRow;
}

/**
 * The prompt for one issue group: the problem, a few of its rows, and the
 * closed list, with what the host knows: each choice's `description` (sent
 * as `means`), the field's `aiGuidance` (sent as `howToChoose`, with a rule
 * to follow it) and `options.context` (the end of the system rules).
 *
 * A sample row carries the file's `line`, or nothing, never the 0-based row
 * index; only a fix that names rows (a check's transform) shows `row`, the
 * number it must copy into its answer.
 */
export function buildEscalationPrompt(
  target: IntakeTarget,
  issue: EscalationIssue,
  allow: AllowList,
  samples: readonly EscalationSample[],
  options: EscalationPromptOptions = {},
): { system: string; user: string } {
  const field = issue.field ? target.fields.find((f) => f.key === issue.field) : undefined;
  const declined = issue.context.declined?.id;
  const problem = {
    kind: issue.kind,
    message: issue.message,
    ...(issue.column ? { column: issue.column } : {}),
    ...(field ? { field: { key: field.key, label: field.label, type: field.type } } : {}),
    ...(issue.rawValue !== null ? { value: clip(issue.rawValue, 300) } : {}),
    examples: issue.context.examples.map((e) => clip(e, 120)),
    rowsAffected: issue.rowIndexes.length || "every row",
    ...(issue.context.reason ? { reason: issue.context.reason } : {}),
    // A close spelling a person already said no to.
    ...(declined ? { personRejected: declined } : {}),
  };
  // The cell in question goes first, so a wide row's 25-cell cut never hides it.
  const own = (k: string) => k === issue.column || (field !== undefined && k === field.key);
  const namesRows = allow.rows.length > 0;
  const rows = samples.map((s) => ({
    ...(namesRows ? { row: s.rowIndex } : typeof s.line === "number" ? { line: s.line } : {}),
    cells: Object.fromEntries(
      [...Object.entries(s.raw).filter(([k]) => own(k)), ...Object.entries(s.raw).filter(([k]) => !own(k))].slice(0, 25).map(([k, v]) => [clip(k, 60), clip(v, 120)]),
    ),
  }));
  // What each choice means, while the budget lasts: a long list doesn't make a long prompt.
  const meaning = new Map((field?.enumValues ?? []).map((c) => [c.value, typeof c.description === "string" ? c.description.trim() : ""] as const));
  let meansLeft: number = PROMPT_LIMITS.meansTotalChars;
  const choices = allow.values.slice(0, 200).map((c) => {
    const said = meaning.get(c.value) ?? "";
    if (said === "" || meansLeft <= 0) return c;
    const means = clip(said, PROMPT_LIMITS.meansChars);
    meansLeft -= means.length;
    return { ...c, means };
  });
  const howToChoose = (field?.aiGuidance ?? [])
    .filter((line): line is string => typeof line === "string" && line.trim() !== "")
    .slice(0, PROMPT_LIMITS.guidanceLines)
    .map((line) => clip(line.trim(), PROMPT_LIMITS.guidanceLineChars));
  const allowed = {
    kinds: allow.kinds,
    ...(allow.remapFields.length ? { fields: allow.remapFields } : {}),
    ...(allow.values.length ? { choices } : {}),
    ...(allow.refs.length ? { records: allow.refs } : {}),
    ...(allow.transforms.length
      ? {
          transforms: allow.transforms.map((name) => ({ name, does: TRANSFORM_DESCRIPTIONS[name] })),
          transformFields: allow.transformFields,
        }
      : {}),
    ...(allow.rows.length ? { rows: allow.rows.slice(0, 200), rowsNote: 'For this problem a transform also takes "rows": the row numbers to change.' } : {}),
  };
  const user = JSON.stringify({
    import: target.label,
    problem,
    sampleRows: rows,
    ...(howToChoose.length ? { howToChoose } : {}),
    allowed,
    answerShapes: allow.kinds.map((k) => SHAPES[k]),
  });
  const context = typeof options.context === "string" ? clip(options.context.trim(), PROMPT_LIMITS.contextChars) : "";
  const system = [INTAKE_SYSTEM_PROMPT, ...(howToChoose.length ? [HOW_TO_CHOOSE_RULE] : []), ...(context ? [context] : [])].join("\n");
  return { system, user };
}

/** An issue group as escalation weighs it: where it stands, besides what the AI would be shown. */
export interface CandidateIssue extends EscalationIssue {
  readonly severity: IssueSeverity;
  /** Default "open" (a fresh check's drafts). */
  readonly status?: IssueStatus;
  /** True when the group already carries a suggestion (the AI's, a person's, or a close spelling's). */
  readonly hasProposal?: boolean;
}

function severityOrder(s: IssueSeverity): number {
  return s === "batch_blocking" ? 0 : s === "row_blocking" ? 1 : 2;
}

/**
 * The groups worth a call, each with its closed list, in the order they are
 * asked: open groups with no suggestion yet that the AI can help with (see
 * `allowListFor`), blocking before warnings, bigger before smaller, then by
 * signature so two runs ask in the same order. A warning goes only while
 * something blocks: on an upload that's otherwise ready it keeps no row out,
 * so it isn't worth a call. Pure: the engine and a recorded walkthrough
 * choose the same groups.
 */
export function escalationCandidates<T extends CandidateIssue>(
  target: IntakeTarget,
  issues: readonly T[],
  mappedFields: ReadonlySet<string>,
): { readonly issue: T; readonly allow: AllowList }[] {
  const blocking = issues.some((i) => i.severity !== "warning" && (i.status ?? "open") !== "resolved");
  const out: { issue: T; allow: AllowList }[] = [];
  for (const issue of issues) {
    if ((issue.status ?? "open") !== "open" || issue.hasProposal) continue;
    if (!blocking && issue.severity === "warning") continue;
    const allow = allowListFor(target, issue, mappedFields);
    if (allow) out.push({ issue, allow });
  }
  return out.sort(
    (a, b) =>
      severityOrder(a.issue.severity) - severityOrder(b.issue.severity) ||
      b.issue.rowIndexes.length - a.issue.rowIndexes.length ||
      a.issue.signature.localeCompare(b.issue.signature),
  );
}

/**
 * The rows shown with one group's prompt: its own rows first (up to `n`), or
 * for a column problem the first rows with something in that column, or the
 * file's first rows. With `headers`, each row's cells are put in the file's
 * column order (a stored row's cells may come back in another order), so the
 * same file always makes the same prompt. A row's `line` comes along when it
 * has one. Pure.
 */
export function escalationSamples<R extends { readonly rowIndex: number; readonly line?: number; readonly raw: RawRow }>(
  issue: Pick<EscalationIssue, "rowIndexes" | "column">,
  rows: readonly R[],
  n: number,
  headers?: readonly string[],
): { rowIndex: number; line?: number; raw: RawRow }[] {
  const chosen: R[] = [];
  if (n <= 0) return [];
  if (issue.rowIndexes.length > 0) {
    const byIndex = new Map(rows.map((r) => [r.rowIndex, r] as const));
    for (const i of issue.rowIndexes) {
      const r = byIndex.get(i);
      if (r) chosen.push(r);
      if (chosen.length >= n) break;
    }
  } else if (issue.column) {
    for (const r of rows) {
      if ((r.raw[issue.column] ?? "").trim() !== "") chosen.push(r);
      if (chosen.length >= n) break;
    }
  } else chosen.push(...rows.slice(0, n));
  return chosen.map((r) => ({ rowIndex: r.rowIndex, ...(typeof r.line === "number" ? { line: r.line } : {}), raw: headers ? inColumnOrder(r.raw, headers) : r.raw }));
}

function inColumnOrder(raw: RawRow, headers: readonly string[]): RawRow {
  const out: Record<string, string> = {};
  for (const h of headers) if (h in raw) out[h] = raw[h]!;
  for (const [k, v] of Object.entries(raw)) if (!(k in out)) out[k] = v;
  return out;
}

/** How many opening brackets `readModelJson` tries before it gives up on a reply. */
const MAX_JSON_STARTS = 64;

/**
 * The first JSON object or array in a model's reply, or null when there is
 * none. The reply is walked from each `{` or `[` in turn: the walk follows
 * quoted strings (and their escapes) so a bracket inside a string doesn't
 * count, and stops where the opening bracket is closed. That stretch is
 * handed to JSON.parse; if it isn't JSON (prose that happened to hold a
 * bracket), the next opening bracket is tried. Code fences, a sentence before
 * the answer and a remark after it are all just text around the stretch.
 */
export function readModelJson(reply: string): unknown {
  if (typeof reply !== "string") return null;
  let tries = 0;
  for (let at = findOpening(reply, 0); at !== -1 && tries < MAX_JSON_STARTS; at = findOpening(reply, at + 1)) {
    tries += 1;
    const end = closingIndex(reply, at);
    if (end === -1) continue;
    try {
      return JSON.parse(reply.slice(at, end + 1)) as unknown;
    } catch {
      /* not JSON: move on to the next opening bracket */
    }
  }
  return null;
}

function findOpening(reply: string, from: number): number {
  for (let i = from; i < reply.length; i += 1) {
    const ch = reply.charCodeAt(i);
    if (ch === 0x7b /* { */ || ch === 0x5b /* [ */) return i;
  }
  return -1;
}

/** Where the bracket at `at` is closed, or -1 when it never is or a closer doesn't pair with its opener. */
function closingIndex(reply: string, at: number): number {
  const expected: string[] = [];
  let inString = false;
  for (let i = at; i < reply.length; i += 1) {
    const ch = reply[i];
    if (inString) {
      if (ch === "\\") i += 1;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === "{" || ch === "[") {
      expected.push(ch === "{" ? "}" : "]");
    } else if (ch === "}" || ch === "]") {
      if (expected.pop() !== ch) return -1;
      if (expected.length === 0) return i;
    }
  }
  return -1;
}

/** The model's own words on a proposal (its explanation and confidence), carried onto the canonical one. */
function said(proposal: Proposal): { explanation?: string; confidence?: ProposalConfidence } {
  return {
    ...(proposal.explanation ? { explanation: proposal.explanation } : {}),
    ...(proposal.confidence ? { confidence: proposal.confidence } : {}),
  };
}

/**
 * A parsed proposal against the closed list. Anything it names that isn't on
 * the list — an invented id, a field it may not map, a transform that isn't
 * built in, a row outside the problem — refuses the whole proposal, with the
 * reason in words. An accepted one comes back canonical (the raw value is the
 * issue's own, a choice by its exact value).
 */
export function checkAgainstAllowList(
  proposal: Proposal,
  allow: AllowList,
  target: IntakeTarget,
): { ok: true; proposal: Proposal } | { ok: false; reason: string } {
  if (!allow.kinds.includes(proposal.kind)) return { ok: false, reason: `A ${proposal.kind} isn't one of the fixes allowed for this problem.` };
  const fieldLabel = (key: string) => target.fields.find((f) => f.key === key)?.label ?? key;
  switch (proposal.kind) {
    case "cannot_fix":
      return { ok: true, proposal };
    case "remap_column": {
      if (allow.column === null || matchKey(proposal.column) !== matchKey(allow.column)) {
        return { ok: false, reason: `It named the column "${proposal.column}", which isn't the one in question.` };
      }
      if (!allow.remapFields.some((f) => f.key === proposal.field)) {
        return { ok: false, reason: `It named the field "${proposal.field}", which isn't one this column may be read as.` };
      }
      return { ok: true, proposal: { ...proposal, column: allow.column } };
    }
    case "map_value": {
      if (proposal.field !== allow.field || allow.raw === null) return { ok: false, reason: `It named the field "${proposal.field}", which isn't the one in question.` };
      if (allow.refs.length > 0) {
        const id = proposal.refId ?? proposal.value;
        const hit = allow.refs.find((r) => r.id === id);
        if (!hit) return { ok: false, reason: `It named the record "${String(id)}", which isn't one of the ${allow.refs.length} ${fieldLabel(proposal.field)} records offered.` };
        return { ok: true, proposal: { kind: "map_value", field: proposal.field, raw: allow.raw, refId: hit.id, ...said(proposal) } };
      }
      const wanted = proposal.value ?? "";
      const hit = allow.values.find((v) => v.value === wanted) ?? allow.values.find((v) => matchKey(v.value) === matchKey(wanted) && matchKey(wanted) !== "");
      if (!hit) return { ok: false, reason: `It named the choice "${wanted}", which isn't one of the choices for ${fieldLabel(proposal.field)}.` };
      return { ok: true, proposal: { kind: "map_value", field: proposal.field, raw: allow.raw, value: hit.value, ...said(proposal) } };
    }
    case "leave_out":
      if (proposal.field !== allow.field || allow.raw === null) return { ok: false, reason: `It named the field "${proposal.field}", which isn't the one in question.` };
      return { ok: true, proposal: { kind: "leave_out", field: proposal.field, raw: allow.raw, ...said(proposal) } };
    case "transform": {
      if (!allow.transformFields.includes(proposal.field)) return { ok: false, reason: `It named the field "${proposal.field}", which this fix may not change.` };
      if (!allow.transforms.includes(proposal.transform as TransformName)) {
        return { ok: false, reason: `"${proposal.transform}" isn't one of the transforms allowed here (${allow.transforms.join(", ")}).` };
      }
      const step = validateTransformStep({ name: proposal.transform, params: proposal.params });
      if (!step.ok) return { ok: false, reason: step.reason };
      let rows: number[] | undefined;
      if (allow.rows.length > 0) {
        rows = [...new Set(proposal.rows ?? allow.rows)];
        const stray = rows.find((r) => !allow.rows.includes(r));
        if (stray !== undefined) return { ok: false, reason: `It named row ${stray}, which isn't one of this problem's rows.` };
        if (rows.length === 0) return { ok: false, reason: "It named no rows to change." };
      }
      return {
        ok: true,
        proposal: {
          kind: "transform",
          field: proposal.field,
          transform: step.step.name,
          ...(step.step.params ? { params: step.step.params } : {}),
          ...(rows ? { rows } : {}),
          ...said(proposal),
        },
      };
    }
    case "new_enum_value":
      if (proposal.field !== allow.field) return { ok: false, reason: `It named the field "${proposal.field}", which isn't the one in question.` };
      return { ok: true, proposal };
    case "new_field": {
      if (allow.column === null || matchKey(proposal.column) !== matchKey(allow.column)) {
        return { ok: false, reason: `It named the column "${proposal.column}", which isn't the one in question.` };
      }
      if (target.fields.some((f) => f.key === proposal.suggestedKey)) {
        return { ok: false, reason: `"${proposal.suggestedKey}" is already a field; a new field needs a new key.` };
      }
      return { ok: true, proposal: { ...proposal, column: allow.column } };
    }
  }
}
