import { CATALOG_KEYS, CATEGORY_MAP_KEYS, slugify, type ReaderFlag } from "../model.js";
import { removeElements, replaceTags } from "./markup.js";
import type { CanonicalTable, ColumnFate, DetectResult, ReaderCleanup, ReaderNote } from "./types.js";

/**
 * What every reader shares: scoring a heading row, building the canonical
 * tables row by row (so `lines` and `provenance` can't drift from `rows`),
 * the category map from the paths seen, and the bookkeeping (notes,
 * cleanups, column fates) the screens show.
 */

const headingKey = (h: string) => h.trim().toLowerCase();

/** The share of `signature` present in `headers` (case and surrounding spaces ignored), and which are missing. */
export function scoreHeadings(headers: readonly string[], signature: readonly string[]): DetectResult {
  const present = new Set(headers.map(headingKey));
  const missing = signature.filter((s) => !present.has(headingKey(s)));
  return { score: signature.length === 0 ? 0 : (signature.length - missing.length) / signature.length, missing };
}

/** A canonical row being built: canonical keys, pass-through columns, its line and the lines it came from. */
export interface DraftRow {
  readonly values: Record<string, string>;
  readonly passThrough: Record<string, string>;
  readonly line: number;
  readonly provenance: readonly number[];
}

/**
 * Builds the catalog table. Headings are every canonical key, then each
 * pass-through column in the order first seen; a pass-through name that is
 * also a canonical key gets " (source)" added, as the contract says.
 */
export class CatalogBuilder {
  private readonly drafts: DraftRow[] = [];
  private readonly passNames: string[] = [];
  private readonly passSeen = new Set<string>();

  add(row: { values: Record<string, string>; passThrough?: Record<string, string>; line: number; provenance?: readonly number[] }): void {
    const passThrough: Record<string, string> = {};
    for (const [name, value] of Object.entries(row.passThrough ?? {})) {
      const as = passThroughName(name);
      if (!this.passSeen.has(as)) {
        this.passSeen.add(as);
        this.passNames.push(as);
      }
      passThrough[as] = value;
    }
    this.drafts.push({ values: row.values, passThrough, line: row.line, provenance: row.provenance ?? [row.line] });
  }

  /** Flags join `reader_flags` (C24, C25, C30, C31, C33 read them). */
  static withFlags(values: Record<string, string>, flags: readonly ReaderFlag[]): Record<string, string> {
    const now = (values["reader_flags"] ?? "").split(";").map((f) => f.trim()).filter(Boolean);
    return { ...values, reader_flags: [...new Set([...now, ...flags])].join(";") };
  }

  table(): CanonicalTable {
    const headers = [...CATALOG_KEYS, ...this.passNames];
    return {
      headers,
      rows: this.drafts.map((d) => headers.map((h) => (h in d.values ? (d.values[h] ?? "") : (d.passThrough[h] ?? "")))),
      lines: this.drafts.map((d) => d.line),
      provenance: this.drafts.map((d) => d.provenance),
    };
  }
}

/** A pass-through column's heading in the canonical table. */
export function passThroughName(name: string): string {
  return CATALOG_KEYS.includes(name) ? `${name} (source)` : name;
}

/**
 * The category map from the paths the reader saw: one row per distinct path
 * (segments joined by " / "), its leaf, the leaf pre-filled as the taxonomy
 * value (the engine's ref lookup then runs on it), a collection handle from
 * the leaf and a tag from the whole path. `lines` is the first line using it.
 */
export function categoryMapTable(paths: ReadonlyMap<string, readonly number[]>): CanonicalTable {
  const rows: string[][] = [];
  const lines: number[] = [];
  const provenance: number[][] = [];
  for (const [path, used] of paths) {
    const leaf = path.split(" / ").pop() ?? path;
    rows.push([path, leaf, leaf, slugify(leaf), `cat:${slugify(path)}`]);
    lines.push(Math.min(...used));
    provenance.push([...new Set(used)].sort((a, b) => a - b));
  }
  return { headers: [...CATEGORY_MAP_KEYS], rows, lines, provenance };
}

/** A note with at most five example lines. */
export function note(kind: string, text: string, lines: readonly number[]): ReaderNote {
  const unique = [...new Set(lines)].sort((a, b) => a - b);
  return { kind, count: unique.length, text, lines: unique.slice(0, 5) };
}

/** Collects cleanups and column fates as a reader goes. */
export class ReaderLog {
  readonly cleanups: ReaderCleanup[] = [];
  private readonly fates = new Map<string, ColumnFate>();

  cleanup(entry: ReaderCleanup): void {
    if (entry.from !== entry.to) this.cleanups.push(entry);
  }

  placed(column: string, keys: readonly string[]): void {
    this.fates.set(column, { column, fate: "placed", keys });
  }

  notNeeded(column: string, reason: string): void {
    this.fates.set(column, { column, fate: "not_needed", reason });
  }

  unpacked(column: string, keys: readonly string[], into: readonly string[]): void {
    this.fates.set(column, { column, fate: "unpacked", keys, into });
  }

  passedThrough(column: string): void {
    this.fates.set(column, { column, fate: "passed_through", as: passThroughName(column) });
  }

  /** Every source column's fate, in the export's order; a column no rule named is passed through (never dropped silently). */
  columns(headers: readonly string[]): ColumnFate[] {
    return headers.map((h) => this.fates.get(h) ?? { column: h, fate: "passed_through", as: passThroughName(h) });
  }
}

/** The table as `upload({ table })` takes it. */
export function toUploadTable(table: CanonicalTable): { headers: readonly string[]; rows: readonly (readonly string[])[]; lines: readonly number[] } {
  return { headers: table.headers, rows: table.rows, lines: table.lines };
}

// ---------------------------------------------------------------------------
// Text clean-ups every reader may use (spec 2.4). Each one is logged by the
// reader that runs it, as a cleanup on the line and column it changed.

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", trade: "™", reg: "®", copy: "©", deg: "°",
};

/** HTML entities in plain text decoded once ("Pots &amp; Pans" → "Pots & Pans"); an unknown one stays. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]+);/gi, (whole, body: string) => {
    if (body.startsWith("#")) {
      const code = /^#x/i.test(body) ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[body] ?? whole;
  });
}

// UTF-8 read as Windows-1252 or Latin-1: "Ã±" for ñ, "â€™" for ’.
const CP1252: Readonly<Record<string, number>> = {
  "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88, "‰": 0x89, "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e,
  "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b, "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f,
};
const JUNK = /[ÂÃ][\u0080-\u00bf€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]|â€/;

/** True when the text holds the tell-tale pairs of UTF-8 read as Windows-1252. */
export function hasMojibake(text: string): boolean {
  return JUNK.test(text);
}

/** Repaired text, or null when the junk can't be undone cleanly (re-decoding fails or leaves junk). */
export function repairMojibake(text: string): string | null {
  const bytes: number[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    const byte = code <= 0xff ? code : CP1252[ch];
    if (byte === undefined) return null;
    bytes.push(byte);
  }
  try {
    const fixed = new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes)).normalize("NFC");
    return JUNK.test(fixed) ? null : fixed;
  } catch {
    return null;
  }
}

const UNSAFE_ELEMENTS = ["script", "style", "iframe"] as const;

/**
 * The description with what the shared sanitizer removes (spec 2.4): script,
 * style and iframe elements, `on…` handlers, inline styles and `data-`
 * attributes. Text and every other tag stay exactly as written.
 */
export function cleanDescription(html: string): string {
  // Linear passes (./markup.ts): the regex forms reread the rest of the cell at every unclosed tag.
  const withoutElements = removeElements(html, UNSAFE_ELEMENTS);
  return replaceTags(withoutElements, /<\/?(?:script|style|iframe)\b/gi, () => "")
    .replace(/<([a-z][a-z0-9-]*)(\s[^<>]*?)?(\/?)>/gi, (_tag, name: string, attrs: string | undefined, slash: string) => {
      // `(?<!\s)`: a try starting inside a run of spaces ends where one from the run's start does, so only that one is made.
      const kept = (attrs ?? "").replace(/(?<!\s)\s+([^\s"'=<>\/]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g, (attr, attrName: string) =>
        /^(?:on|data-)|^style$/i.test(attrName) ? "" : attr,
      );
      return `<${name}${kept}${slash}>`;
    });
}
