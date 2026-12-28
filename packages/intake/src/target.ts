import { matchKey } from "./ladder.js";
import { validateTransformStep, type TransformName, type TransformStep } from "./transforms.js";
import { FIELD_TYPES, type FieldType, type IntakeContext, type IntakeDb, type RefCandidate, type RowValues } from "./types.js";

/**
 * A TARGET is one kind of thing a file can be imported into (product stock,
 * product variants, contacts), described as data: its fields, what a row's
 * key is, the checks a row and the whole file must pass, which rows must go
 * in together, and the host's writer. The package never touches the host's
 * tables: `commit` is the host's.
 */

export interface EnumValue {
  readonly value: string;
  readonly label: string;
  readonly aliases?: readonly string[];
  /**
   * What the choice means in this business ("Shades are up; not billed
   * yet."), for the AI only: sent as `means` with the choice when a value of
   * this field is escalated (200 characters at most are sent). Never shown or
   * matched on.
   */
  readonly description?: string;
}

export interface IntakeField {
  /** The value's key in a checked row (`values[key]`). Letters, digits and _ . */
  readonly key: string;
  /** What people call it; a column headed with this matches exactly. */
  readonly label: string;
  readonly type: FieldType;
  readonly required?: boolean;
  /** Other headings this field answers to ("Amt", "Total due"). */
  readonly aliases?: readonly string[];
  /** For `enum`: the choices. A raw value matches a choice's value, label or aliases. */
  readonly enumValues?: readonly EnumValue[];
  /**
   * For `enum`: whether a new choice may be suggested (default true). False
   * for a fixed list another system defines (a status the destination only
   * knows four of): the AI is then offered only the existing choices.
   */
  readonly allowNewValues?: boolean;
  /**
   * For `enum` and `ref`: what a close spelling (the ladder's fuzzy rung) does.
   * "accept" (the default) takes it. "suggest" leaves the value open, with
   * the close match as a ready-made fix a person accepts or rejects; it is
   * never sent to the AI and never taken without a yes.
   */
  readonly fuzzy?: "accept" | "suggest";
  /**
   * For `enum` and `ref`: the Jaro-Winkler score a close spelling needs, 0 to
   * 1 (default `FUZZY_THRESHOLD`, 0.85). Higher is stricter; 1 turns the
   * fuzzy rung off for this field.
   */
  readonly fuzzyThreshold?: number;
  /**
   * For `enum` and `ref`: what makes a close spelling, besides the score.
   * "near" (an enum's default, 0.3): it must also be a NEAR spelling of the
   * choice, 1 edit off (2 for a name of 8 letters or more: "Mesured") or
   * holding the choice's words ("Measured - waiting on quote"), so "Archived"
   * is never read as "Received" by way of its alias "Arrived". "similar" (a
   * ref's default, and every field's in 0.2): the score alone.
   */
  readonly fuzzyRule?: "near" | "similar";
  /**
   * For the AI only: this business's own rules for choosing a value of this
   * field ("Done, Complete, Finished: installed, unless the words say
   * invoiced."). Sent as `howToChoose` with this field's problems, with a rule
   * to follow them (20 lines of 300 characters at most are sent).
   */
  readonly aiGuidance?: readonly string[];
  /**
   * For `enum` and `ref`: the AI may answer `leave_out` for a value that
   * says the thing isn't going ahead (cancelled, lost, declined). It is a
   * suggestion like any other: nothing is left out until a person accepts
   * it, and then the rows with that value are excluded. Default false.
   */
  readonly offerLeaveOut?: boolean;
  /**
   * The transforms a fix for this field's unreadable values may choose,
   * narrowing the type's own list. `flip_sign` is offered only when named
   * here.
   */
  readonly fixTransforms?: readonly TransformName[];
  /**
   * For `ref`: the records a raw value could mean (a customer, a product),
   * looked up by the host. Called once per distinct value per check; return a
   * short list (the first 50 are used). The ladder then picks exactly one, or
   * leaves it for review.
   */
  readonly resolveRef?: (raw: string, ctx: IntakeContext) => Promise<readonly RefCandidate[]>;
  /** Run on every value of this field before it is checked, in order ("trim", or `{ name: "parse_date", params: { format: "MM/DD/YYYY" } }`). */
  readonly transforms?: readonly (TransformName | TransformStep)[];
}

/** A failed row check: the message names what's wrong in plain words. */
export interface RowInvariant {
  readonly key: string;
  readonly scope: "row";
  readonly label?: string;
  /** Default "row_blocking". A "warning" is shown but never keeps a row out. */
  readonly severity?: "row_blocking" | "warning";
  /** The fields it reads: it only runs on a row whose values for these passed their own checks (default: every field). */
  readonly fields?: readonly string[];
  /**
   * The transforms a fix for this check may run on the fields it reads, on
   * the failing rows. None by default: a check with none is never sent to the
   * AI, and its guidance says what to change in the file.
   */
  readonly fixTransforms?: readonly TransformName[];
  /** The failure, in words, or null when the row passes. Pure. */
  readonly check: (values: RowValues, row: { readonly rowIndex: number; readonly line: number }) => string | null | undefined;
}

/** A row as a batch check sees it. */
export interface InvariantRow {
  readonly rowIndex: number;
  readonly line: number;
  readonly values: RowValues;
  /** True when one of this row's own values failed its check (its values may be incomplete). */
  readonly hasCellIssues: boolean;
}

export interface BatchFailure {
  readonly message: string;
  /** The rows the failure is about; they are kept out together. Empty = the whole file. */
  readonly rowIndexes: readonly number[];
  /** A name for the group (a product or an order number), so each failing group is its own issue. */
  readonly group?: string;
}

/** A check across rows (a product's variants, which may name at most three options between them). Pure. */
export interface BatchInvariant {
  readonly key: string;
  readonly scope: "batch";
  readonly label?: string;
  /** Default "batch_blocking". */
  readonly severity?: "batch_blocking" | "warning";
  /** The fields it reads (and the fields a declared fix may change). */
  readonly fields?: readonly string[];
  /** As on a row check: the transforms a fix may run, none by default. */
  readonly fixTransforms?: readonly TransformName[];
  readonly check: (rows: readonly InvariantRow[]) => readonly BatchFailure[];
}

export type IntakeInvariant = RowInvariant | BatchInvariant;

/** One ready row, as the host's writer receives it. */
export interface ReadyRow {
  readonly rowIndex: number;
  readonly line: number;
  /**
   * Stable across uploads of the same data: upsert on it. Built from the key
   * fields' checked values ("1.0" and "1" are the same position; a ref is its id),
   * joined by U+001F; "#<line>" for a target without a rowKey.
   */
  readonly rowKey: string;
  readonly values: RowValues;
  /** Columns kept beyond the fields (extras: "keep", or an accepted new_field). */
  readonly extras: Readonly<Record<string, string>>;
}

export interface IntakeCommitContext extends IntakeContext {
  readonly uploadId: string;
  readonly userId: string | null;
  /** The transaction the rows are marked committed in: write through it and the two land together. */
  readonly db: IntakeDb;
}

export interface IntakeTargetDefinition {
  /** Letters, digits, _ . - ; unique among the targets an engine serves. */
  readonly key: string;
  readonly label: string;
  readonly fields: readonly IntakeField[];
  /**
   * The field (or fields) that name a row across uploads: a SKU, a product
   * and a position. Required to send corrections for a row; key fields are
   * treated as required. Without one, a row's key is its row number in the
   * file, which only matches a corrected file exported from this upload.
   */
  readonly rowKey?: string | readonly string[];
  readonly invariants?: readonly IntakeInvariant[];
  /**
   * Rows sharing this field's value go in together or not at all (a
   * product's variants). A row whose group has a blocked row is held: it
   * raises no issue of its own, names the lines holding it (`heldBy`), and
   * waits. A commit, and a correction's commit, hands the writer whole groups
   * only. `noun` names the group in words ("product"); default the field's
   * label, lower case.
   */
  readonly commitTogether?: string | { readonly field: string; readonly noun?: string };
  /** What a heading that is a close spelling of a field does: "accept" (default) or "suggest" (as on a field's `fuzzy`). */
  readonly fuzzyColumns?: "accept" | "suggest";
  /**
   * "partial": rows that pass go in, the rest wait (deferred) for a fix.
   * "atomic": all or nothing — any blocking issue refuses the whole commit.
   */
  readonly commitMode: "partial" | "atomic";
  /**
   * The host's writer: gets ready rows only. MUST be idempotent by rowKey
   * (upsert): a retried commit, or a correction re-sent, hands a row again.
   */
  readonly commit: (rows: readonly ReadyRow[], ctx: IntakeCommitContext) => Promise<void>;
  /**
   * Columns that aren't any field: "keep" stores them with the row (extras),
   * "propose" raises each as a question (keep it as a new field?), "ignore"
   * drops them. Default "keep".
   */
  readonly extras?: "keep" | "propose" | "ignore";
}

export interface IntakeTarget extends Omit<IntakeTargetDefinition, "rowKey" | "extras" | "fields" | "invariants" | "commitTogether" | "fuzzyColumns"> {
  readonly invariants: readonly IntakeInvariant[];
  readonly fields: readonly (IntakeField & { readonly transformSteps: readonly TransformStep[] })[];
  readonly rowKey: readonly string[];
  readonly extras: "keep" | "propose" | "ignore";
  /** The group rows commit in, or null when each row stands alone. */
  readonly commitTogether: { readonly field: string; readonly noun: string } | null;
  readonly fuzzyColumns: "accept" | "suggest";
}

const KEY = /^[A-Za-z][A-Za-z0-9_.-]{0,62}$/;

/**
 * Check a target's description once, at start-up, and freeze it. A mistake
 * here is a programming error and throws with the field named: an enum with
 * no choices, a ref with no lookup, a key field that doesn't exist, a
 * transform that isn't built in.
 */
export function defineIntakeTarget(definition: IntakeTargetDefinition): IntakeTarget {
  const where = `defineIntakeTarget(${JSON.stringify(definition?.key)})`;
  if (!definition || typeof definition !== "object") throw new Error("defineIntakeTarget needs a description.");
  if (typeof definition.key !== "string" || !KEY.test(definition.key)) throw new Error(`${where}: key must be letters, digits, _ . or -`);
  if (definition.commitMode !== "partial" && definition.commitMode !== "atomic") throw new Error(`${where}: commitMode is "partial" or "atomic"`);
  if (typeof definition.commit !== "function") throw new Error(`${where}: commit (the host's writer) is required`);
  const extras = definition.extras ?? "keep";
  if (!["keep", "propose", "ignore"].includes(extras)) throw new Error(`${where}: extras is "keep", "propose" or "ignore"`);
  if (!Array.isArray(definition.fields) || definition.fields.length === 0) throw new Error(`${where}: list at least one field`);

  const keys = new Set<string>();
  const rowKey = definition.rowKey === undefined ? [] : typeof definition.rowKey === "string" ? [definition.rowKey] : [...definition.rowKey];
  const fields = definition.fields.map((field) => {
    const at = `${where} field ${JSON.stringify(field?.key)}`;
    if (typeof field.key !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,62}$/.test(field.key)) throw new Error(`${at}: key must be letters, digits or _`);
    if (keys.has(field.key)) throw new Error(`${at}: two fields have this key`);
    keys.add(field.key);
    if (typeof field.label !== "string" || field.label.trim() === "") throw new Error(`${at}: give it a label`);
    if (!FIELD_TYPES.includes(field.type)) throw new Error(`${at}: type is one of ${FIELD_TYPES.join(", ")}`);
    if (field.type === "enum") {
      if (!field.enumValues || field.enumValues.length === 0) throw new Error(`${at}: an enum field lists its enumValues`);
      const seenChoices = new Set<string>();
      for (const choice of field.enumValues) {
        if (typeof choice.value !== "string" || choice.value === "") throw new Error(`${at}: every choice has a value`);
        if (seenChoices.has(choice.value)) throw new Error(`${at}: the choice ${JSON.stringify(choice.value)} is listed twice`);
        if (choice.description !== undefined && typeof choice.description !== "string") throw new Error(`${at}: the choice ${JSON.stringify(choice.value)}'s description is a sentence`);
        seenChoices.add(choice.value);
      }
    }
    if (field.type === "ref" && typeof field.resolveRef !== "function") throw new Error(`${at}: a ref field needs resolveRef (the host's lookup)`);
    const declared: readonly (TransformName | TransformStep)[] = field.transforms ?? [];
    const transformSteps = declared.map((t: TransformName | TransformStep) => {
      const checked = validateTransformStep(t);
      if (!checked.ok) throw new Error(`${at}: ${checked.reason}`);
      return checked.step;
    });
    if ((field.aliases ?? []).some((a: string) => matchKey(a) === "")) throw new Error(`${at}: an alias with no letters or digits can't match anything`);
    if (field.fuzzy !== undefined && field.fuzzy !== "accept" && field.fuzzy !== "suggest") throw new Error(`${at}: fuzzy is "accept" or "suggest"`);
    if (field.fuzzy === "suggest" && field.type !== "enum" && field.type !== "ref") throw new Error(`${at}: only an enum or ref field has close spellings to suggest`);
    if (field.allowNewValues !== undefined && field.type !== "enum") throw new Error(`${at}: allowNewValues is for an enum field`);
    const closeMatch = field.type === "enum" || field.type === "ref";
    if (field.fuzzyThreshold !== undefined) {
      if (!closeMatch) throw new Error(`${at}: only an enum or ref field has a fuzzyThreshold`);
      if (typeof field.fuzzyThreshold !== "number" || !(field.fuzzyThreshold > 0 && field.fuzzyThreshold <= 1)) throw new Error(`${at}: fuzzyThreshold is a number above 0, at most 1`);
    }
    if (field.fuzzyRule !== undefined) {
      if (!closeMatch) throw new Error(`${at}: only an enum or ref field has a fuzzyRule`);
      if (field.fuzzyRule !== "near" && field.fuzzyRule !== "similar") throw new Error(`${at}: fuzzyRule is "near" or "similar"`);
    }
    if (field.offerLeaveOut !== undefined) {
      if (!closeMatch) throw new Error(`${at}: only an enum or ref field can offer leave_out`);
      if (typeof field.offerLeaveOut !== "boolean") throw new Error(`${at}: offerLeaveOut is true or false`);
    }
    if (field.aiGuidance !== undefined && (!Array.isArray(field.aiGuidance) || !field.aiGuidance.every((line: unknown) => typeof line === "string"))) {
      throw new Error(`${at}: aiGuidance is a list of sentences`);
    }
    checkFixTransforms(field.fixTransforms, at);
    const required = Boolean(field.required) || rowKey.includes(field.key);
    return Object.freeze({ ...field, required, transformSteps });
  });
  for (const key of rowKey) if (!keys.has(key)) throw new Error(`${where}: rowKey names ${JSON.stringify(key)}, which isn't a field`);

  const invariantKeys = new Set<string>();
  for (const invariant of definition.invariants ?? []) {
    if (typeof invariant.key !== "string" || invariant.key === "") throw new Error(`${where}: every invariant has a key`);
    if (invariantKeys.has(invariant.key)) throw new Error(`${where}: two invariants have the key ${JSON.stringify(invariant.key)}`);
    invariantKeys.add(invariant.key);
    const scope: string = invariant.scope;
    if (scope !== "row" && scope !== "batch") throw new Error(`${where}: invariant ${invariant.key}'s scope is "row" or "batch"`);
    if (typeof invariant.check !== "function") throw new Error(`${where}: invariant ${invariant.key} needs a check`);
    for (const f of invariant.fields ?? []) if (!keys.has(f)) throw new Error(`${where}: invariant ${invariant.key} reads ${JSON.stringify(f)}, which isn't a field`);
    checkFixTransforms(invariant.fixTransforms, `${where}: invariant ${invariant.key}`);
    if ((invariant.fixTransforms ?? []).length > 0 && (invariant.fields ?? []).length === 0) {
      throw new Error(`${where}: invariant ${invariant.key} lists fixTransforms, so it names the fields they may change`);
    }
  }

  let commitTogether: IntakeTarget["commitTogether"] = null;
  if (definition.commitTogether !== undefined) {
    const raw = typeof definition.commitTogether === "string" ? { field: definition.commitTogether } : definition.commitTogether;
    const field = fields.find((f) => f.key === raw?.field);
    if (!field) throw new Error(`${where}: commitTogether names ${JSON.stringify(raw?.field)}, which isn't a field`);
    const noun = typeof raw.noun === "string" && raw.noun.trim() !== "" ? raw.noun.trim() : field.label.toLowerCase();
    commitTogether = Object.freeze({ field: field.key, noun });
  }
  const fuzzyColumns = definition.fuzzyColumns ?? "accept";
  if (fuzzyColumns !== "accept" && fuzzyColumns !== "suggest") throw new Error(`${where}: fuzzyColumns is "accept" or "suggest"`);

  return Object.freeze({
    key: definition.key,
    label: definition.label,
    fields: Object.freeze(fields),
    rowKey: Object.freeze(rowKey),
    invariants: Object.freeze([...(definition.invariants ?? [])]),
    commitMode: definition.commitMode,
    commit: definition.commit,
    extras,
    commitTogether,
    fuzzyColumns,
  });
}

function checkFixTransforms(list: readonly TransformName[] | undefined, at: string): void {
  if (list === undefined) return;
  if (!Array.isArray(list)) throw new Error(`${at}: fixTransforms is a list of transform names`);
  for (const name of list) {
    const checked = validateTransformStep(name);
    if (!checked.ok) throw new Error(`${at}: ${checked.reason}`);
  }
}

/** Cents as "12.50" / "-3.05", for a message or a file another system reads. */
export function formatMinor(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}
