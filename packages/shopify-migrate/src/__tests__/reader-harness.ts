import { checkTable, parseCsv, type CheckResult, type CheckRow, type IssueDraft, type ParsedTable } from "@adminigloo/intake/pure";
import { expect } from "vitest";
import { CATALOG_KEYS, CATEGORY_MAP_KEYS } from "../model.js";
import type { CanonicalTable, ReaderResult, SourceReader } from "../readers/types.js";
import { catalogTarget, type CatalogTargetOptions } from "../target.js";

/**
 * THE SHARED HELPER FOR READER TESTS. Not a suite: vitest only collects
 * *.test.ts. Every reader's tests go through `runReader`, which:
 *
 *   1. reads the fixture with the engine's own `parseCsv` (line numbers as
 *      the engine counts them),
 *   2. runs the reader,
 *   3. holds the result to the contract every reader shares (spec section
 *      3): table shapes, real source lines, every source line accounted for,
 *      every source column given exactly one fate,
 *   4. checks the catalog with the real Shopify target, through intake's pure
 *      `checkTable`, so a planted break is asserted where it is caught.
 *
 * No database, no network, no model.
 */

export interface ReaderRun {
  readonly table: ParsedTable;
  readonly result: ReaderResult;
  readonly check: CheckResult;
  /** The catalog row (canonical values by key) built from a source line, or undefined. */
  rowAt(line: number): Readonly<Record<string, string>> | undefined;
  /** The issue groups of one kind (or one invariant key). */
  issues(kindOrKey: string): IssueDraft[];
}

export interface RunReaderOptions {
  readonly settings?: Readonly<Record<string, string>>;
  readonly target?: Partial<Omit<CatalogTargetOptions, "commit">>;
}

/** A canonical table as rows the checks take. */
export function checkRowsOf(table: CanonicalTable): CheckRow[] {
  return table.rows.map((cells, rowIndex) => ({
    rowIndex,
    line: table.lines[rowIndex]!,
    raw: Object.fromEntries(table.headers.map((h, i) => [h, cells[i] ?? ""])),
  }));
}

/** Throws (through expect) when a reader's result breaks the shared contract. */
export function expectReaderContract(result: ReaderResult, source: ParsedTable): void {
  for (const [name, t, keys] of [
    ["catalog", result.catalog, CATALOG_KEYS],
    ["categoryMap", result.categoryMap, CATEGORY_MAP_KEYS],
  ] as const) {
    expect(t.headers.slice(0, keys.length), `${name}: canonical keys first`).toEqual([...keys]);
    expect(new Set(t.headers).size, `${name}: headings are unique`).toBe(t.headers.length);
    expect(t.lines.length, `${name}: one line per row`).toBe(t.rows.length);
    expect(t.provenance.length, `${name}: one provenance per row`).toBe(t.rows.length);
    t.rows.forEach((row, i) => {
      expect(row.length, `${name} row ${i}: as wide as the headings`).toBe(t.headers.length);
      expect(t.provenance[i], `${name} row ${i}: its own line is in its provenance`).toContain(t.lines[i]);
    });
  }
  const real = new Set(source.lines);
  for (const line of result.catalog.lines) expect(real.has(line), `catalog line ${line} is a line of the export`).toBe(true);
  for (const { line } of result.setAside) expect(real.has(line), `set-aside line ${line} is a line of the export`).toBe(true);
  // Set aside, never dropped: every line of the export is used by a row or listed as set aside.
  const used = new Set([...result.catalog.provenance.flat(), ...result.setAside.map((s) => s.line)]);
  expect(source.lines.filter((l) => !used.has(l)), "lines neither used nor set aside").toEqual([]);
  // Every source column has exactly one fate, in the export's order.
  expect(result.columns.map((c) => c.column), "one fate per source column").toEqual([...source.headers]);
  for (const c of result.columns) {
    if (c.fate === "not_needed") expect(c.reason.trim(), `${c.column}: a not-needed column says why`).not.toBe("");
    if (c.fate === "passed_through") expect(result.catalog.headers, `${c.column}: passed through into the catalog`).toContain(c.as);
    if (c.fate === "unpacked") for (const as of c.into) expect(result.catalog.headers, `${c.column}: unpacked into ${as}`).toContain(as);
  }
  for (const cleanup of result.cleanups) expect(real.has(cleanup.line), `cleanup on line ${cleanup.line}`).toBe(true);
}

/** Read a fixture with `reader`, hold it to the contract, and check it with the Shopify target. */
export async function runReader(reader: SourceReader, csvText: string, options: RunReaderOptions = {}): Promise<ReaderRun> {
  const table = parseCsv(csvText);
  const result = reader.read(table, options.settings ?? {});
  expect(result.platform).toBe(reader.platform);
  expectReaderContract(result, table);
  const target = catalogTarget({ ...options.target, commit: async () => undefined });
  const check = await checkTable({
    target,
    headers: result.catalog.headers,
    rows: checkRowsOf(result.catalog),
    ctx: { tenantId: "test", targetKey: target.key, uploadId: null },
  });
  return {
    table,
    result,
    check,
    rowAt(line) {
      const i = result.catalog.lines.indexOf(line);
      if (i < 0) return undefined;
      return Object.fromEntries(result.catalog.headers.map((h, c) => [h, result.catalog.rows[i]![c] ?? ""]));
    },
    issues(kindOrKey) {
      return check.issues.filter((i) => i.kind === kindOrKey || i.context.invariantKey === kindOrKey);
    },
  };
}
