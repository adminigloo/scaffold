import type { ParsedTable } from "@adminigloo/intake/pure";

/**
 * THE READER CONTRACT (spec section 3), shared by every source platform.
 *
 * A reader only restructures: it groups rows into products and variants,
 * fills product fields down from the parent, unpacks packed columns, and
 * translates the platform's own documented codes. It never parses a price,
 * never rounds and never guesses; a code outside its dictionary passes
 * through verbatim, so the engine raises it. Pure, no I/O, no AI.
 */

export type SourcePlatform = "magento2" | "woocommerce" | "bigcommerce";

/** A question the data can't answer, asked once per client ("Which weight unit does the store use?"). */
export interface ReaderSetting {
  readonly key: string;
  readonly question: string;
  /** The allowed answers, or null for free text (a URL, a pasted list). */
  readonly choices: readonly string[] | null;
  readonly default?: string;
}

/** A table the engine takes as `upload({ table })`: headings, cells, and each row's source line. */
export interface CanonicalTable {
  /** Canonical field keys first, then pass-through columns under their source names. */
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
  /** Per row: the export line the engine names in guidance and the fix list (may repeat). */
  readonly lines: readonly number[];
  /** Per row: every source line it was built from (its own, its parent's). */
  readonly provenance: readonly (readonly number[])[];
}

/** Something a person should know about the file as a whole ("11 variants listed by 3 products aren't in this file"). */
export interface ReaderNote {
  readonly kind: string;
  readonly count: number;
  readonly text: string;
  /** Up to five example lines. */
  readonly lines: readonly number[];
}

export type CleanupKind = "entities" | "mojibake" | "markup" | "shortcode" | "joined" | "handle";

/** One logged change the reader made to a cell. */
export interface ReaderCleanup {
  readonly line: number;
  readonly column: string;
  readonly kind: CleanupKind;
  readonly from: string;
  readonly to: string;
}

/** What happened to one source column: every column has exactly one fate. */
export type ColumnFate =
  | { readonly column: string; readonly fate: "placed"; readonly keys: readonly string[] }
  | { readonly column: string; readonly fate: "not_needed"; readonly reason: string }
  | { readonly column: string; readonly fate: "passed_through"; readonly as: string }
  /** One packed column opened into several: canonical keys it fed (`cost`) and the pass-through columns it became (`temp_rating`). */
  | { readonly column: string; readonly fate: "unpacked"; readonly keys: readonly string[]; readonly into: readonly string[] };

export interface ReaderResult {
  readonly platform: SourcePlatform;
  readonly catalog: CanonicalTable;
  readonly categoryMap: CanonicalTable;
  readonly notes: readonly ReaderNote[];
  readonly cleanups: readonly ReaderCleanup[];
  /** Rows the reader couldn't turn into products (store-view overrides, bundles, modifiers), with why. Counted in "rows read". */
  readonly setAside: readonly SetAsideRow[];
  readonly columns: readonly ColumnFate[];
}

/**
 * One row the reader set aside. `reason` is the sentence a person reads and
 * may name the row's own values (`store view "es_mx"`, a website list, a
 * parent's SKU); `kind` is the stable key for grouping them ("store_view",
 * "off_website"), so a screen never has to group by trimming the sentence.
 * Every built-in reader sets it; optional so a reader written before 0.1.2
 * still type-checks.
 */
export interface SetAsideRow {
  readonly line: number;
  readonly reason: string;
  readonly kind?: string;
}

export interface DetectResult {
  /** The share of the platform's signature headings present, 0..1. */
  readonly score: number;
  readonly missing: readonly string[];
}

export interface SourceReader {
  readonly platform: SourcePlatform;
  /** What people call it, for "This looks like a WooCommerce export". */
  readonly label: string;
  /** Score the heading row against this platform's signature headings (case and surrounding spaces ignored). */
  detect(headers: readonly string[]): DetectResult;
  readonly settings: readonly ReaderSetting[];
  /** The export (as `parseCsv` read it) into canonical tables, with every cleanup, set-aside line and column fate. */
  read(table: ParsedTable, settings: Readonly<Record<string, string>>): ReaderResult;
}
