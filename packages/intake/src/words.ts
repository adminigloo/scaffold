/**
 * WORDS a person reads, pure: what a close spelling held for their OK says,
 * and AI-written words with the row numbers taken out.
 */

/** Which kind of close spelling: a heading that looks like a field, a value like a choice, a value like a record. */
export type CloseSpellingKind = "column" | "enum" | "ref";

/**
 * The explanation on a close spelling held for a person's OK (`fuzzy:
 * "suggest"`, `fuzzyColumns: "suggest"`), by what it is close to. A choice
 * on a list (a job's step) isn't a name, so it isn't called one (0.3).
 * Override them with `createIntake({ words: { closeSpelling } })`.
 */
export const CLOSE_SPELLING_WORDS: Readonly<Record<CloseSpellingKind, string>> = {
  column: "A close spelling of an existing name; it waits for your OK.",
  enum: "Its wording is close to one of the choices; it waits for your OK.",
  ref: "A close spelling of a record you have; it waits for your OK.",
};

/** One number: "7", "#4", "# 4". */
const NUM = String.raw`(?:#\s?)?\d+`;
/**
 * Between two numbers of a list: "3 and 5", "3, 5", "3, 5, and 9", "3-5",
 * "10 to 12". Each way of writing one matches in only one way (no two runs of
 * spaces side by side, and every way needs a character the others can't
 * take), so a long list can't make the match backtrack for ever: an early
 * version doubled its work with every number on "(row 1, 1, 1, ...".
 */
const SEP = String.raw`(?:\s*,\s*(?:(?:and|or|&)\s+)?|\s+(?:and|or|to|through)\s+|\s*[&\-–]\s*)`;
/**
 * One number or a whole list of them: "rows 3, 5, and 9" is taken whole or
 * not at all, and a possessive ("row 7's") is never cut in two.
 */
const NUMBERS = String.raw`${NUM}(?:${SEP}${NUM})*\b(?!${SEP}${NUM})(?!['’]\w)`;
/**
 * A "line" that isn't the file's: "line 2 of the address", "line 5 of the
 * invoice", "the line 2 field". "line 9 of your file" is still the file's.
 */
const NOT_THE_FILES_LINE = String.raw`(?!\s+(?:field|column|box|cell)s?\b)(?!\s+of\s+(?!(?:your|the|this)\s+(?:file|spreadsheet|sheet|csv|upload|import)\b))`;
const ROW_REF = String.raw`rows?\s*${NUMBERS}`;
const LINE_REF = String.raw`lines?\s*${NUMBERS}${NOT_THE_FILES_LINE}`;
/** Words that make any "line 2" in the text an address's, a bill-to's or an invoice's line: only rows are cut then. */
const ADDRESS_TALK = /\b(?:address|street|bill[- ]?to|billing|suite|apt|apartment|line items?)\b/i;
/** "row 7's status": the row's own, said without its number. */
const ROW_POSSESSIVE = /\brow\s*(?:#\s?)?\d+(['’])s\b/gi;

function citations(ref: string) {
  return {
    /** "(row 7)", "(in rows 3 and 5)". */
    inBrackets: new RegExp(String.raw`\s*\(\s*(?:(?:in|on|at)\s+)?(?:the\s+)?${ref}\s*\)`, "gi"),
    /** "In row 7, change ..." or "In row 7 change ..." starting a sentence. */
    leadingIn: new RegExp(String.raw`(^|[.!?]\s+)(?:in|on|at|for)\s+(?:the\s+)?${ref}\s*[,:;–-]?\s*(\S)`, "gi"),
    /** "Row 7: change ..." starting a sentence (a bare "Row 7 is ..." is left alone). */
    leadingLabel: new RegExp(String.raw`(^|[.!?]\s+)${ref}\s*[:;–-]\s*(\S)`, "gi"),
    /** " in row 7", " on rows 3 and 5 of your file", anywhere else. */
    inline: new RegExp(String.raw`,?\s+(?:in|on|at|for)\s+(?:the\s+)?${ref}(\s+of\s+(?:your|the|this)\s+(?:file|spreadsheet|sheet|csv|upload|import)\b)?`, "gi"),
  };
}
const ROWS_AND_LINES = citations(`(?:${ROW_REF}|${LINE_REF})`);
const ROWS_ONLY = citations(ROW_REF);

/** Where a citation was cut out, so the spacing is mended there and nowhere else. */
const SEAM = "\u0000";
const SEAM_AT_START = new RegExp(String.raw`^\s*${SEAM}+\s*`);
const SEAM_AT_END = new RegExp(String.raw`,?[ \t]*${SEAM}+[ \t]*(?=[.!?;:]|$)`, "g");
const SEAM_BEFORE_COMMA = new RegExp(String.raw`[ \t]*${SEAM}+[ \t]*(?=[,)])`, "g");
const SEAM_BETWEEN_WORDS = new RegExp(String.raw`[ \t]*${SEAM}+[ \t]*`, "g");

/**
 * AI words without the row or line numbers they cite ("Change the status in
 * row 7 to Installed." is "Change the status to Installed."). A model numbers
 * rows its own way, never the way the person's screen does, so a number it
 * writes only misleads. Pure, and linear in practice on any text (see SEP).
 *
 * Text with no such number comes back exactly as it was (a quoted value like
 * "TBD ?" keeps its spacing), and only the spacing where a citation was cut
 * out is mended. An address's line is left alone: "line 2 of the address",
 * "the line 2 field", and any "line N" in text that talks about an address, a
 * street, a bill-to or line items (only rows are cut there).
 */
export function withoutRowNumbers(text: string): string {
  if (typeof text !== "string" || !/\d/.test(text)) return text;
  const capital = (_m: string, start: string, next: string) => `${start}${next.toUpperCase()}`;
  const cite = ADDRESS_TALK.test(text) ? ROWS_ONLY : ROWS_AND_LINES;
  const cut = text
    .replace(ROW_POSSESSIVE, (m: string, mark: string) => `${m.startsWith("R") ? "This" : "this"} row${mark}s`)
    .replace(cite.inBrackets, SEAM)
    .replace(cite.leadingIn, capital)
    .replace(cite.leadingLabel, capital)
    .replace(cite.inline, (_m: string, ofFile: string | undefined) => (ofFile ? " in your file" : SEAM));
  if (cut === text) return text;
  const cleaned = cut
    .replace(SEAM_AT_START, "")
    // Before a sentence's end (or the text's): the seam goes, with a comma left hanging before it.
    .replace(SEAM_AT_END, "")
    // Before a comma or a closing bracket: the seam goes.
    .replace(SEAM_BEFORE_COMMA, "")
    // Between words: one space.
    .replace(SEAM_BETWEEN_WORDS, " ")
    .trim();
  return cleaned === "" ? text.trim() : cleaned;
}

/**
 * Whether a stored suggestion's words were written by the model, so its row
 * numbers come out before a person reads them. A person's own words and
 * code's are shown as they are, and so is a downgraded answer (its words are
 * the checker's guidance, whose line numbers are the file's own).
 */
export function isModelWritten(proposal: { readonly source?: string; readonly reason?: string }): boolean {
  return proposal.source !== "human" && proposal.source !== "code" && proposal.reason === undefined;
}
