import { cents, wholeUnits } from "./math.js";
import type { Cents, FeatureStage, RecurringRuleWire, StarterRuleWire } from "./wire.js";

/**
 * AN ESTIMATE'S ORDER OF OPERATIONS (0.10), as one pure function. Each line
 * is already priced at its low, point and high ends; this is everything that
 * applies to the estimate as a whole, run separately at each end:
 *
 *   1. Feature labor: F = the sum of the `feature` lines.
 *   2. Modifiers, in order: m = cents(F × bp / 10000), then F += m, so a
 *      custom design and a rush compound. A modifier that adds nothing at
 *      every end is not written.
 *   3. Everything else (add-ons, the base, lines with no stage): S.
 *   4. The discount, at the point only: P = S − discount.
 *   5. The minimum: the lift is max(0, min − S) at the low and high ends and
 *      max(0, min − P) at the point. Only once something is priced: not on
 *      an estimate with no lines, or whose lines are all $0, or whose every
 *      feature is priced on the call (the call prices the whole build).
 *   6. Tax is unchanged: `calculateTotals` runs over every line.
 *   7. The monthly lines, from the one-time price before tax and BEFORE ANY
 *      STAFF DISCOUNT (S, lifted to the minimum): a percent rule is
 *      max(whole(base × yearlyBp / 10000 / 12), floor), with floor(monthly /
 *      floor) × perFloor hours included; a per-unit rule is the amount each
 *      × units. AN AMOUNT THE ENGINE WORKS OUT IS WHOLE UNITS ("$625", never
 *      "$624.60"), rounded half up and stored that way (owner default A), so
 *      the estimate, the quote and an invoice show the same figure; an
 *      amount the business set (the floor, the amount each) is used exactly
 *      as entered, never rounded. A discount lowers the one-time price,
 *      never the upkeep (owner default B), but whether the first term is
 *      required FOLLOWS THE FINAL PRICE, after the discount: on a range (no discount
 *      yet) it's "yes" when the whole range is under the amount, "no" when
 *      it's all at or above, else "if_under"; once staff set a discount,
 *      the price charged decides it (`requiredAtPrice`), as the staff detail
 *      and the quote do. With a line still priced on the call ("part") a
 *      "yes" is "if_under": the call can push the price over. With nothing
 *      priced here (every feature on the call, or every line $0) no monthly
 *      line is worked out: each is `pending`, $0 and never required, until
 *      something is priced.
 *
 * No imports but the arithmetic: it runs in a browser too.
 */

export type { FeatureStage } from "./wire.js";

export interface Ends {
  low: Cents;
  point: Cents;
  high: Cents;
}

export interface AppliedModifier {
  id: string;
  label: string;
  lowBp: number;
  pointBp: number;
  highBp: number;
  shownToCustomer: boolean;
}

export interface ComposeInput {
  /** `onCall`: a line priced on the call (quote-only, $0 until a person prices it). */
  lines: Array<Ends & { stage: FeatureStage | null; onCall?: boolean }>;
  modifiers: AppliedModifier[];
  /** Staff's discount, at the point only. */
  discount: Cents;
  minimum: { amountCents: Cents; label: string } | null;
  recurring: Array<{ rule: RecurringRuleWire; units?: number }>;
}

export interface Adjustment extends Ends {
  kind: "modifier" | "minimum";
  modifierId: string | null;
  label: string;
  shownToCustomer: boolean;
}

export interface ComposedRecurring {
  ruleId: string;
  label: string;
  /** In cents. Worked out from a percent: whole units (owner default A), 62,500, never 62,460; the business's floor or amount each: as entered. */
  monthly: Ends;
  includedChangeHours: { low: number; high: number } | null;
  termMonths: number | null;
  required: "yes" | "no" | "if_under";
  requiredBelowCents: Cents | null;
  /**
   * Nothing is priced here yet (every feature priced on the call, or every
   * line $0): no amount is worked out ($0), it's never required, and no
   * surface shows it as a price until the estimate is priced.
   */
  pending?: true;
}

/**
 * Lines priced on the call: "none"; "part" (the price covers the parts priced
 * here, and the rest is extra); "all" (every feature is priced on the call,
 * so there is no one-time price yet).
 */
export type OnCall = "none" | "part" | "all";

export interface ComposedEstimate {
  adjustments: Adjustment[];
  /** Before tax; the point is after the discount (the price charged). */
  oneTime: Ends;
  /** The same before any discount: what the monthly lines follow (step 7). */
  oneTimeBeforeDiscount: Ends;
  minimumLifted: boolean;
  onCall: OnCall;
  recurring: ComposedRecurring[];
  monthly: Ends;
  yearly: Ends;
}

const BP = 10_000;
const ENDS = ["low", "point", "high"] as const;
type End = (typeof ENDS)[number];

function endsOf(f: (end: End) => number): Ends {
  return { low: f("low"), point: f("point"), high: f("high") };
}

/** The included hours a percent rule's monthly price carries. */
function includedHours(monthly: number, rule: Extract<RecurringRuleWire, { kind: "percent_of_one_time" }>): number {
  if (rule.floorMonthlyCents <= 0) return 0;
  return Math.floor(monthly / rule.floorMonthlyCents) * rule.includedChangeHoursPerFloor;
}

/** Is the first term required, across a one-time range (no final price yet)? */
export function requiredFirstTerm(oneTime: { low: number; high: number }, below: number | null): "yes" | "no" | "if_under" {
  if (below === null) return "no";
  if (oneTime.high < below) return "yes";
  if (oneTime.low >= below) return "no";
  return "if_under";
}

/**
 * Is the first term required at a FINAL price (after any discount): "yes"
 * under the amount, else "no". The staff detail and the quote both decide it
 * here, so they never disagree (owner default B: the amount follows the price
 * before a discount, the requirement the price charged).
 */
export function requiredAtPrice(finalPrice: number, below: number | null): "yes" | "no" {
  return below !== null && finalPrice < below ? "yes" : "no";
}

/**
 * The requirement as a surface states it: at the final price when there is
 * one (`atPrice`), else across the range; and a "yes" is "if_under" while a
 * line is still priced on the call (`onCall` "part"), since the call can push
 * the price over the amount.
 */
export function requiredFor(
  below: number | null,
  price: { low: number; high: number; atPrice?: number | null },
  onCall: OnCall = "none",
): "yes" | "no" | "if_under" {
  const required = typeof price.atPrice === "number" ? requiredAtPrice(price.atPrice, below) : requiredFirstTerm(price, below);
  return required === "yes" && onCall === "part" ? "if_under" : required;
}

/**
 * One monthly line from a one-time price (step 7): `oneTime` before any
 * discount. A percent rule with `afterDiscount` follows `charged` (the price
 * after the discount) instead, when it's given. A percent share it works out
 * is whole units, rounded half up (owner default A); the floor and a per-unit
 * amount are the business's own figures, used as entered. Its `required` is
 * judged on the range of `charged` (else `oneTime`); `composeEstimate`
 * decides it for a whole estimate (the discount, a line on the call,
 * nothing priced yet).
 */
export function composeRecurring(rule: RecurringRuleWire, units: number | undefined, oneTime: Ends, charged?: Ends): ComposedRecurring {
  const judged = charged ?? oneTime;
  if (rule.kind === "percent_of_one_time") {
    const base = rule.afterDiscount === true && charged ? charged : oneTime;
    // Only the share the engine works out is rounded; the floor is the business's own figure, used as entered.
    const monthly = endsOf((end) => Math.max(wholeUnits((base[end] * rule.yearlyBp) / BP / 12), rule.floorMonthlyCents));
    return {
      ruleId: rule.id,
      label: rule.label,
      monthly,
      includedChangeHours: { low: includedHours(monthly.low, rule), high: includedHours(monthly.high, rule) },
      termMonths: rule.termMonths,
      required: requiredFirstTerm(judged, rule.requiredFirstTermBelowCents),
      requiredBelowCents: rule.requiredFirstTermBelowCents,
    };
  }
  const count = Math.max(0, Math.trunc(units ?? 1));
  // The business's own amount, times a whole count: used exactly as entered, never rounded.
  const each = rule.monthlyCentsEach * count;
  return {
    ruleId: rule.id,
    label: rule.label,
    monthly: { low: each, point: each, high: each },
    includedChangeHours: null,
    termMonths: rule.termMonths,
    required: requiredFirstTerm(judged, rule.requiredFirstTermBelowCents),
    requiredBelowCents: rule.requiredFirstTermBelowCents,
  };
}

/** A monthly line with nothing priced to follow yet: no amount, never required. */
function pendingRecurring(rule: RecurringRuleWire): ComposedRecurring {
  return {
    ruleId: rule.id,
    label: rule.label,
    monthly: { low: 0, point: 0, high: 0 },
    includedChangeHours: null,
    termMonths: rule.termMonths,
    required: "no",
    requiredBelowCents: rule.requiredFirstTermBelowCents,
    pending: true,
  };
}

/**
 * Which lines are priced on the call: "all" when there is a feature priced on
 * the call and no feature priced here (or every line is priced on the call),
 * "part" when some are, else "none".
 */
export function onCallOf(lines: ReadonlyArray<{ stage: FeatureStage | null; onCall?: boolean }>): OnCall {
  const called = lines.filter((line) => line.onCall === true);
  if (called.length === 0) return "none";
  if (called.length === lines.length) return "all";
  const featureOnCall = called.some((line) => line.stage === "feature");
  const featureHere = lines.some((line) => line.stage === "feature" && line.onCall !== true);
  return featureOnCall && !featureHere ? "all" : "part";
}

/** The estimate's adjustments, one-time price and monthly lines, from its priced lines (steps 1–7). */
export function composeEstimate(input: ComposeInput): ComposedEstimate {
  const features = input.lines.filter((line) => line.stage === "feature");
  const others = input.lines.filter((line) => line.stage !== "feature");
  const sum = (lines: readonly Ends[], end: End) => lines.reduce((total, line) => total + line[end], 0);

  // 1–2. Feature labor, then each modifier on what came before it.
  const feature = endsOf((end) => sum(features, end));
  const adjustments: Adjustment[] = [];
  for (const modifier of input.modifiers) {
    const bpOf: Record<End, number> = { low: modifier.lowBp, point: modifier.pointBp, high: modifier.highBp };
    const added = endsOf((end) => cents((feature[end] * bpOf[end]) / BP));
    for (const end of ENDS) feature[end] += added[end];
    if (added.low === 0 && added.point === 0 && added.high === 0) continue;
    adjustments.push({ ...added, kind: "modifier", modifierId: modifier.id, label: modifier.label, shownToCustomer: modifier.shownToCustomer });
  }

  // 3–5. Everything else, the discount at the point, the minimum last.
  const subtotal = endsOf((end) => feature[end] + sum(others, end));
  const charged = { ...subtotal, point: subtotal.point - input.discount };
  const beforeDiscount = { ...subtotal };
  const onCall = onCallOf(input.lines);
  let minimumLifted = false;
  // Not lifted until something is priced: no lines yet, lines all $0, or every feature priced on the call.
  const priced = input.lines.some((line) => line.low > 0 || line.point > 0 || line.high > 0);
  if (input.minimum && priced && onCall !== "all") {
    const min = input.minimum.amountCents;
    const lift = endsOf((end) => Math.max(0, min - charged[end]));
    if (lift.low > 0 || lift.point > 0 || lift.high > 0) {
      minimumLifted = true;
      adjustments.push({ ...lift, kind: "minimum", modifierId: null, label: input.minimum.label, shownToCustomer: true });
      for (const end of ENDS) charged[end] += lift[end];
    }
    for (const end of ENDS) beforeDiscount[end] = Math.max(beforeDiscount[end], min);
  }

  // 7. Monthly lines from the one-time price before tax and before the
  // discount; whether each is required follows the price charged. Nothing
  // priced here yet: each waits for a price.
  const pending = !priced || onCall === "all";
  const atPrice = input.discount > 0 ? charged.point : null;
  const recurring = input.recurring.map(({ rule, units }) => {
    if (pending) return pendingRecurring(rule);
    const line = composeRecurring(rule, units, beforeDiscount, charged);
    return { ...line, required: requiredFor(line.requiredBelowCents, { low: charged.low, high: charged.high, atPrice }, onCall) };
  });
  const monthly = endsOf((end) => recurring.reduce((total, line) => total + line.monthly[end], 0));
  return {
    adjustments,
    oneTime: charged,
    oneTimeBeforeDiscount: beforeDiscount,
    minimumLifted,
    onCall,
    recurring,
    monthly,
    yearly: endsOf((end) => monthly[end] * 12),
  };
}

// --- Hidden adjustments, on what a customer sees ---------------------------------------------

/** A line as folding sees it: an ordinary line (`item`) or an adjustment. */
export interface FoldableLine extends Ends {
  kind: "item" | "modifier" | "minimum";
  stage: FeatureStage | null;
  shownToCustomer: boolean;
}

/** `amount` split over `weights` in proportion, by largest remainder: the parts are whole and add up to it exactly. */
export function splitByLargestRemainder(amount: number, weights: readonly number[]): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const whole = Math.trunc(amount);
  if (whole < 0) return splitByLargestRemainder(-whole, weights).map((part) => -part);
  const safe = weights.map((w) => (w > 0 ? Math.trunc(w) : 0));
  const total = safe.reduce((a, b) => a + b, 0);
  if (total === 0) {
    // No weight to follow: even shares, the remainder to the first lines.
    const base = Math.floor(whole / n);
    return safe.map((_, i) => base + (i < whole - base * n ? 1 : 0));
  }
  // BigInt: an amount times a weight can pass 2^53 on a large estimate.
  const big = BigInt(whole);
  const sum = BigInt(total);
  const parts = safe.map((w) => (big * BigInt(w)) / sum);
  const order = safe
    .map((w, i) => ({ i, r: big * BigInt(w) - (parts[i] as bigint) * sum }))
    .sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  let left = whole - Number(parts.reduce((a, b) => a + b, BigInt(0)));
  for (const { i } of order) {
    if (left <= 0) break;
    parts[i] = (parts[i] as bigint) + BigInt(1);
    left -= 1;
  }
  return parts.map((p) => Number(p));
}

/**
 * The lines as a CUSTOMER sees them: each adjustment that isn't shown to the
 * customer is removed and spread over the feature lines (in proportion to
 * each one's own amount, at each end, by largest remainder), so every total
 * stays exact to the cent. With no feature line to carry it, it stays.
 */
export function foldHiddenAdjustments<T extends FoldableLine>(lines: readonly T[]): T[] {
  const featureIndexes = lines.map((line, i) => (line.kind === "item" && line.stage === "feature" ? i : -1)).filter((i) => i >= 0);
  if (featureIndexes.length === 0) return lines.map((line) => ({ ...line }));
  const out = lines.map((line) => ({ ...line }));
  const drop = new Set<number>();
  lines.forEach((line, index) => {
    if (line.kind === "item" || line.shownToCustomer) return;
    for (const end of ENDS) {
      const shares = splitByLargestRemainder(
        line[end],
        featureIndexes.map((i) => (lines[i] as T)[end]),
      );
      featureIndexes.forEach((i, k) => {
        (out[i] as T)[end] += shares[k] as number;
      });
    }
    drop.add(index);
  });
  return out.filter((_, index) => !drop.has(index));
}

// --- The starter ------------------------------------------------------------------------------------

/** What `isStarter` reads from a line (a software-feature line's derivation carries it). */
export interface StarterLineFacts {
  stage: FeatureStage | null;
  /** The tier's key; null for no tier, or "not sure". */
  tierKey: string | null;
  /** Anything beyond the tier: a yes on a yes/no count, more than one of a "per" count, a "not sure". */
  extras: boolean;
  /** An "extra" count above what's included. */
  aboveFree: boolean;
}

/**
 * Is this estimate a starter: every feature line on one of the starter's
 * tiers with nothing beyond it, no add-on counts above what's included, and
 * no modifiers unless the starter allows them. A line with no stage (another
 * recipe's) means it isn't.
 */
export function isStarter(
  lines: readonly StarterLineFacts[],
  modifiers: readonly Pick<AppliedModifier, "id">[],
  rule: Pick<StarterRuleWire, "tierKeys" | "allowsModifiers"> | null | undefined,
): boolean {
  if (!rule) return false;
  if (modifiers.length > 0 && !rule.allowsModifiers) return false;
  let features = 0;
  for (const line of lines) {
    if (line.stage === null) return false;
    if (line.stage === "feature") {
      features += 1;
      if (line.tierKey === null || !rule.tierKeys.includes(line.tierKey) || line.extras || line.aboveFree) return false;
    } else if (line.stage === "addon" && (line.extras || line.aboveFree)) {
      return false;
    }
  }
  return features > 0;
}
