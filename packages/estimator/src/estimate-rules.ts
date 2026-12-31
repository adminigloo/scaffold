import { z } from "zod";
import { CONTROL_CHARS } from "./text.js";
import { EstimatorInputError } from "./types.js";
import type {
  CustomerCompanyBand,
  EstimateRulesWire,
  ModifierRuleWire,
  PublicEstimateQuestions,
  RecurringRuleWire,
  StarterRuleWire,
  UseType,
} from "./wire.js";

/**
 * ESTIMATE RULES (0.10): what applies to a whole estimate rather than to one
 * line, kept per business in `estimator_settings.estimate_rules`:
 *
 *   - modifiers: a percentage of the feature work, asked once ("Brand
 *     styling" 10–30%, "Fast track" 40%), applied in order so they compound;
 *   - the base product, added to every estimate with a feature line unless a
 *     feature replaces it;
 *   - the estimate minimum, and what a "starter" at that minimum is;
 *   - the monthly lines: a percent of the one-time price with a floor (on
 *     every estimate), or per unit (staff add it);
 *   - the change rate and warranty days the starter's wording names;
 *   - whether the public is asked how the software will be used and by how
 *     many companies.
 *
 * A business with no rules (`estimate_rules` null) reads
 * `EMPTY_ESTIMATE_RULES`, and every estimate prices exactly as it did in 0.9.
 */

export type ModifierRule = ModifierRuleWire;
export type RecurringRule = RecurringRuleWire;
export type StarterRule = StarterRuleWire;
export type EstimateRules = EstimateRulesWire;

export const USE_TYPES: readonly UseType[] = Object.freeze(["internal", "customers_pay", "source_copy", "not_sure"]);
export const CUSTOMER_COMPANY_BANDS: readonly CustomerCompanyBand[] = Object.freeze(["one", "2_10", "11_25", "26_100", "over_100", "not_sure"]);

export const EMPTY_ESTIMATE_RULES: Readonly<EstimateRules> = Object.freeze({
  modifiers: Object.freeze([]) as unknown as ModifierRule[],
  baseProductId: null,
  minimum: null,
  recurring: Object.freeze([]) as unknown as RecurringRule[],
  changeRateCents: null,
  warrantyDays: null,
  askUseType: false,
  askCompanyBand: false,
}) as EstimateRules;

/** A rule's or a tier's key: a letter, then letters, digits or underscores (it goes in a customer's inputs). */
export const RULE_KEY = /^[a-z][a-z0-9_]{0,39}$/;

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1, "Fill this in.")
    .max(max, `Keep it to ${max} characters.`)
    .refine((value) => !CONTROL_CHARS.test(value), "Keep this on one line.");
const key = z.string().regex(RULE_KEY, "Use a short key: lowercase letters, digits and underscores, starting with a letter.");
const bp = z.number().int("Use a whole number of basis points.").min(0).max(100_000);
const centsField = z.number().int("Use whole cents.").min(0).max(100_000_000_00);
const noun = z.object({ one: text(40), many: text(40) });

export const modifierRuleSchema = z
  .object({
    id: key,
    label: text(80),
    question: text(200),
    lowBp: bp,
    pointBp: bp,
    highBp: bp,
    shownToCustomer: z.boolean().default(true),
    public: z.boolean().default(true),
  })
  .refine((m) => m.lowBp <= m.pointBp && m.pointBp <= m.highBp, { message: "Keep low ≤ point ≤ high.", path: ["pointBp"] });

const recurringBase = {
  id: key,
  label: text(80),
  termMonths: z.number().int().min(1).max(120).nullable().default(null),
  requiredFirstTermBelowCents: centsField.nullable().default(null),
};

export const recurringRuleSchema = z.discriminatedUnion("kind", [
  z.object({
    ...recurringBase,
    kind: z.literal("percent_of_one_time"),
    yearlyBp: bp,
    floorMonthlyCents: centsField,
    includedChangeHoursPerFloor: z.number().min(0).max(100),
    /** true: follows the price after a staff discount; absent: before it (owner default B). */
    afterDiscount: z.boolean().optional(),
    auto: z.literal(true).default(true),
  }),
  z.object({
    ...recurringBase,
    kind: z.literal("per_unit_monthly"),
    monthlyCentsEach: centsField,
    unit: noun,
    auto: z.literal(false).default(false),
  }),
]);

export const starterRuleSchema = z.object({
  tierKeys: z.array(key).max(20),
  allowsModifiers: z.boolean().default(false),
  publicWording: text(600),
  quoteWording: text(600),
});

/**
 * The rules as staff save them (`POST {base}/v1/admin/estimate-rules`).
 * Every key has a default, so `{}` is "no rules". Ids are unique; wording
 * placeholders are checked by `estimateRulesProblem`.
 */
export const estimateRulesSchema = z
  .object({
    modifiers: z.array(modifierRuleSchema).max(20, "Up to 20 modifiers.").default([]),
    baseProductId: z.string().trim().min(1).max(200).nullable().default(null),
    minimum: z
      .object({ amountCents: centsField, label: text(80), starter: starterRuleSchema.nullable().default(null) })
      .nullable()
      .default(null),
    recurring: z.array(recurringRuleSchema).max(20, "Up to 20 monthly lines.").default([]),
    changeRateCents: centsField.nullable().default(null),
    warrantyDays: z.number().int().min(0).max(3650).nullable().default(null),
    askUseType: z.boolean().default(false),
    askCompanyBand: z.boolean().default(false),
  })
  .superRefine((rules, ctx) => {
    const seen = new Set<string>();
    rules.modifiers.forEach((m, index) => {
      if (seen.has(m.id)) ctx.addIssue({ code: "custom", path: ["modifiers", index, "id"], message: "Two modifiers share this key." });
      seen.add(m.id);
    });
    const recurring = new Set<string>();
    rules.recurring.forEach((r, index) => {
      if (recurring.has(r.id)) ctx.addIssue({ code: "custom", path: ["recurring", index, "id"], message: "Two monthly lines share this key." });
      recurring.add(r.id);
    });
  });

// --- Wording -------------------------------------------------------------------------------

export const RULE_PLACEHOLDERS = ["price", "rate", "upkeepFloor", "months", "warrantyDays", "requiredBelow", "upkeepTerm"] as const;
export type RulePlaceholder = (typeof RULE_PLACEHOLDERS)[number];

/** What `{upkeepTerm}` is worded from: the upkeep's first term and the price below which it is required. */
export interface UpkeepTermFacts {
  termMonths: number | null;
  requiredBelowCents: number | null;
}

/**
 * The values a rule's wording may name. `price`, `rate`, `upkeepFloor` and
 * `requiredBelow` are cents; `upkeepTerm` is worded by `upkeepTermWords`.
 */
export interface RuleWordingValues {
  price?: number | null;
  rate?: number | null;
  upkeepFloor?: number | null;
  months?: number | null;
  warrantyDays?: number | null;
  requiredBelow?: number | null;
  upkeepTerm?: UpkeepTermFacts | null;
}

/**
 * "the first year", "the first 2 years", "the first 18 months", or "the
 * first term" when the business set no length. Every customer surface words a
 * monthly line's first term this way (the price card, the emails, the quote,
 * `{upkeepTerm}`), so they never disagree.
 */
export function firstTermWords(termMonths: number | null | undefined): string {
  if (typeof termMonths !== "number" || termMonths <= 0) return "the first term";
  if (termMonths % 12 === 0) return termMonths === 12 ? "the first year" : `the first ${termMonths / 12} years`;
  return `the first ${termMonths} month${termMonths === 1 ? "" : "s"}`;
}

/**
 * Whether the upkeep must be kept, as every customer surface words it:
 * "required for the first year if the final price is under $8,000", or
 * "optional" when the rule is never required. The final price is the price
 * agreed, after any discount. A starter's wording names it as `{upkeepTerm}`,
 * so the starter and the monthly line say the same thing.
 */
export function upkeepTermWords(facts: UpkeepTermFacts, money?: { currency: string; locale: string }): string {
  if (facts.requiredBelowCents === null) return "optional";
  return `required for ${firstTermWords(facts.termMonths)} if the final price is under ${ruleMoney(facts.requiredBelowCents, money)}`;
}

/** Money as a starter's words write it: "$4,000", "$120", "$12.50" (whole amounts drop ".00"). */
export function ruleMoney(amount: number, money: { currency: string; locale: string } = { currency: "USD", locale: "en-US" }): string {
  const whole = amount % 100 === 0;
  const options: Intl.NumberFormatOptions = { style: "currency", currency: money.currency };
  if (whole) {
    options.minimumFractionDigits = 0;
    options.maximumFractionDigits = 0;
  }
  try {
    return new Intl.NumberFormat(money.locale, options).format(amount / 100);
  } catch {
    return new Intl.NumberFormat("en-US", { ...options, currency: "USD" }).format(amount / 100);
  }
}

function invalidRules(message: string): EstimatorInputError {
  return new EstimatorInputError("invalid_estimate_rules", message);
}

/**
 * Fill `{price}`, `{rate}`, `{upkeepFloor}`, `{months}`, `{warrantyDays}`,
 * `{requiredBelow}` and `{upkeepTerm}` in a rule's wording, so no number is
 * typed twice. Money drops ".00" when whole. An unknown placeholder, or one
 * with no value, is refused (`invalid_estimate_rules`).
 */
export function fillRuleWording(text: string, values: RuleWordingValues, money?: { currency: string; locale: string }): string {
  return text.replace(/\{(\w+)\}/g, (_match, name: string) => {
    if (!(RULE_PLACEHOLDERS as readonly string[]).includes(name)) throw invalidRules(`"{${name}}" isn't something the wording can name.`);
    const value = values[name as RulePlaceholder];
    if (value === null || value === undefined) throw invalidRules(`"{${name}}" has nothing to fill it: set it in the estimate rules first.`);
    if (name === "upkeepTerm") return upkeepTermWords(value as UpkeepTermFacts, money);
    if (name === "price" || name === "rate" || name === "upkeepFloor" || name === "requiredBelow") return ruleMoney(value as number, money);
    return String(value);
  });
}

/** The first monthly line on every estimate that is a percent of the price: the upkeep the wording names. */
export function upkeepRuleOf(rules: Pick<EstimateRules, "recurring">): Extract<RecurringRule, { kind: "percent_of_one_time" }> | null {
  for (const rule of rules.recurring) if (rule.kind === "percent_of_one_time") return rule;
  return null;
}

/** What the rules' wording fills its placeholders with. */
export function ruleWordingValues(rules: EstimateRules): RuleWordingValues {
  const upkeep = upkeepRuleOf(rules);
  return {
    price: rules.minimum?.amountCents ?? null,
    rate: rules.changeRateCents,
    upkeepFloor: upkeep?.floorMonthlyCents ?? null,
    months: upkeep?.termMonths ?? null,
    warrantyDays: rules.warrantyDays,
    requiredBelow: upkeep?.requiredFirstTermBelowCents ?? null,
    upkeepTerm: upkeep ? { termMonths: upkeep.termMonths, requiredBelowCents: upkeep.requiredFirstTermBelowCents } : null,
  };
}

/**
 * A plain sentence when saved rules don't hold together, else null: an
 * unknown placeholder or one with no value, `{rate}` in the PUBLIC wording
 * (the change rate is for the quote, decision 6), or a starter with no tiers.
 */
export function estimateRulesProblem(rules: EstimateRules): string | null {
  const starter = rules.minimum?.starter ?? null;
  if (!starter) return null;
  if (starter.tierKeys.length === 0) return "Name at least one tier a starter is made of.";
  if (/\{rate\}/.test(starter.publicWording)) return "The public wording can't name {rate}: the change rate is for the quote.";
  const values = ruleWordingValues(rules);
  for (const wording of [starter.publicWording, starter.quoteWording]) {
    try {
      fillRuleWording(wording, values);
    } catch (error) {
      if (error instanceof EstimatorInputError) return error.message;
      throw error;
    }
  }
  return null;
}

/**
 * Parse rules as staff send them: a ZodError for a field out of its limits,
 * `invalid_estimate_rules` for wording that can't be filled.
 */
export function parseEstimateRules(input: unknown): EstimateRules {
  const parsed = estimateRulesSchema.parse(input ?? {}) as EstimateRules;
  const problem = estimateRulesProblem(parsed);
  if (problem) throw invalidRules(problem);
  return parsed;
}

/**
 * The rules a stored value holds. NEVER THROWS: null, or anything that isn't
 * an object, is `EMPTY_ESTIMATE_RULES`; a hand-edited row keeps every part
 * that still parses (each modifier and monthly line on its own) and drops the
 * rest. A starter whose wording no longer fills is dropped, not the minimum.
 */
export function resolveEstimateRules(stored: unknown): EstimateRules {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return EMPTY_ESTIMATE_RULES;
  const whole = estimateRulesSchema.safeParse(stored);
  let rules: EstimateRules;
  if (whole.success) {
    rules = whole.data as EstimateRules;
  } else {
    const source = stored as Record<string, unknown>;
    const list = <T>(value: unknown, schema: z.ZodType<T>): T[] => {
      if (!Array.isArray(value)) return [];
      const out: T[] = [];
      const ids = new Set<string>();
      for (const entry of value) {
        const one = schema.safeParse(entry);
        if (!one.success) continue;
        const id = (one.data as { id: string }).id;
        if (ids.has(id)) continue;
        ids.add(id);
        out.push(one.data);
      }
      return out;
    };
    const field = <T>(value: unknown, schema: z.ZodType<T>, fallback: T): T => {
      const one = schema.safeParse(value);
      return one.success ? one.data : fallback;
    };
    rules = {
      modifiers: list(source["modifiers"], modifierRuleSchema) as ModifierRule[],
      baseProductId: field(source["baseProductId"], z.string().trim().min(1).max(200).nullable(), null),
      minimum: field(
        source["minimum"],
        z.object({ amountCents: centsField, label: text(80), starter: starterRuleSchema.nullable().default(null) }).nullable(),
        null,
      ) as EstimateRules["minimum"],
      recurring: list(source["recurring"], recurringRuleSchema as unknown as z.ZodType<RecurringRule>),
      changeRateCents: field(source["changeRateCents"], centsField.nullable(), null),
      warrantyDays: field(source["warrantyDays"], z.number().int().min(0).max(3650).nullable(), null),
      askUseType: field(source["askUseType"], z.boolean(), false),
      askCompanyBand: field(source["askCompanyBand"], z.boolean(), false),
    };
  }
  if (rules.minimum?.starter && estimateRulesProblem(rules) !== null) {
    rules = { ...rules, minimum: { ...rules.minimum, starter: null } };
  }
  return rules;
}

/** Do these rules change anything about an estimate? False for `EMPTY_ESTIMATE_RULES`. */
export function estimateRulesActive(rules: EstimateRules | null | undefined): boolean {
  if (!rules) return false;
  return (
    rules.modifiers.length > 0 ||
    rules.baseProductId !== null ||
    rules.minimum !== null ||
    rules.recurring.length > 0 ||
    rules.askUseType ||
    rules.askCompanyBand
  );
}

/**
 * What the public tool asks at the estimate level, or null for a business
 * without rules. Present (its lists maybe empty) whenever the rules change an
 * estimate: it tells the widget to price every estimate as a whole
 * (`calculate-estimate`), so the page shows what the submit saves.
 */
export function publicEstimateQuestions(rules: EstimateRules | null | undefined): PublicEstimateQuestions | null {
  if (!rules || !estimateRulesActive(rules)) return null;
  const modifiers = rules.modifiers.filter((m) => m.public).map((m) => ({ id: m.id, label: m.label, question: m.question }));
  return { modifiers, askUseType: rules.askUseType, askCompanyBand: rules.askCompanyBand };
}

/** Anything but internal use is licensed on the call (the labor shown is unchanged). */
export function licensedOnTheCall(useType: UseType | null | undefined): boolean {
  return useType !== null && useType !== undefined && useType !== "internal";
}
