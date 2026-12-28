/**
 * No-network helpers a project's own vitest suite calls, never a script run
 * for its own sake: everything here reads strings you already have (a
 * rendered footer, a JSON-LD node, a Next metadata export) and returns a
 * structured verdict. No `fetch`, no browser, no Playwright — the kind of
 * check `google-setup.test.ts` ran by hand, generalized so a second project
 * doesn't rewrite it.
 *
 * Two checks live here:
 *
 *   - `checkNapConsistency`: one name, address and phone, everywhere a
 *     search engine compares them (the footer, structured data, the privacy
 *     and contact pages…). Modeled on the test that caught this for the
 *     reference site ("one name and address, everywhere a search engine
 *     compares them").
 *   - `titleFits` / `descriptionFits` / `metadataFits`: whether a Next
 *     metadata export's title and description fit a search result — the
 *     brand included in the title, under the character limits a result
 *     actually cuts at.
 *
 *   - `expectTitlesFit`: a whole site's (or a whole content type's) titles,
 *     at once — within budget AND unique — generalized from a hiking site's
 *     `page-titles.test.ts` (one `it.each` for the length and brand, a
 *     second for uniqueness) and a puzzle site's `seed-posts.test.ts`.
 *   - `expectNoBannedClaims`: a rendered page or an `llmsTxt`/`llmsFullTxt`
 *     file never states a claim the project keeps its own list of (gpx
 *     files, a material, a place it does not operate in), generalized from
 *     the hiking site's `llms-claims.test.ts`.
 *
 * Each returns a plain object (`ok`, and why not); `assertNapConsistent`,
 * `assertMetadataFits`, `assertTitlesFit` and `assertNoBannedClaims` throw a
 * readable message for a test that just wants to fail with the detail
 * already in the error.
 */

// ---------------------------------------------------------------------------
// NAP consistency: one Name, Address and Phone, everywhere.
// ---------------------------------------------------------------------------

/** The business's identity, written exactly as it should appear everywhere. */
export interface NapCanonical {
  name: string;
  address: string;
  /** Omit when the business publishes no phone number. */
  phone?: string;
}

export type NapField = "name" | "address" | "phone";

/**
 * One place a search engine reads the business's identity from: the footer's
 * rendered text, a JSON-LD node serialized to a string, a legal page's
 * markup, the contact page… This package never renders or fetches it —
 * your test does, and hands the resulting string here.
 */
export interface NapSurface {
  /** What this is, for the report ("footer", "Organization JSON-LD", "/privacy"). */
  name: string;
  /** The rendered text (or a `JSON.stringify`d node) to search in. */
  content: string;
  /** Which fields this surface is expected to carry. Default: every field `canonical` sets (a surface that never shows a phone passes `fields: ["name", "address"]`). */
  fields?: readonly NapField[];
}

export interface NapMismatch {
  surface: string;
  field: NapField;
  /** The canonical value this surface should have carried, verbatim. */
  expected: string;
}

export interface NapCheckResult {
  ok: boolean;
  checkedSurfaces: number;
  /** Empty when every surface carries every field it was checked for. */
  mismatches: readonly NapMismatch[];
}

const NAP_FIELDS: readonly NapField[] = ["name", "address", "phone"];

/**
 * For each surface, for each field it is expected to carry, checks that the
 * canonical value appears in the surface's content as an exact substring.
 *
 * This only tells an exact match from everything else — a typo'd address and
 * a missing one both come back as one mismatch. Surfaces are plain rendered
 * text, so there is no reliable way to tell "this surface shows a different
 * address" from "this surface shows no address at all" without parsing it,
 * which is the caller's job, not this one's: pass the already-extracted
 * value (a JSON-LD node's `address` field, not the whole page) when you want
 * a tighter check than "contains the string somewhere".
 */
export function checkNapConsistency(canonical: NapCanonical, surfaces: readonly NapSurface[]): NapCheckResult {
  const setFields = NAP_FIELDS.filter((field) => typeof canonical[field] === "string" && canonical[field]!.trim() !== "");
  const mismatches: NapMismatch[] = [];
  for (const surface of surfaces) {
    const fields = surface.fields ?? setFields;
    for (const field of fields) {
      const expected = canonical[field];
      if (!expected) continue; // nothing to check: the canonical value itself was never set
      if (!surface.content.includes(expected)) mismatches.push({ surface: surface.name, field, expected });
    }
  }
  return { ok: mismatches.length === 0, checkedSurfaces: surfaces.length, mismatches };
}

/** Throws a readable message listing every mismatch, or does nothing when `result.ok`. */
export function assertNapConsistent(result: NapCheckResult, label = "NAP consistency"): void {
  if (result.ok) return;
  const lines = result.mismatches.map((mismatch) => `  - ${mismatch.surface}: "${mismatch.field}" is missing or doesn't match exactly (expected "${mismatch.expected}")`);
  const noun = result.mismatches.length === 1 ? "surface" : "surfaces";
  throw new Error(`${label}: ${result.mismatches.length} ${noun} don't carry the canonical name, address or phone exactly:\n${lines.join("\n")}`);
}

// ---------------------------------------------------------------------------
// titleFits / descriptionFits / metadataFits: Next metadata vs. a search result.
// ---------------------------------------------------------------------------

/** A Next.js `Metadata["title"]`: a plain string, or the resolved `{ absolute, default, template }` shape. */
export type NextTitleLike = string | { absolute?: string | null; default?: string | null; template?: string | null } | null | undefined;

export interface TitleFitsOptions {
  /** Default 60: about where a search result cuts a title off. */
  max?: number;
  /** A required substring — the brand suffix `pageMetadata` adds, e.g. `"| Acme Glass"`. Omit to skip this check. */
  brand?: string;
}

export interface TitleFitsResult {
  ok: boolean;
  /** The resolved title text actually checked. */
  title: string;
  length: number;
  max: number;
  /** null when `options.brand` was not given (the check was skipped). */
  hasBrand: boolean | null;
  issues: readonly string[];
}

function resolveTitle(title: NextTitleLike): string {
  if (title === null || title === undefined) return "";
  if (typeof title === "string") return title;
  return title.absolute ?? title.default ?? "";
}

/** Whether a page's title fits a search result: present, under the limit, with the brand if asked for. */
export function titleFits(title: NextTitleLike, options: TitleFitsOptions = {}): TitleFitsResult {
  const max = options.max ?? 60;
  const text = resolveTitle(title);
  const issues: string[] = [];
  if (text.trim() === "") issues.push("the title is empty");
  if (text.length > max) issues.push(`the title is ${text.length} characters, over the ${max}-character limit a search result cuts at`);
  let hasBrand: boolean | null = null;
  if (options.brand !== undefined) {
    hasBrand = text.includes(options.brand);
    if (!hasBrand) issues.push(`the title does not include the brand "${options.brand}"`);
  }
  return { ok: issues.length === 0, title: text, length: text.length, max, hasBrand, issues };
}

export interface DescriptionFitsOptions {
  /** Default 50. */
  min?: number;
  /** Default 155: about where a search result cuts a description off. */
  max?: number;
}

export interface DescriptionFitsResult {
  ok: boolean;
  description: string;
  length: number;
  min: number;
  max: number;
  issues: readonly string[];
}

/** Whether a page's description fits a search result: present, and within the min/max a result shows without cutting it. */
export function descriptionFits(description: string | null | undefined, options: DescriptionFitsOptions = {}): DescriptionFitsResult {
  const min = options.min ?? 50;
  const max = options.max ?? 155;
  const text = description ?? "";
  const issues: string[] = [];
  if (text.trim() === "") {
    issues.push("the description is empty");
  } else {
    if (text.length < min) issues.push(`the description is ${text.length} characters, under the ${min}-character minimum`);
    if (text.length > max) issues.push(`the description is ${text.length} characters, over the ${max}-character limit a search result cuts at`);
  }
  return { ok: issues.length === 0, description: text, length: text.length, min, max, issues };
}

export interface MetadataFitsInput {
  title?: NextTitleLike;
  description?: string | null;
}

export interface MetadataFitsOptions {
  title?: TitleFitsOptions;
  description?: DescriptionFitsOptions;
}

export interface MetadataFitsResult {
  ok: boolean;
  title: TitleFitsResult;
  description: DescriptionFitsResult;
  issues: readonly string[];
}

/** `titleFits` and `descriptionFits` together, on a page's `export const metadata` (or `generateMetadata` result). */
export function metadataFits(metadata: MetadataFitsInput, options: MetadataFitsOptions = {}): MetadataFitsResult {
  const title = titleFits(metadata.title, options.title);
  const description = descriptionFits(metadata.description, options.description);
  return { ok: title.ok && description.ok, title, description, issues: [...title.issues, ...description.issues] };
}

/** Throws a readable message listing every reason the metadata doesn't fit, or does nothing when `result.ok`. */
export function assertMetadataFits(result: MetadataFitsResult, label = "metadata"): void {
  if (result.ok) return;
  throw new Error(`${label} doesn't fit a search result:\n${result.issues.map((issue) => `  - ${issue}`).join("\n")}`);
}

// ---------------------------------------------------------------------------
// expectTitlesFit: a whole batch of rendered titles, length AND uniqueness.
// ---------------------------------------------------------------------------

export interface ExpectTitlesFitOptions {
  /**
   * The brand suffix a layout template appends after each of `titles`, e.g.
   * `" | Acme Glass"` (`brandTitle`'s separator + the site's name) — so the
   * length checked is the WHOLE rendered `<title>`. Omit when `titles` are
   * already the full rendered strings (brand included).
   */
  suffix?: string;
  /** Default 60: about where a search result cuts a title off, suffix included. */
  max?: number;
  /** Also require every title to be unique, case/whitespace insensitive. Default true. */
  unique?: boolean;
}

export interface TitleOffense {
  /** The array index, or the record key, this title came from. */
  key: string;
  title: string;
  issues: readonly string[];
}

function titleEntries(titles: readonly string[] | Readonly<Record<string, string>>): Array<[string, string]> {
  return Array.isArray(titles) ? titles.map((title, i) => [String(i), title] as [string, string]) : Object.entries(titles);
}

/**
 * Checks a batch of titles at once — every page's, or every post's — for
 * the search-result length budget and (by default) for being different from
 * one another, the two checks two sites' own per-project
 * tests ran by hand. Pass raw titles with `suffix` (the brand each will
 * carry once rendered), or already-rendered titles with no `suffix`.
 *
 * Returns every offending title with why, empty when none; never throws
 * (use `assertTitlesFit` for that).
 */
export function expectTitlesFit(titles: readonly string[] | Readonly<Record<string, string>>, options: ExpectTitlesFitOptions = {}): readonly TitleOffense[] {
  const max = options.max ?? 60;
  const suffix = options.suffix ?? "";
  const unique = options.unique ?? true;
  const entries = titleEntries(titles);
  const seenBy = new Map<string, string[]>();
  for (const [key, title] of entries) {
    const norm = title.trim().toLowerCase();
    seenBy.set(norm, [...(seenBy.get(norm) ?? []), key]);
  }
  const offenses: TitleOffense[] = [];
  for (const [key, title] of entries) {
    const issues: string[] = [];
    if (title.trim() === "") {
      issues.push("the title is empty");
    } else {
      const rendered = `${title}${suffix}`;
      if (rendered.length > max) issues.push(`is ${rendered.length} characters with the suffix, over the ${max}-character limit a search result cuts at`);
      if (unique) {
        const others = (seenBy.get(title.trim().toLowerCase()) ?? []).filter((other) => other !== key);
        if (others.length > 0) issues.push(`is the same title as ${others.join(", ")}`);
      }
    }
    if (issues.length > 0) offenses.push({ key, title, issues });
  }
  return offenses;
}

/** Throws a readable message listing every offending title, or does nothing when there are none. */
export function assertTitlesFit(titles: readonly string[] | Readonly<Record<string, string>>, options: ExpectTitlesFitOptions = {}, label = "titles"): void {
  const offenders = expectTitlesFit(titles, options);
  if (offenders.length === 0) return;
  const noun = offenders.length === 1 ? "title doesn't" : "titles don't";
  const lines = offenders.map((offense) => `  - ${offense.key} ("${offense.title}"): ${offense.issues.join("; ")}`);
  throw new Error(`${label}: ${offenders.length} ${noun} fit a search result:\n${lines.join("\n")}`);
}

// ---------------------------------------------------------------------------
// expectNoBannedClaims: a page or an llms file never states what it shouldn't.
// ---------------------------------------------------------------------------

export interface BannedClaimMatch {
  /** The phrase, verbatim as given in `phrases`. */
  phrase: string;
  /** Where it starts in `text` (case-insensitive search). */
  index: number;
}

export interface BannedClaimsResult {
  ok: boolean;
  matches: readonly BannedClaimMatch[];
}

/**
 * Whether `text` names any of `phrases` — case-insensitive, substring
 * matching (a phrase inside a longer word still matches; write the whole
 * word when that matters). `phrases` is a project's OWN list, kept where the
 * project's tests live: a word nobody wrote here could stay true for one
 * project and false for the next (a material, a feature not built yet, a
 * place the business does not serve, a competitor's name). A hiking site's
 * `llms-claims.test.ts` runs this against `llmsTxt`/`llmsFullTxt` twice —
 * once with the real catalog, once with an EMPTY one — because a banned
 * claim can hide in a fallback string that only shows when there is no data.
 *
 * Returns `{ ok, matches }`; never throws (use `assertNoBannedClaims` for
 * that).
 */
export function expectNoBannedClaims(text: string, phrases: readonly string[]): BannedClaimsResult {
  const lower = text.toLowerCase();
  const matches: BannedClaimMatch[] = [];
  for (const phrase of phrases) {
    const needle = phrase.trim().toLowerCase();
    if (needle === "") continue;
    const index = lower.indexOf(needle);
    if (index !== -1) matches.push({ phrase, index });
  }
  return { ok: matches.length === 0, matches };
}

/** Throws a readable message listing every banned phrase found, or does nothing when there are none. */
export function assertNoBannedClaims(text: string, phrases: readonly string[], label = "text"): void {
  const result = expectNoBannedClaims(text, phrases);
  if (result.ok) return;
  const noun = result.matches.length === 1 ? "a claim" : "claims";
  throw new Error(`${label} states ${noun} it shouldn't:\n${result.matches.map((match) => `  - "${match.phrase}" at character ${match.index}`).join("\n")}`);
}
