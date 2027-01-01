import {
  composeRecurring,
  foldHiddenAdjustments,
  isStarter,
  requiredAtPrice,
  requiredFor,
  type AppliedModifier,
  type ComposedRecurring,
  type Ends,
  type OnCall,
  type StarterLineFacts,
} from "./compose.js";
import { fillRuleWording, licensedOnTheCall, starterRuleSchema, type EstimateRules, type RecurringRule, type RuleWordingValues } from "./estimate-rules.js";
import type { EstimateItemRow, EstimateRow } from "./types.js";
import type { EstimateRecurringWire, FeatureStage, PublicQuoteRecurring, StarterRuleWire } from "./wire.js";

/**
 * An estimate's lines and terms as stored (0.10): which lines are
 * estimate-level adjustments, what a customer sees of them, and the monthly
 * lines and starter an estimate made under estimate rules carries. Shared by
 * the staff detail, the quote, the event snapshot and the invoice bridge, so
 * every customer surface folds a hidden adjustment the same way.
 */

export type LineKind = "item" | "modifier" | "minimum";

/** A line's kind: older lines (and any unknown value) are items. */
export function lineKindOf(item: { lineKind?: string | null }): LineKind {
  return item.lineKind === "modifier" || item.lineKind === "minimum" ? item.lineKind : "item";
}

function derived(item: { derived?: unknown }): Record<string, unknown> {
  return item.derived && typeof item.derived === "object" ? (item.derived as Record<string, unknown>) : {};
}

/** A software-feature line's stage (from its derivation); null for every other line. */
export function stageOfLine(item: { derived?: unknown }): FeatureStage | null {
  const stage = derived(item)["stage"];
  return stage === "feature" || stage === "addon" || stage === "base" ? stage : null;
}

/**
 * A line whose every count is within what's included (0.10): kept on the
 * estimate at $0 so staff (and the lead's emails) see what the customer
 * answered ("2 connections (included)"), and listed at $0 on the quote.
 */
export function isIncludedLine(item: { derived?: unknown; total?: number; lowTotal?: number; highTotal?: number }): boolean {
  return derived(item)["included"] === true && (item.total ?? 0) === 0 && (item.lowTotal ?? 0) === 0 && (item.highTotal ?? 0) === 0;
}

/**
 * The note a line priced by a person carries until it's priced. THE SAME TEXT
 * as estimates.ts' `QUOTE_REQUEST_NOTE` (a test holds them equal); a copy, so
 * this module doesn't load the estimates module.
 */
export const ON_CALL_NOTE = "Quote requested — this product is priced by a person, not the instant estimate.";

/** A line priced on the call ("quote requested"): nobody has priced it yet. */
export function isOnCallLine(item: { notes?: string | null; priceOverridden?: boolean; total?: number; lowTotal?: number; highTotal?: number }): boolean {
  return item.notes === ON_CALL_NOTE && item.priceOverridden !== true && (item.total ?? 0) === 0 && (item.lowTotal ?? 0) === 0 && (item.highTotal ?? 0) === 0;
}

/** An adjustment line is shown to the customer unless its rule said otherwise. */
function shownOf(item: { derived?: unknown }): boolean {
  return derived(item)["shownToCustomer"] !== false;
}

type FoldRow = Pick<EstimateItemRow, "total" | "lowTotal" | "highTotal" | "quantity" | "unitPrice" | "laborPrice" | "derived" | "sortOrder"> & {
  lineKind?: string | null;
};

/**
 * The lines a CUSTOMER sees, in order (0.10): a modifier that isn't shown is
 * removed and spread over the feature lines by largest remainder
 * (`foldHiddenAdjustments`), so the totals stay exact to the cent. By default
 * an adjustment that adds nothing at the price charged (a minimum that only
 * lifted the low end) is left out too; pass `keepZeroAdjustments` to keep it
 * (the event snapshot does, for its range). For an estimate with no
 * adjustments this is its lines, as they are. The invoice bridge bills these.
 */
export function customerLinesOf<T extends FoldRow>(items: readonly T[], options: { keepZeroAdjustments?: boolean } = {}): T[] {
  const sorted = [...items].sort((a, b) => a.sortOrder - b.sortOrder);
  if (!sorted.some((item) => lineKindOf(item) !== "item")) return sorted;
  const folded = foldHiddenAdjustments(
    sorted.map((item, i) => ({
      i,
      low: item.lowTotal,
      point: item.total,
      high: item.highTotal,
      kind: lineKindOf(item),
      stage: lineKindOf(item) === "item" ? stageOfLine(item) : null,
      shownToCustomer: lineKindOf(item) === "item" || shownOf(item),
    })),
  );
  const out: T[] = [];
  for (const line of folded) {
    const item = sorted[line.i] as T;
    if (line.kind !== "item" && line.point === 0 && !options.keepZeroAdjustments) continue;
    if (line.point === item.total && line.low === item.lowTotal && line.high === item.highTotal) {
      out.push(item);
      continue;
    }
    const quantity = Math.max(1, item.quantity);
    out.push({
      ...item,
      total: line.point,
      lowTotal: line.low,
      highTotal: line.high,
      unitPrice: Math.round((line.point - item.laborPrice * quantity) / quantity),
    });
  }
  return out;
}

// --- Stored terms ---------------------------------------------------------------------------------

/** One monthly line as an estimate keeps it: the rule as it was, its units, and its prices. */
export interface StoredRecurring {
  rule: RecurringRule;
  units: number | null;
  result: ComposedRecurring;
}

/** Was this estimate made under estimate rules (or given modifiers, a minimum or monthly lines by staff)? */
export function isComposedEstimate(row: Pick<EstimateRow, "modifiers" | "minimumCents" | "recurring">): boolean {
  return (
    (row.modifiers !== null && row.modifiers !== undefined) ||
    (row.minimumCents !== null && row.minimumCents !== undefined) ||
    (row.recurring !== null && row.recurring !== undefined)
  );
}

/** The modifiers an estimate applied, as stored; null when it has none stored. */
export function appliedModifiersOf(value: unknown): AppliedModifier[] | null {
  if (!Array.isArray(value)) return null;
  return value
    .filter((m): m is Record<string, unknown> => Boolean(m) && typeof m === "object")
    .filter((m) => typeof m["id"] === "string" && typeof m["lowBp"] === "number" && typeof m["pointBp"] === "number" && typeof m["highBp"] === "number")
    .map((m) => ({
      id: m["id"] as string,
      label: typeof m["label"] === "string" ? (m["label"] as string) : (m["id"] as string),
      lowBp: m["lowBp"] as number,
      pointBp: m["pointBp"] as number,
      highBp: m["highBp"] as number,
      shownToCustomer: m["shownToCustomer"] !== false,
    }));
}

/**
 * WHAT A COMPOSED ESTIMATE'S WORDS SAY, KEPT ON IT (0.10). The minimum's
 * label, the starter (its tiers and both wordings), the change rate and the
 * warranty days, as the rules were when the estimate was made. Everything a
 * customer reads about its terms (the starter, the warranty in the upkeep
 * sentence, the minimum's line) is rendered from here and from the estimate's
 * own minimum and monthly lines (which keep each rule as it was), never from
 * the rules as they are now: editing or clearing the rules never changes an
 * estimate already made, or an open quote.
 */
export interface EstimateTermsSnapshot {
  minimumLabel: string | null;
  starter: StarterRuleWire | null;
  changeRateCents: number | null;
  warrantyDays: number | null;
}

/** The snapshot of the rules' words an estimate keeps (`terms`). */
export function termsSnapshotOf(rules: EstimateRules): EstimateTermsSnapshot {
  const starter = rules.minimum?.starter ?? null;
  return {
    minimumLabel: rules.minimum?.label ?? null,
    starter: starter
      ? { tierKeys: [...starter.tierKeys], allowsModifiers: starter.allowsModifiers, publicWording: starter.publicWording, quoteWording: starter.quoteWording }
      : null,
    changeRateCents: rules.changeRateCents,
    warrantyDays: rules.warrantyDays,
  };
}

/** An estimate's stored `terms`; null when it has none (made without rules). Never throws. */
export function storedTermsOf(value: unknown): EstimateTermsSnapshot | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const starter = starterRuleSchema.safeParse(v["starter"]);
  const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
  return {
    minimumLabel: typeof v["minimumLabel"] === "string" ? (v["minimumLabel"] as string) : null,
    starter: starter.success ? (starter.data as StarterRuleWire) : null,
    changeRateCents: num(v["changeRateCents"]),
    warrantyDays: num(v["warrantyDays"]),
  };
}

/** The monthly lines an estimate keeps, as stored; null when it has none stored. */
export function storedRecurringOf(value: unknown): StoredRecurring[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter(
    (entry): entry is StoredRecurring =>
      Boolean(entry) &&
      typeof entry === "object" &&
      typeof (entry as StoredRecurring).rule === "object" &&
      (entry as StoredRecurring).rule !== null &&
      typeof (entry as StoredRecurring).result === "object" &&
      (entry as StoredRecurring).result !== null,
  );
}

/**
 * The one-time price an estimate's monthly lines follow, for a first look
 * before its recompute prices them exactly: its range before tax, and its
 * subtotal at the point (before the discount, owner default B).
 */
export function oneTimeOf(row: Pick<EstimateRow, "rangeLow" | "rangeHigh" | "subtotal" | "discount">): Ends {
  return { low: row.rangeLow, point: row.subtotal, high: row.rangeHigh };
}

/** Each stored monthly line, re-priced from a one-time price (a recompute). */
export function restoreRecurring(stored: readonly StoredRecurring[], oneTime: Ends): StoredRecurring[] {
  return stored.map((entry) => ({ rule: entry.rule, units: entry.units, result: composeRecurring(entry.rule, entry.units ?? undefined, oneTime) }));
}

/** A monthly line that waits for a price (nothing priced here yet): no amount, never required. */
export function isPendingRecurring(entry: Pick<StoredRecurring, "result">): boolean {
  return entry.result.pending === true;
}

/**
 * The monthly lines on the staff wire and in the event snapshot. `atPrice`
 * (the staff detail: the final price, after the discount) decides whether
 * each first term is required the way the quote does (`requiredAtPrice`),
 * with `onCall` "part" turning a "yes" into "if_under". Without it, the
 * estimate's own judgment (`required` as composed). A line that waits for a
 * price carries `pending: true`.
 */
export function recurringWire(stored: readonly StoredRecurring[], options: { atPrice?: number; onCall?: OnCall } = {}): EstimateRecurringWire[] {
  return stored.map(({ rule, units, result }) => {
    const pending = result.pending === true;
    const at = options.atPrice;
    const required =
      !pending && typeof at === "number" ? requiredFor(result.requiredBelowCents, { low: at, high: at, atPrice: at }, options.onCall ?? "none") : result.required;
    return {
      ruleId: result.ruleId,
      label: result.label,
      kind: rule.kind,
      units,
      unit: rule.kind === "per_unit_monthly" ? { ...rule.unit } : null,
      monthlyLow: result.monthly.low,
      monthly: result.monthly.point,
      monthlyHigh: result.monthly.high,
      includedChangeHours: result.includedChangeHours ? { ...result.includedChangeHours } : null,
      termMonths: result.termMonths,
      required,
      requiredBelowCents: result.requiredBelowCents,
      ...(pending ? { pending: true as const } : {}),
    };
  });
}

/**
 * The monthly lines as the quote shows them: at the price the quote charges.
 * Whether a first term is required is decided at that final price, after
 * the discount (`requiredAtPrice`), exactly as the staff detail decides it.
 * A line still waiting for a price is left off.
 */
export function quoteRecurring(stored: readonly StoredRecurring[], oneTimePoint: number): PublicQuoteRecurring[] {
  return stored
    .filter((entry) => !isPendingRecurring(entry))
    .map(({ rule, units, result }) => {
      const monthly = result.monthly.point;
      return {
        label: result.label,
        monthly,
        includedChangeHours:
          rule.kind === "percent_of_one_time" && rule.floorMonthlyCents > 0
            ? Math.floor(monthly / rule.floorMonthlyCents) * rule.includedChangeHoursPerFloor
            : null,
        termMonths: result.termMonths,
        required: requiredAtPrice(oneTimePoint, rule.requiredFirstTermBelowCents),
        units: rule.kind === "per_unit_monthly" ? (units ?? 1) : null,
        unit: rule.kind === "per_unit_monthly" ? { ...rule.unit } : null,
      };
    });
}

/** What `isStarter` reads from a stored line. */
export function starterFactsOfRow(item: { derived?: unknown }): StarterLineFacts {
  const d = derived(item);
  return {
    stage: stageOfLine(item),
    tierKey: typeof d["tierKey"] === "string" ? (d["tierKey"] as string) : null,
    extras: d["extras"] === true,
    aboveFree: d["aboveFree"] === true,
  };
}

/**
 * What a stored estimate's wording fills its placeholders with: its OWN
 * minimum and upkeep (the first percent monthly line it keeps, the rule as it
 * was when the estimate was made) and its terms snapshot's change rate and
 * warranty.
 */
export function storedWordingValues(row: Pick<EstimateRow, "minimumCents" | "recurring">, terms: EstimateTermsSnapshot): RuleWordingValues {
  let upkeep: Extract<RecurringRule, { kind: "percent_of_one_time" }> | null = null;
  for (const entry of storedRecurringOf(row.recurring) ?? []) {
    if (entry.rule.kind === "percent_of_one_time") {
      upkeep = entry.rule;
      break;
    }
  }
  return {
    price: row.minimumCents ?? null,
    rate: terms.changeRateCents,
    upkeepFloor: upkeep?.floorMonthlyCents ?? null,
    months: upkeep?.termMonths ?? null,
    warrantyDays: terms.warrantyDays,
    requiredBelow: upkeep?.requiredFirstTermBelowCents ?? null,
    upkeepTerm: upkeep ? { termMonths: upkeep.termMonths, requiredBelowCents: upkeep.requiredFirstTermBelowCents } : null,
  };
}

/**
 * The starter's wording for a stored estimate (`which`: the public's or the
 * quote's), or null when it isn't one: made under rules with a starter, not
 * licensed on the call, every feature line on a starter tier with nothing
 * beyond it. FROM THE ESTIMATE'S OWN TERMS (`terms`, its minimum and its
 * monthly lines), never the rules as they are now. Null with no terms
 * snapshot, or when the wording can't be filled from what the estimate keeps
 * (staff took its upkeep off, say): no sentence that names a term it lacks.
 * The public wording never names the change rate: the rules refuse `{rate}`
 * in it, and a stored one that does (written around them) is null here.
 */
export function estimateStarter(
  row: Pick<EstimateRow, "modifiers" | "minimumCents" | "recurring" | "useType" | "terms">,
  items: ReadonlyArray<{ derived?: unknown; lineKind?: string | null }>,
  money: { currency: string; locale: string },
  which: "public" | "quote" = "quote",
): string | null {
  const terms = storedTermsOf(row.terms);
  const starter = terms?.starter ?? null;
  if (!terms || !starter || !isComposedEstimate(row) || licensedOnTheCall(row.useType as never)) return null;
  if (which === "public" && /\{rate\}/.test(starter.publicWording)) return null;
  const lines = items.filter((item) => lineKindOf(item) === "item").map(starterFactsOfRow);
  if (!isStarter(lines, appliedModifiersOf(row.modifiers) ?? [], starter)) return null;
  try {
    return fillRuleWording(which === "public" ? starter.publicWording : starter.quoteWording, storedWordingValues(row, terms), money);
  } catch {
    return null;
  }
}
