import { readFileSync } from "node:fs";
import { parseCsv, type ParsedTable } from "@adminigloo/intake/pure";
import { describe, expect, it } from "vitest";
import { bigcommerceReader } from "../bigcommerce.js";
import { cleanMarkup, magento2Reader } from "../magento2.js";
import { cleanDescription } from "../shared.js";
import type { SourceReader } from "../types.js";
import { stripShortcodes, stripUnsafeMarkup, woocommerceReader } from "../woocommerce.js";

/**
 * THE DESCRIPTION CLEAN-UPS, held to two things (2026-11-26 review of the
 * live import demo, finding 1):
 *
 *   1. They make exactly the matches the regexes they replaced made. Each
 *      old form is kept below as the reference and compared on thousands of
 *      generated descriptions built from the pieces that matter (tag names,
 *      `<`, `>`, quotes, spaces, `{{`, `}`, `[`, `]`, entities).
 *   2. They take time in line with the description's length. The old forms
 *      reread the rest of the cell at every unclosed `<script>`, `<a`,
 *      `{{widget`, `[vc_row` or space, so `<script>x` repeated to 3.5 MB (one
 *      cell, under the demo's 4 MB file cap) ran for minutes.
 */

// ---------------------------------------------------------------------------
// The old forms, verbatim.

function oldCleanDescription(html: string): string {
  return html
    .replace(/<(script|style|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<\/?(?:script|style|iframe)\b[^>]*>/gi, "")
    .replace(/<([a-z][a-z0-9-]*)(\s[^<>]*?)?(\/?)>/gi, (_tag, name: string, attrs: string | undefined, slash: string) => {
      const kept = (attrs ?? "").replace(/\s+([^\s"'=<>\/]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g, (attr, attrName: string) =>
        /^(?:on|data-)|^style$/i.test(attrName) ? "" : attr,
      );
      return `<${name}${kept}${slash}>`;
    });
}

const OLD_SHORTCODE = /\[\/?(?:vc_\w+|et_pb_\w+|fusion_\w+|gallery|caption|embed|video|audio|playlist|contact-form-7|products?|product_page|add_to_cart)\b[^\]]*\]/gi;
const OLD_UNSAFE_ELEMENT = /<(script|style|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>|<(?:script|style|iframe)\b[^>]*\/?>/gi;
const OLD_HANDLER_ATTRIBUTE = /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const oldStripUnsafeMarkup = (html: string) => html.replace(OLD_UNSAFE_ELEMENT, "").replace(/<[a-z][^>]*>/gi, (tag) => tag.replace(OLD_HANDLER_ATTRIBUTE, ""));
const oldStripShortcodes = (text: string) => text.replace(OLD_SHORTCODE, "");

interface Count {
  readonly what: string;
  count: number;
}

function oldCleanMarkup(html: string, mediaRoot: string | null, counts: Map<string, Count>): { shortcodes: string; markup: string; removed: boolean } {
  let removed = false;
  const count = (what: string, n: number) => {
    if (n === 0) return;
    removed = true;
    const c = counts.get(what) ?? { what, count: 0 };
    c.count += n;
    counts.set(what, c);
  };
  const strip = (text: string, pattern: RegExp, what: string) => {
    let n = 0;
    const out = text.replace(pattern, () => ((n += 1), ""));
    count(what, n);
    return out;
  };
  let text = strip(html, /\{\{(?:widget|block)\b[^}]*\}\}/gi, "widget directive");
  if (mediaRoot) text = text.replace(/\{\{media\s+url=(?:&quot;|"|')?([^"'}&]+?)(?:&quot;|"|')?\s*\}\}/gi, (_m, path: string) => `${mediaRoot}/${path.replace(/^\/+/, "")}`);
  const shortcodes = text;
  text = strip(text, /<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "script");
  text = strip(text, /<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "style block");
  text = strip(text, /<iframe\b[^>]*>[\s\S]*?<\/iframe\s*>|<iframe\b[^>]*\/?>/gi, "iframe");
  text = text.replace(/<([a-z][a-z0-9]*)\b([^>]*)>/gi, (_m, tag: string, attrs: string) => {
    let kept = attrs;
    kept = strip(kept, /\s+data-[\w-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?/gi, "Page Builder attribute");
    kept = strip(kept, /\s+style\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+)/gi, "inline style");
    kept = strip(kept, /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+)/gi, "event handler");
    return `<${tag}${kept}>`;
  });
  return { shortcodes, markup: text, removed };
}

// ---------------------------------------------------------------------------
// Generated descriptions: a fixed seed, so a failure names a case that comes back.

const PIECES = [
  "<", ">", "/", "/>", "</", "script", "SCRIPT", "Style", "style", "iframe", "IFRAME", "scripts", "script-x", "a", "p", "br", "b2", "a_b", "x-y",
  " ", "  ", "\t", "\n", "on", "onclick", "ONload", "=", " = ", "\"", "'", "`", "data-x", "data-pb-style", "style=", " style ", "href", "x",
  "{{", "}}", "}", "{", "widget", "block", "media", " url=", "url=", "&quot;", "&", "&amp;", "[", "]", "[/", "vc_row", "et_pb_text", "gallery",
  "products", "product_page", "caption", "1", "-", "_", ":", "é", "Ã©",
  // Openings, so tags and directives form often.
  "<script", "<SCRIPT ", "<style", "<iframe", "</script", "</style>", "</iframe >", "</script>", "<script>", "<style>", "<iframe/>",
  "<a", "<p ", "<br", "<div ", "<img ", " onclick=", " data-pb=", " style=", "{{widget", "{{block ", "{{media url=", "{{media  url=&quot;",
  "[vc_row", "[/vc_row]", "[gallery ", "[et_pb_x", "[embed]",
];

function generated(seed: number, count: number, maxPieces: number): string[] {
  let state = seed >>> 0;
  const next = () => {
    // mulberry32
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const n = Math.floor(next() * maxPieces);
    let s = "";
    for (let j = 0; j < n; j += 1) s += PIECES[Math.floor(next() * PIECES.length)]!;
    out.push(s);
  }
  return out;
}

const CASES = [
  ...generated(20261126, 6000, 24),
  // Hand-written shapes the generator is unlikely to hit.
  '<p style="x" onclick="y" data-a=1 class="k">t</p><script src=x>bad()</script ><STYLE>a{}</style>',
  "<script>a<style>b</style>c</script><script>d",
  "<iframe src=x/><iframe>y</iframe></iframe>",
  "{{widget type=x}}{{block id=1}{{widget}}}{{media url=\"a/b.jpg\"}}{{media url=x{{media url=\"a\"}}",
  "{{media url=&quot;/wysiwyg/a.png&quot;}} {{media  url='b' }} {{media url=c   }}",
  "[vc_row][vc_column]Words[/vc_column][/vc_row][gallery ids=\"1,2\"][product_page id=3][productsx]",
  "<a  onclick=\"x\"   data-x   style=\"y\"   >",
  "<br/><br /><img src=x />",
];

describe("same matches as the regexes they replaced", () => {
  it("the generated descriptions exercise every pass (a comparison on text nothing matches would prove nothing)", () => {
    const changed = (fn: (s: string) => string) => CASES.filter((c) => fn(c) !== c).length;
    expect(changed(oldCleanDescription)).toBeGreaterThan(500);
    expect(changed(oldStripUnsafeMarkup)).toBeGreaterThan(500);
    expect(changed(oldStripShortcodes)).toBeGreaterThan(400);
    expect(changed((c) => oldCleanMarkup(c, null, new Map()).markup)).toBeGreaterThan(400);
    expect(changed((c) => oldCleanMarkup(c, null, new Map()).shortcodes)).toBeGreaterThan(50);
    // {{media url}} rewritten: the text differs with a media address and without.
    expect(CASES.filter((c) => oldCleanMarkup(c, "https://m", new Map()).shortcodes !== oldCleanMarkup(c, null, new Map()).shortcodes).length).toBeGreaterThan(20);
  });

  it("cleanDescription (BigCommerce)", () => {
    for (const html of CASES) expect(cleanDescription(html), JSON.stringify(html)).toBe(oldCleanDescription(html));
  });

  it("stripUnsafeMarkup and stripShortcodes (WooCommerce)", () => {
    for (const html of CASES) {
      expect(stripUnsafeMarkup(html), JSON.stringify(html)).toBe(oldStripUnsafeMarkup(html));
      expect(stripShortcodes(html), JSON.stringify(html)).toBe(oldStripShortcodes(html));
    }
  });

  it("cleanMarkup (Magento), with and without a media address, counts included", () => {
    for (const root of [null, "https://shop.example/media"]) {
      for (const html of CASES) {
        const now = new Map<string, Count>();
        const before = new Map<string, Count>();
        expect(cleanMarkup(html, root, now), JSON.stringify(html)).toEqual(oldCleanMarkup(html, root, before));
        expect([...now.values()], JSON.stringify(html)).toEqual([...before.values()]);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Time.

/** Descriptions the old forms took quadratic (or worse) time on. */
const HOSTILE: Readonly<Record<string, (n: number) => string>> = {
  "unclosed <script>": (n) => "<script>x".repeat(n / 9),
  "unclosed <style>": (n) => "<style>x".repeat(n / 8),
  "unclosed <iframe>": (n) => "<iframe>x".repeat(n / 9),
  "<script with no >": (n) => "<script ".repeat(n / 8),
  "</script with no >": (n) => "</script".repeat(n / 8),
  "<a with no >": (n) => "<a".repeat(n / 2),
  "<a  with no >": (n) => "<a ".repeat(n / 3),
  "a tag of spaces": (n) => `<a${" ".repeat(n)}>`,
  "a tag of spaces and tabs": (n) => `<a${" \t".repeat(n / 2)}x>`,
  "unclosed [vc_row": (n) => "[vc_row ".repeat(n / 8),
  "unclosed [gallery": (n) => "[gallery".repeat(n / 8),
  "unclosed {{widget": (n) => "{{widget ".repeat(n / 9),
  "{{widget with one }": (n) => `${"{{widget ".repeat(n / 9)}}x`,
  "unclosed {{media url=": (n) => "{{media url=".repeat(n / 12),
  "unclosed <img src=\"": (n) => '<img src="'.repeat(n / 10),
};

const SIZE = 400_000;
/** The old forms took seconds to minutes at this size; the linear ones take milliseconds. */
const BUDGET_MS = 1_000;

function timed(fn: () => unknown): number {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
}

describe("time in line with the description's length", () => {
  for (const [name, make] of Object.entries(HOSTILE)) {
    it(`${name}, ${SIZE / 1000} KB`, () => {
      const html = make(SIZE);
      expect(timed(() => cleanDescription(html))).toBeLessThan(BUDGET_MS);
      expect(timed(() => stripUnsafeMarkup(html))).toBeLessThan(BUDGET_MS);
      expect(timed(() => stripShortcodes(html))).toBeLessThan(BUDGET_MS);
      expect(timed(() => cleanMarkup(html, "https://shop.example/media", new Map()))).toBeLessThan(BUDGET_MS);
    });
  }
});

const fixture = (path: string) => readFileSync(new URL(`./fixtures/${path}`, import.meta.url), "utf8");

/** A reader's own fixture with its first product's description cells replaced. */
function withDescription(text: string, columns: readonly string[], description: string): ParsedTable {
  const table = parseCsv(text);
  const indexes = columns.map((c) => table.headers.indexOf(c)).filter((i) => i >= 0);
  expect(indexes.length).toBeGreaterThan(0);
  const rows = table.rows.map((r, i) => (i === 0 ? r.map((cell, j) => (indexes.includes(j) ? description : cell)) : r));
  return { ...table, rows };
}

const READERS: readonly { reader: SourceReader; file: string; columns: readonly string[]; settings: Record<string, string> }[] = [
  { reader: magento2Reader, file: "magento/catalog_product_basic.csv", columns: ["description", "short_description"], settings: { weight_unit: "lbs", media_base_url: "https://shop.example/media" } },
  { reader: woocommerceReader, file: "woocommerce/sample-store.csv", columns: ["Description", "Short description"], settings: { vendor: "Sego Ridge" } },
  { reader: bigcommerceReader, file: "bigcommerce/products-2026-11-18.csv", columns: ["Description"], settings: { weight_unit: "lb" } },
];

describe("a whole reader, on a 3.5 MB description (the live repro)", () => {
  for (const { reader, file, columns, settings } of READERS) {
    it(`${reader.platform}: '<script>x' repeated, no closing tag`, () => {
      const table = withDescription(fixture(file), columns, "<script>x".repeat(3_500_000 / 9));
      expect(timed(() => reader.read(table, settings))).toBeLessThan(3 * BUDGET_MS);
    });
  }
});
