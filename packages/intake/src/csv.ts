/**
 * Reading a file into a table (and writing one back). Pure: no database, no
 * dependency, safe in a browser.
 *
 * CSV follows RFC 4180 as spreadsheets write it: quoted cells with "" for a
 * quote, line breaks inside quotes, CRLF or LF, a byte-order mark, and the
 * delimiter sniffed from the top of the file (comma, semicolon or tab).
 * XLSX is not read here (0.1): parse it in the browser with the library you
 * already use and hand the cells to `parseRows`.
 */

export type CsvDelimiter = "," | ";" | "\t";

/** A file read into a table: the heading row and the data rows under it. */
export interface ParsedTable {
  /** The headings, trimmed; a blank one is "Column N", a repeated one "Name (2)". */
  readonly headers: readonly string[];
  /** One entry per data row, cells as text, as wide as `headers`. Blank rows are dropped. */
  readonly rows: readonly (readonly string[])[];
  /** Each data row's record number in the file (1 = the first record), for "row 12" in a message. */
  readonly lines: readonly number[];
  /** The heading row's record number (1-based); rows above it were titles or blank. */
  readonly headerLine: number;
  readonly delimiter: CsvDelimiter | null;
}

/** Every record in `text`, each a list of cells, with nothing skipped (blank records included). */
export function readCsvRecords(text: string, delimiter: CsvDelimiter = ","): string[][] {
  const body = text.replace(/^﻿/, "");
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let quoted = false;
  let started = false;
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i]!;
    started = true;
    if (quoted) {
      if (char === '"') {
        if (body[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += char;
      continue;
    }
    if (char === '"' && cell.trim() === "") {
      cell = "";
      quoted = true;
    } else if (char === delimiter) {
      record.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && body[i + 1] === "\n") i += 1;
      record.push(cell);
      records.push(record);
      record = [];
      cell = "";
      started = false;
    } else cell += char;
  }
  if (started || cell !== "" || record.length > 0) {
    record.push(cell);
    records.push(record);
  }
  return records;
}

/**
 * The delimiter the file uses: whichever of comma, semicolon and tab appears
 * (outside quotes) on the most of its first lines, and most often there. A
 * one-column file is a comma file.
 */
export function sniffDelimiter(text: string): CsvDelimiter {
  const lines: string[] = [];
  let line = "";
  let quoted = false;
  for (let i = 0; i < text.length && lines.length < 20; i += 1) {
    const char = text[i]!;
    if (char === '"') quoted = !quoted;
    if (!quoted && (char === "\n" || char === "\r")) {
      if (line.trim() !== "") lines.push(line);
      line = "";
      continue;
    }
    if (!quoted) line += char;
  }
  if (line.trim() !== "" && lines.length < 20) lines.push(line);
  let best: CsvDelimiter = ",";
  let bestScore = 0;
  for (const candidate of [",", ";", "\t"] as const) {
    const counts = lines.map((l) => l.split(candidate).length - 1);
    const linesWith = counts.filter((c) => c > 0).length;
    const total = counts.reduce((a, b) => a + b, 0);
    const score = linesWith * 1000 + total;
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

const NUMBER_LIKE = /^[\s$€£¥(+\-]*[\d.,\s]+[)%\s]*$/;
const DATE_LIKE = /^\d{1,4}[/.\-]\d{1,2}[/.\-]\d{1,4}$/;

function headingLike(cell: string): boolean {
  const text = cell.trim();
  return text !== "" && !NUMBER_LIKE.test(text) && !DATE_LIKE.test(text);
}

/**
 * Which record is the heading row: the first one where at least half the
 * table's width is non-empty text that isn't a number or a date. A title
 * ("Q3 sales export") or a blank line above it is skipped. Returns the
 * record's index, or -1 when no record qualifies.
 */
export function detectHeaderRow(records: readonly (readonly string[])[], scan = 30): number {
  const top = records.slice(0, scan);
  const width = Math.max(0, ...top.map((r) => r.filter((c) => c.trim() !== "").length > 0 ? lastFilled(r) + 1 : 0));
  if (width === 0) return -1;
  for (let i = 0; i < top.length; i += 1) {
    const named = top[i]!.filter(headingLike).length;
    if (named * 2 >= width) return i;
  }
  return -1;
}

function lastFilled(record: readonly string[]): number {
  for (let i = record.length - 1; i >= 0; i -= 1) if (record[i]!.trim() !== "") return i;
  return -1;
}

function stringifyCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
  if (typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

/** Headings made usable: trimmed, a blank one named by its place, a repeat numbered. */
export function cleanHeaders(headers: readonly unknown[]): string[] {
  const seen = new Map<string, number>();
  return headers.map((value, index) => {
    const base = stringifyCell(value).replace(/\s+/g, " ").trim() || `Column ${index + 1}`;
    const key = base.toLowerCase();
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    return count === 1 ? base : `${base} (${count})`;
  });
}

/**
 * A table that is already cells (an XLSX read in the browser, a JSON export,
 * a reader's reshaped rows): headings cleaned, every cell made text (a Date
 * becomes "YYYY-MM-DD"), rows padded to the headings, extra cells given a
 * "Column N" heading of their own, and blank rows dropped.
 *
 * Each row's line is `firstLine` (default 2) plus its place, or, with
 * `lines`, the number given for it: the line in the file the cells came
 * from, so guidance names the person's own lines. Lines given may repeat.
 */
export function parseRows(
  headers: readonly unknown[],
  rows: readonly (readonly unknown[])[],
  options: { firstLine?: number; lines?: readonly number[] } = {},
): ParsedTable {
  const width = Math.max(headers.length, ...rows.map((r) => lastFilledUnknown(r) + 1));
  const heads = cleanHeaders([...headers, ...new Array<unknown>(Math.max(0, width - headers.length)).fill("")]);
  const out: string[][] = [];
  const lines: number[] = [];
  const firstLine = options.firstLine ?? 2;
  rows.forEach((row, index) => {
    const cells = heads.map((_, i) => stringifyCell(row[i]));
    if (cells.every((c) => c.trim() === "")) return;
    out.push(cells);
    lines.push(options.lines?.[index] ?? firstLine + index);
  });
  return { headers: heads, rows: out, lines, headerLine: options.lines ? 1 : firstLine - 1, delimiter: null };
}

function lastFilledUnknown(row: readonly unknown[]): number {
  for (let i = row.length - 1; i >= 0; i -= 1) if (stringifyCell(row[i]).trim() !== "") return i;
  return -1;
}

/**
 * A CSV file into a table: BOM dropped, delimiter sniffed (or given), the
 * heading row found under any title or blank rows, blank rows dropped.
 * Throws nothing: a file with no heading row comes back with no headers, and
 * the caller says so in words.
 */
export function parseCsv(text: string, options: { delimiter?: CsvDelimiter } = {}): ParsedTable {
  const body = text.replace(/^﻿/, "");
  const delimiter = options.delimiter ?? sniffDelimiter(body);
  const records = readCsvRecords(body, delimiter);
  const headerIndex = detectHeaderRow(records);
  if (headerIndex < 0) return { headers: [], rows: [], lines: [], headerLine: 0, delimiter };
  const table = parseRows(records[headerIndex]!, records.slice(headerIndex + 1), { firstLine: headerIndex + 2 });
  return { ...table, delimiter };
}

/** Phone numbers as E.164 (or several with "; "): a spreadsheet reads them as text, never a formula. */
const PHONES_ONLY = /^\+[1-9]\d{7,14}(?:; \+[1-9]\d{7,14})*$/;

/**
 * One cell, as a spreadsheet can open it safely. COPIED FROM
 * @adminigloo/customers' csv.ts; change both or neither. A cell starting with
 * = + - @ (a formula) gets a ' in front, unless it's a plain negative number
 * or a phone number.
 */
export function csvCell(value: string | number | boolean | null | undefined): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (needsFormulaGuard(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function needsFormulaGuard(text: string): boolean {
  return /^[=+\-@\t\r]/.test(text) && !PHONES_ONLY.test(text) && !/^-\d+(?:[.,]\d+)?$/.test(text);
}

/**
 * The reverse of `csvCell`'s formula guard, for a file this package exported
 * coming back: one leading ' comes off when `csvCell` would have put it there
 * ("'+44 20 7946 0958" → "+44 20 7946 0958", "'-1,234.50" → "-1,234.50").
 * Any other cell is returned as it is.
 */
export function unguardCsvCell(text: string): string {
  return text.startsWith("'") && needsFormulaGuard(text.slice(1)) ? text.slice(1) : text;
}

/** Rows to CSV text (CRLF, as spreadsheets expect). */
export function toCsv(rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null | undefined>>): string {
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
