import { formatMoney, formatRange } from "./format.js";
import type { CustomerCompanyBand, UseType } from "./types.js";

/**
 * The words of a multi-item estimate (0.12, estimator 0.10): the two
 * estimate-level questions a business may ask, and how a monthly line's terms
 * read. Pure, shared by the estimate tool, the quote page and the staff
 * screens, so the three say the same thing.
 *
 * Nothing here knows an hour of labor or a rate: the only hours are the
 * changes a monthly plan includes, a term the business publishes.
 */

export const USE_TYPE_QUESTION = "How will the software be used?";
export const USE_TYPE_CHOICES: ReadonlyArray<{ value: UseType; label: string }> = [
  { value: "internal", label: "Just for my own business" },
  { value: "customers_pay", label: "My customers will pay to use it" },
  { value: "source_copy", label: "I want my own copy of the code" },
  { value: "not_sure", label: "Not sure" },
];

export const COMPANY_BAND_QUESTION = "How many companies will use it?";
export const COMPANY_BAND_CHOICES: ReadonlyArray<{ value: CustomerCompanyBand; label: string }> = [
  { value: "one", label: "Just one" },
  { value: "2_10", label: "2 to 10" },
  { value: "11_25", label: "11 to 25" },
  { value: "26_100", label: "26 to 100" },
  { value: "over_100", label: "More than 100" },
  { value: "not_sure", label: "Not sure" },
];

/** "Just for my own business", for staff screens and the queue. */
export function useTypeLabel(value: UseType | null | undefined): string | null {
  return USE_TYPE_CHOICES.find((c) => c.value === value)?.label ?? null;
}
export function companyBandLabel(value: CustomerCompanyBand | null | undefined): string | null {
  return COMPANY_BAND_CHOICES.find((c) => c.value === value)?.label ?? null;
}

/** Whole money, one amount when the ends meet: "$4,000" or "$4,000 – $6,120". */
export function moneyRange(low: number, high: number, currency: string, locale: string): string {
  return low === high ? formatMoney(low, currency, locale, { whole: true }) : formatRange(low, high, currency, locale);
}

/** The same, as a screen reader should say it: "$4,000 to $6,120" (a dash is read as "minus", or not at all). */
export function moneySpoken(low: number, high: number, currency: string, locale: string): string {
  const a = formatMoney(low, currency, locale, { whole: true });
  const b = formatMoney(high, currency, locale, { whole: true });
  return a === b ? a : `${a} to ${b}`;
}

/** "1 hour of changes included a month", "1–2 hours of changes included a month"; null for none. */
export function includedChangesText(hours: { low: number; high: number } | number | null | undefined): string | null {
  if (hours === null || hours === undefined) return null;
  const low = typeof hours === "number" ? hours : hours.low;
  const high = typeof hours === "number" ? hours : hours.high;
  if (!(high > 0)) return null;
  const span = low === high ? `${high}` : `${low}–${high}`;
  return `${span} hour${high === 1 && low === high ? "" : "s"} of changes included a month`;
}

/**
 * "the first year", "the first 2 years", "the first 18 months", or "the
 * first term" when the business set no length: the server's
 * `firstTermWords`, so the card, the quote, the emails and a starter's
 * `{upkeepTerm}` say it the same way.
 */
export function firstTerm(termMonths: number | null): string {
  if (termMonths === null || !(termMonths > 0)) return "the first term";
  if (termMonths % 12 === 0) return termMonths === 12 ? "the first year" : `the first ${termMonths / 12} years`;
  return `the first ${termMonths} month${termMonths === 1 ? "" : "s"}`;
}

/**
 * Whether the customer must keep a monthly line, in words:
 *   yes       "Required for the first year, then month to month"
 *   if_under  "Required for the first year if the final price is under $8,000"
 *   no        "Optional"
 * The if_under words are the ones a starter's `{upkeepTerm}` fills, so a
 * starter that reaches the amount never says anything else.
 */
export function recurringTermText(
  line: { required: "yes" | "no" | "if_under"; termMonths: number | null; requiredBelowCents?: number | null },
  money: { currency: string; locale: string },
): string {
  if (line.required === "yes") return `Required for ${firstTerm(line.termMonths)}, then month to month`;
  if (line.required === "if_under" && typeof line.requiredBelowCents === "number") {
    return `Required for ${firstTerm(line.termMonths)} if the final price is under ${formatMoney(line.requiredBelowCents, money.currency, money.locale, { whole: true })}`;
  }
  return "Optional";
}

/** A per-unit line's count: "3 companies"; null for any other line. */
export function unitsText(units: number | null | undefined, unit: { one: string; many: string } | null | undefined): string | null {
  if (typeof units !== "number" || !unit) return null;
  return `${units} ${units === 1 ? unit.one : unit.many}`;
}
