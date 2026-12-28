import { z } from "zod";
import { matchKey } from "./ladder.js";
import type { FieldType } from "./types.js";

/**
 * THE BUILT-IN TRANSFORMS: the only ways a value can be rewritten. A target
 * lists the ones its fields always run; the AI may only CHOOSE one of these
 * and its parameters, and this code does the rewriting. A name that isn't
 * here is refused, however it is spelled.
 */
export const TRANSFORM_NAMES = [
  "trim",
  "collapse_whitespace",
  "parse_date",
  "parse_money",
  "flip_sign",
  "to_upper",
  "to_lower",
  "split_full_name",
  "strip_currency_symbol",
  "map_boolean",
] as const;
export type TransformName = (typeof TRANSFORM_NAMES)[number];

/** One transform with its parameters, as a target declares it or a fix chooses it. */
export interface TransformStep {
  readonly name: TransformName;
  readonly params?: Readonly<Record<string, unknown>>;
}

/** A value on its way through the checks: the raw text, or what a transform made of it. */
export type CellValue = string | number | boolean | null;

/**
 * Why a value couldn't be read, as a code a program can branch on (the
 * reason stays the words a person reads). `too_many_decimals` is the one the
 * AI seam cares about: no built-in transform rounds, so a question about it
 * could never be answered and is never sent.
 */
export type TransformFailureCode =
  | "empty"
  | "not_an_amount"
  | "too_many_decimals"
  | "too_large"
  | "not_a_number"
  | "not_a_date"
  | "not_yes_no"
  | "no_name";

export type TransformResult =
  | { readonly ok: true; readonly value: CellValue }
  | { readonly ok: false; readonly reason: string; readonly code?: TransformFailureCode };

const DATE_FORMAT = /^(?:YYYY|YY|MMMM|MMM|MM|M|DD|D|[ /.,\-])+$/;

const paramSchemas = {
  trim: z.object({}).strict(),
  collapse_whitespace: z.object({}).strict(),
  parse_date: z
    .object({ format: z.string().min(1).max(40).regex(DATE_FORMAT, "Use YYYY, YY, MM, M, MMM, MMMM, DD and D with / - . , or a space between them.") })
    .strict(),
  parse_money: z.object({ decimal: z.enum([".", ","]).optional(), parens_negative: z.boolean().optional() }).strict(),
  flip_sign: z.object({}).strict(),
  to_upper: z.object({}).strict(),
  to_lower: z.object({}).strict(),
  split_full_name: z.object({ part: z.enum(["first", "last"]) }).strict(),
  strip_currency_symbol: z.object({}).strict(),
  map_boolean: z
    .object({ true: z.array(z.string().max(40)).max(20).optional(), false: z.array(z.string().max(40)).max(20).optional() })
    .strict(),
} as const;

/** What each transform does and what it takes, in the words the AI is shown. */
export const TRANSFORM_DESCRIPTIONS: Readonly<Record<TransformName, string>> = {
  trim: "Remove spaces at the start and end. No params.",
  collapse_whitespace: "Turn runs of spaces, tabs and line breaks into one space. No params.",
  parse_date:
    'Read a date written in a given format, e.g. {"format":"MM/DD/YYYY"} or {"format":"D MMM YYYY"}. Tokens: YYYY YY MM M DD D MMM MMMM.',
  parse_money:
    'Read an amount of money into cents. {"decimal":"." or ",", "parens_negative": true or false}. Currency signs and thousands separators are dropped.',
  flip_sign: "Make a positive amount negative and a negative one positive. No params.",
  to_upper: "Upper case. No params.",
  to_lower: "Lower case. No params.",
  split_full_name: 'Take one part of a full name ("Ann Lee" or "Lee, Ann"). {"part":"first" or "last"}.',
  strip_currency_symbol: "Remove currency signs and codes ($, €, USD…). No params.",
  map_boolean: 'Read yes/no words as true/false; add your own with {"true":["ja"],"false":["nein"]}.',
};

/**
 * Which transforms can help a value of each field type that failed its check.
 * `flip_sign` is on none of these lists: changing a value's sign changes what
 * it means, so a target opts in to it by naming it in a field's or a check's
 * own `fixTransforms`.
 */
export const TRANSFORMS_FOR_TYPE: Readonly<Record<FieldType, readonly TransformName[]>> = {
  string: ["trim", "collapse_whitespace", "to_upper", "to_lower", "split_full_name"],
  number: ["trim", "collapse_whitespace", "strip_currency_symbol"],
  money: ["parse_money", "strip_currency_symbol", "trim"],
  date: ["parse_date", "trim", "collapse_whitespace"],
  boolean: ["map_boolean", "trim", "to_lower"],
  enum: ["trim", "collapse_whitespace", "to_upper", "to_lower"],
  ref: ["trim", "collapse_whitespace", "split_full_name"],
};

export function isTransformName(name: unknown): name is TransformName {
  return typeof name === "string" && (TRANSFORM_NAMES as readonly string[]).includes(name);
}

/**
 * A step from anywhere (a target, a model's answer, a request body), checked:
 * a known name and parameters that fit it. The reason is one plain sentence.
 */
export function validateTransformStep(input: unknown): { ok: true; step: TransformStep } | { ok: false; reason: string } {
  const raw = typeof input === "string" ? { name: input } : input;
  if (!raw || typeof raw !== "object") return { ok: false, reason: "A transform needs a name." };
  const { name, params } = raw as { name?: unknown; params?: unknown };
  if (!isTransformName(name)) {
    return { ok: false, reason: `"${String(name)}" isn't one of the built-in transforms (${TRANSFORM_NAMES.join(", ")}).` };
  }
  const parsed = paramSchemas[name].safeParse(params ?? {});
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return { ok: false, reason: `The settings for ${name} don't fit${first?.message ? `: ${first.message}` : "."}` };
  }
  const clean = parsed.data as Record<string, unknown>;
  return { ok: true, step: Object.keys(clean).length > 0 ? { name, params: clean } : { name } };
}

/** The English month names, lower case, January first — asked of the runtime's own calendar rather than typed out. */
const ENGLISH_MONTHS: readonly string[] = (() => {
  const format = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
  return Array.from({ length: 12 }, (_, i) => format.format(new Date(Date.UTC(2001, i, 15))).toLowerCase());
})();

/**
 * A month written as a word: its full name or any start of it at least three
 * letters long ("Sep", "Sept", "September"), any case, a trailing dot
 * allowed. Three letters already tell every month apart. Null otherwise.
 */
function monthFromWord(word: string): number | null {
  const w = word.trim().toLowerCase().replace(/\.$/, "");
  if (w.length < 3) return null;
  const at = ENGLISH_MONTHS.findIndex((name) => name.startsWith(w));
  return at === -1 ? null : at + 1;
}

/** A calendar date as "YYYY-MM-DD", or null when there's no such day (Feb 30). */
export function isoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1) return null;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > last) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Read `text` written in `format` (tokens as in parse_date). A trailing time of day is allowed and dropped. */
export function parseDateWithFormat(text: string, format: string): string | null {
  const order: ("Y" | "YY" | "M" | "MON" | "D")[] = [];
  let pattern = "";
  for (let i = 0; i < format.length; ) {
    const rest = format.slice(i);
    const token = /^(YYYY|YY|MMMM|MMM|MM|M|DD|D)/.exec(rest)?.[1];
    if (token) {
      if (token === "YYYY") (pattern += "(\\d{4})"), order.push("Y");
      else if (token === "YY") (pattern += "(\\d{2})"), order.push("YY");
      else if (token === "MMMM" || token === "MMM") (pattern += "([A-Za-z]+)\\.?"), order.push("MON");
      else if (token === "MM" || token === "M") (pattern += "(\\d{1,2})"), order.push("M");
      else (pattern += "(\\d{1,2})"), order.push("D");
      i += token.length;
      continue;
    }
    const char = format[i]!;
    pattern += char === " " ? "\\s+" : char === "," ? ",?\\s*" : `\\${char}`;
    i += 1;
  }
  const match = new RegExp(`^${pattern}(?:[ T]\\d{1,2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?(?:Z|[+-]\\d{2}:?\\d{2})?)?$`).exec(text.trim());
  if (!match) return null;
  let year: number | null = null;
  let month: number | null = null;
  let day: number | null = null;
  order.forEach((kind, index) => {
    const part = match[index + 1] ?? "";
    if (kind === "Y") year = Number(part);
    else if (kind === "YY") year = Number(part) < 70 ? 2000 + Number(part) : 1900 + Number(part);
    else if (kind === "M") month = Number(part);
    else if (kind === "MON") month = monthFromWord(part);
    else day = Number(part);
  });
  if (year === null || month === null || day === null) return null;
  return isoDate(year, month, day);
}

/** ISO codes dropped when they stand as their own word next to an amount ("12 USD", "EUR 9"). */
const ISO_CURRENCIES: ReadonlySet<string> = new Set("USD EUR GBP CAD AUD NZD JPY CHF MXN INR CNY SEK NOK DKK ZAR BRL".split(" "));

/** Text without currency signs (any Unicode currency symbol) or a free-standing ISO code, ends trimmed. */
function withoutCurrencyMarks(text: string): string {
  let out = "";
  for (const piece of text.split(/(\s+)/)) {
    const bare = piece.replace(/\p{Sc}/gu, "");
    if (!ISO_CURRENCIES.has(bare.toUpperCase())) out += bare;
  }
  return out.trim();
}

/**
 * An amount of money as integer minor units (cents, two decimals), or the
 * reason it can't be read. The house money rule: no floats past this point.
 * Digits past the second decimal are read only when every one of them is 0
 * ("30.000000" is 3000, as some stores export every price); anything else is
 * refused with `too_many_decimals`, never rounded.
 */
export function parseMoney(input: CellValue, options: { decimal?: "." | ","; parensNegative?: boolean } = {}): TransformResult {
  if (input === null || typeof input === "boolean") return { ok: false, reason: "isn't an amount", code: "not_an_amount" };
  const decimal = options.decimal ?? ".";
  const thousands = decimal === "." ? "," : ".";
  let text = typeof input === "number" ? (Number.isFinite(input) ? input.toFixed(2) : "") : input;
  if (typeof input === "number" && decimal === ",") text = text.replace(".", ",");
  text = text.trim().replace(/−/g, "-");
  let negative = false;
  if (options.parensNegative !== false && /^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  text = withoutCurrencyMarks(text).replace(/[\s  ']/g, "");
  if (text.startsWith("-")) (negative = !negative), (text = text.slice(1));
  else if (text.endsWith("-")) (negative = !negative), (text = text.slice(0, -1));
  else if (text.startsWith("+")) text = text.slice(1);
  if (text === "") return { ok: false, reason: "isn't an amount", code: "not_an_amount" };
  const t = thousands === "." ? "\\." : ",";
  const d = decimal === "." ? "\\." : ",";
  const shape = new RegExp(`^(?:\\d{1,3}(?:${t}\\d{3})+|\\d+)(?:${d}(\\d*))?$`);
  const match = shape.exec(text);
  if (!match) {
    return { ok: false, reason: "isn't an amount written with " + (decimal === "." ? "a decimal point" : "a decimal comma"), code: "not_an_amount" };
  }
  const written = match[1] ?? "";
  if (written.length > 2 && !/^0+$/.test(written.slice(2))) return { ok: false, reason: "has more than two decimal places", code: "too_many_decimals" };
  const fraction = written.slice(0, 2);
  const whole = text.slice(0, match[1] === undefined ? text.length : text.length - written.length - 1).split(thousands).join("");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0") || "0");
  if (!Number.isSafeInteger(cents)) return { ok: false, reason: "is too large", code: "too_large" };
  return { ok: true, value: negative && cents !== 0 ? -cents : cents };
}

const TRUE_WORDS = ["yes", "y", "true", "t", "1", "x", "on", "✓", "✔"];
const FALSE_WORDS = ["no", "n", "false", "f", "0", "off"];

/** Yes/no words as a boolean, or the reason they can't be read. */
export function parseBoolean(input: CellValue, extra: { true?: readonly string[]; false?: readonly string[] } = {}): TransformResult {
  if (typeof input === "boolean") return { ok: true, value: input };
  if (input === null) return { ok: false, reason: "isn't yes or no", code: "not_yes_no" };
  const raw = String(input).trim();
  const key = matchKey(raw) || raw;
  const hit = (words: readonly string[]) => words.some((w) => (matchKey(w) || w.trim()) === key);
  const yes = hit([...TRUE_WORDS, ...(extra.true ?? [])]);
  const no = hit([...FALSE_WORDS, ...(extra.false ?? [])]);
  if (yes && !no) return { ok: true, value: true };
  if (no && !yes) return { ok: true, value: false };
  return { ok: false, reason: "isn't yes or no", code: "not_yes_no" };
}

function asText(value: CellValue): string | null {
  if (value === null) return null;
  return typeof value === "string" ? value : String(value);
}

/**
 * Run one checked step on one value. Pure; never throws for bad data — a
 * value the step can't handle is `{ ok: false, reason }`.
 */
export function applyTransform(value: CellValue, step: TransformStep): TransformResult {
  const stepParams = (step.params ?? {}) as Record<string, unknown>;
  switch (step.name) {
    case "trim": {
      const text = asText(value);
      return { ok: true, value: text === null ? null : text.trim() };
    }
    case "collapse_whitespace": {
      const text = asText(value);
      return { ok: true, value: text === null ? null : text.replace(/\s+/g, " ").trim() };
    }
    case "to_upper": {
      const text = asText(value);
      return { ok: true, value: text === null ? null : text.toUpperCase() };
    }
    case "to_lower": {
      const text = asText(value);
      return { ok: true, value: text === null ? null : text.toLowerCase() };
    }
    case "strip_currency_symbol": {
      const text = asText(value);
      return { ok: true, value: text === null ? null : withoutCurrencyMarks(text) };
    }
    case "split_full_name": {
      const text = asText(value)?.replace(/\s+/g, " ").trim() ?? "";
      if (text === "") return { ok: false, reason: "has no name in it", code: "no_name" };
      let first: string;
      let last: string;
      if (text.includes(",")) {
        const [before, ...after] = text.split(",");
        last = (before ?? "").trim();
        first = after.join(",").trim();
      } else {
        const parts = text.split(" ");
        last = parts.length > 1 ? parts.pop()! : "";
        first = parts.join(" ");
      }
      const part = stepParams["part"] === "last" ? last : first;
      return part === "" ? { ok: false, reason: `has no ${stepParams["part"] === "last" ? "last" : "first"} name`, code: "no_name" } : { ok: true, value: part };
    }
    case "flip_sign": {
      if (typeof value === "number") return { ok: true, value: value === 0 ? 0 : -value };
      const text = asText(value)?.trim();
      if (!text || typeof value === "boolean") return { ok: false, reason: "isn't a number", code: "not_a_number" };
      if (/^\(.*\)$/.test(text)) return { ok: true, value: text.slice(1, -1) };
      if (text.startsWith("-") || text.startsWith("−")) return { ok: true, value: text.slice(1) };
      return { ok: true, value: `-${text.replace(/^\+/, "")}` };
    }
    case "parse_money":
      return parseMoney(value, {
        decimal: stepParams["decimal"] === "," ? "," : ".",
        parensNegative: stepParams["parens_negative"] !== false,
      });
    case "parse_date": {
      const text = asText(value);
      if (text === null) return { ok: false, reason: "isn't a date", code: "not_a_date" };
      const format = typeof stepParams["format"] === "string" ? stepParams["format"] : "YYYY-MM-DD";
      const iso = parseDateWithFormat(text, format);
      return iso ? { ok: true, value: iso } : { ok: false, reason: `isn't a date written ${format}`, code: "not_a_date" };
    }
    case "map_boolean":
      return parseBoolean(value, {
        true: Array.isArray(stepParams["true"]) ? (stepParams["true"] as string[]) : [],
        false: Array.isArray(stepParams["false"]) ? (stepParams["false"] as string[]) : [],
      });
  }
}

/** Run steps in order; the first that fails stops the run, naming itself. */
export function applyTransforms(value: CellValue, steps: readonly TransformStep[]): TransformResult {
  let current: CellValue = value;
  for (const step of steps) {
    const result = applyTransform(current, step);
    if (!result.ok) return result;
    current = result.value;
  }
  return { ok: true, value: current };
}
