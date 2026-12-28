import type { ResolutionMethod } from "./types.js";

/**
 * THE DETERMINISTIC LADDER: how a column heading becomes a field, and a raw
 * value becomes a choice, with no AI. Pure — no I/O — and exported, so a
 * screen can preview the same answer the server will give.
 *
 *   normalize → exact → alias → learned rule → fuzzy → unresolved
 *
 * Each rung only runs when the one above found nothing, and every answer says
 * which rung found it and how sure it is. Only what falls through every rung
 * is a candidate for the AI.
 */

/**
 * Case, whitespace, punctuation and accents folded away: "  Café-Name (2)" is
 * "cafe name 2". Letters and digits of any script survive.
 */
export function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** `normalize` with the spaces taken out too, so "E-mail", "e mail" and "email" are one key. */
export function matchKey(value: string): string {
  return normalize(value).replace(/ /g, "");
}

/**
 * Jaro-Winkler similarity, 0 (nothing alike) to 1 (the same). Favors strings
 * that share a beginning, which is how headings and names usually differ
 * ("Amount" / "Amount due", "Acme Corp" / "Acme Corporation").
 */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length === 0 || b.length === 0) return 0;
  const window = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aMatched = new Array<boolean>(a.length).fill(false);
  const bMatched = new Array<boolean>(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i += 1) {
    const from = Math.max(0, i - window);
    const to = Math.min(b.length - 1, i + window);
    for (let j = from; j <= to; j += 1) {
      if (bMatched[j] || a[i] !== b[j]) continue;
      aMatched[i] = true;
      bMatched[j] = true;
      matches += 1;
      break;
    }
  }
  if (matches === 0) return 0;
  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (!aMatched[i]) continue;
    while (!bMatched[k]) k += 1;
    if (a[i] !== b[k]) transpositions += 1;
    k += 1;
  }
  const m = matches;
  const jaro = (m / a.length + m / b.length + (m - transpositions / 2) / m) / 3;
  let prefix = 0;
  while (prefix < 4 && prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
  return jaro + prefix * 0.1 * (1 - jaro);
}

/** Similarity of two strings after `matchKey`: what the fuzzy rung compares. */
export function similarity(a: string, b: string): number {
  return jaroWinkler(matchKey(a), matchKey(b));
}

/**
 * Edits between two strings: a letter added, dropped or changed, or two
 * neighbours swapped ("Recieved"), each counts one (optimal string
 * alignment). Once the answer is surely past `max` it stops and returns
 * `max + 1`, so a long cell against a short choice costs next to nothing.
 */
export function editDistance(a: string, b: string, max = Number.POSITIVE_INFINITY): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  if (a.length === 0 || b.length === 0) return Math.max(a.length, b.length);
  let before = new Array<number>(b.length + 1).fill(0);
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  let current = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i += 1) {
    current[0] = i;
    let least = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) value = Math.min(value, before[j - 2]! + 1);
      current[j] = value;
      if (value < least) least = value;
    }
    // A row's smallest value never goes down again: past `max` now is past it at the end.
    if (least > max) return max + 1;
    [before, previous, current] = [previous, current, before];
  }
  return previous[b.length]!;
}

/**
 * How many edits a near spelling of a name may have, by the name's length:
 * 1 under 8 letters, 2 from 8 ("Instald" for Installed). "Archived" is 2
 * edits from "Arrived" (7 letters), so it is no near spelling of it.
 */
export function nearSpellingEdits(name: string): number {
  return matchKey(name).length >= 8 ? 2 : 1;
}

function holdsWords(normalizedText: string, normalizedWords: string): boolean {
  return normalizedWords !== "" && ` ${normalizedText} `.includes(` ${normalizedWords} `);
}

/**
 * A NEAR SPELLING of a name: within `nearSpellingEdits(name)` edits of it
 * ("Mesured" for Measured, "Recieved" for Received), or holding it as whole
 * words ("Measured - waiting on quote" holds Measured). "Archived" is no near
 * spelling of "Arrived" (a Received alias), however alike Jaro-Winkler finds
 * them (0.895).
 */
export function isNearSpelling(raw: string, name: string): boolean {
  const a = matchKey(raw);
  const b = matchKey(name);
  if (a === "" || b === "") return false;
  const edits = nearSpellingEdits(name);
  return editDistance(a, b, edits) <= edits || holdsWords(normalize(raw), normalize(name));
}

/**
 * The near-spelling test the fuzzy rung puts a candidate to (`near: true`):
 * one of its names within a few edits of the text, or one of its names held
 * in the text as whole words while no OTHER candidate's name is ("Measured,
 * not quoted yet" names two choices, so it is neither).
 */
function nearCandidate(raw: string, candidate: LadderCandidate, all: readonly LadderCandidate[]): boolean {
  const names = (c: LadderCandidate) => [...c.names, ...(c.aliases ?? [])];
  const key = matchKey(raw);
  const withinEdits = (n: string) => {
    const name = matchKey(n);
    const edits = nearSpellingEdits(n);
    return name !== "" && editDistance(key, name, edits) <= edits;
  };
  if (names(candidate).some(withinEdits)) return true;
  const text = normalize(raw);
  const held = (c: LadderCandidate) => names(c).some((n) => holdsWords(text, normalize(n)));
  return held(candidate) && !all.some((c) => c.id !== candidate.id && held(c));
}

/** The fuzzy rung's bar: at least this similar… */
export const FUZZY_THRESHOLD = 0.85;
/** …and at least this much clearer than the runner-up, or it is a guess, not a match. */
export const FUZZY_MARGIN = 0.05;

/** One thing a value could resolve to: its id, the names it answers to exactly, and its aliases. */
export interface LadderCandidate {
  readonly id: string;
  /** Exact names (a field's key and label; a choice's value and label; a record's id and label). */
  readonly names: readonly string[];
  readonly aliases?: readonly string[];
}

export interface LadderOptions {
  readonly candidates: readonly LadderCandidate[];
  /**
   * Learned answers, by `matchKey` of the raw value → candidate id: the
   * tenant's remembered rules and this upload's accepted fixes. A learned id
   * that is not a candidate is ignored unless `trustLearned` (a ref's
   * candidates are a search result, not the whole list).
   */
  readonly learned?: ReadonlyMap<string, { readonly id: string; readonly method?: ResolutionMethod }>;
  readonly trustLearned?: boolean;
  readonly threshold?: number;
  readonly margin?: number;
  /**
   * True: a fuzzy match must ALSO be a near spelling of the candidate (see
   * `isNearSpelling`): similar enough is not enough on a short closed list,
   * where "Archived" scores 0.895 against "Arrived" (an alias of Received).
   * What an enum field does by default (its `fuzzyRule: "near"`). Default
   * false.
   */
  readonly near?: boolean;
}

export interface LadderResult {
  /** The candidate id, or null when nothing on the ladder was sure enough. */
  readonly id: string | null;
  readonly method: ResolutionMethod;
  /** 1 for exact, alias and learned; the similarity for fuzzy; the best similarity seen when unresolved. */
  readonly confidence: number;
  /** The closest candidate that wasn't taken (fuzzy, unresolved), for a screen or a prompt. */
  readonly runnerUp?: { readonly id: string; readonly score: number };
  /** True when two different candidates matched exactly (or alias) and the ladder refused to pick. */
  readonly ambiguous?: boolean;
}

function uniqueIds(hits: readonly string[]): string[] {
  return [...new Set(hits)];
}

/**
 * Resolve one raw string against the candidates, top rung first.
 *
 * Exact and alias compare `matchKey`s. Two different candidates hit on the
 * same rung is ambiguous: the rung is skipped rather than guessed, and a later
 * rung (a learned rule) may still decide. Fuzzy takes the best Jaro-Winkler
 * score per candidate and accepts it only at `threshold` or above AND
 * `margin` clear of the next candidate (and, with `near`, only when it is a
 * near spelling of that candidate too).
 */
export function resolveLadder(raw: string, options: LadderOptions): LadderResult {
  const key = matchKey(raw);
  if (key === "") return { id: null, method: "unresolved", confidence: 0 };
  const ids = new Set(options.candidates.map((c) => c.id));
  let ambiguous = false;

  const exact = uniqueIds(options.candidates.filter((c) => c.names.some((n) => matchKey(n) === key)).map((c) => c.id));
  if (exact.length === 1) return { id: exact[0]!, method: "exact", confidence: 1 };
  if (exact.length > 1) ambiguous = true;

  const alias = uniqueIds(options.candidates.filter((c) => (c.aliases ?? []).some((n) => matchKey(n) === key)).map((c) => c.id));
  if (!ambiguous && alias.length === 1) return { id: alias[0]!, method: "alias", confidence: 1 };
  if (alias.length > 1) ambiguous = true;

  const learned = options.learned?.get(key);
  if (learned && (options.trustLearned || ids.has(learned.id))) {
    return { id: learned.id, method: learned.method ?? "learned", confidence: 1 };
  }

  const threshold = options.threshold ?? FUZZY_THRESHOLD;
  const margin = options.margin ?? FUZZY_MARGIN;
  const scored = options.candidates
    .map((c) => ({
      id: c.id,
      score: Math.max(0, ...[...c.names, ...(c.aliases ?? [])].map((n) => jaroWinkler(key, matchKey(n)))),
    }))
    .sort((x, y) => y.score - x.score);
  // The runner-up is the best DIFFERENT candidate: two names of one field don't compete.
  const merged: { id: string; score: number }[] = [];
  for (const s of scored) if (!merged.some((m) => m.id === s.id)) merged.push(s);
  const best = merged[0];
  const second = merged[1];
  if (!best) return { id: null, method: "unresolved", confidence: 0, ...(ambiguous ? { ambiguous } : {}) };
  const clear = best.score - (second?.score ?? 0) >= margin;
  const near = () => {
    const candidate = options.candidates.find((c) => c.id === best.id);
    return candidate !== undefined && nearCandidate(raw, candidate, options.candidates);
  };
  if (!ambiguous && best.score >= threshold && clear && (!options.near || near())) {
    return { id: best.id, method: "fuzzy", confidence: round(best.score), ...(second ? { runnerUp: { id: second.id, score: round(second.score) } } : {}) };
  }
  return {
    id: null,
    method: "unresolved",
    confidence: round(best.score),
    runnerUp: { id: best.id, score: round(best.score) },
    ...(ambiguous ? { ambiguous } : {}),
  };
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * The SHAPE of a value: digits become 9, letters a, runs collapse, the rest
 * stays. "12/31/2024" and "1/5/2024" are both "9/9/9", so every date written
 * one way is one problem — and one AI call — however many rows have it.
 */
export function valueShape(raw: string): string {
  return raw
    .trim()
    .replace(/\p{N}+/gu, "9")
    .replace(/\p{L}+/gu, "a")
    .replace(/\s+/g, " ");
}
