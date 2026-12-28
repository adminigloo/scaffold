/**
 * LINEAR-TIME MARKUP PASSES for the readers' description clean-ups.
 *
 * The readers used to strip scripts, tags and directives with patterns such
 * as /<(script|style|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi. A regex engine
 * retries those at every start, and each failed try reads to the end of the
 * cell, so a description of `<script>x` repeated (no closing tag) or `<a`
 * repeated (no `>`) took time growing with the square of its length: a 3.5 MB
 * cell held one CPU for minutes. These passes make the same matches, left to
 * right, but remember where the next `>`, closing tag or `}` is, so no part
 * of the text is read more than a fixed number of times.
 *
 * Each pass names the regex it stands in for; the differential tests in
 * __tests__/markup.test.ts hold every pass to that regex on generated input.
 */

/** The first index of `ch` at or after a position, remembered, for callers whose positions only move forward. */
function nextIndexOf(text: string, ch: string): (from: number) => number {
  let from = 0;
  let at = text.indexOf(ch);
  return (p) => {
    if (at === -1 && p >= from) return -1;
    if (p >= from && p <= at) return at;
    from = p;
    at = text.indexOf(ch, p);
    return at;
  };
}

/** The first match of `pattern` (global) at or after a position, remembered the same way. */
function nextMatch(text: string, pattern: RegExp): (from: number) => { start: number; end: number } | null {
  let from = 0;
  let found: { start: number; end: number } | null | undefined;
  return (p) => {
    if (found !== undefined && p >= from && (found === null || p <= found.start)) return found;
    from = p;
    pattern.lastIndex = p;
    const m = pattern.exec(text);
    found = m ? { start: m.index, end: m.index + m[0].length } : null;
    return found;
  };
}

const ELEMENT_NAME = /^[a-z][a-z0-9-]*$/i;

/**
 * Every `<name …>…</name>` element of the given names removed: the matches of
 * /<(names)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, and with `loneOpen` an opening tag
 * with no closing one as well (`|<(?:names)\b[^>]*\/?>` after it).
 * `onRemove` hears each removal's element name, lower-cased.
 */
export function removeElements(html: string, names: readonly string[], options: { readonly loneOpen?: boolean; readonly onRemove?: (name: string) => void } = {}): string {
  for (const n of names) if (!ELEMENT_NAME.test(n)) throw new Error(`removeElements: not an element name: ${n}`);
  const open = new RegExp(`<(${names.join("|")})\\b`, "gi");
  const gtAt = nextIndexOf(html, ">");
  const closers = new Map(names.map((n) => [n.toLowerCase(), nextMatch(html, new RegExp(`<\\/${n}\\s*>`, "gi"))] as const));
  let out = "";
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = open.exec(html))) {
    const start = m.index;
    const name = m[1]!.toLowerCase();
    const gt = gtAt(open.lastIndex);
    // No `>` after this name: no opening tag, here or later, can end.
    if (gt === -1) break;
    const close = closers.get(name)!(gt + 1);
    const end = close ? close.end : options.loneOpen ? gt + 1 : -1;
    if (end === -1) {
      open.lastIndex = start + 1;
      continue;
    }
    out += html.slice(last, start);
    options.onRemove?.(name);
    last = end;
    open.lastIndex = end;
  }
  return out + html.slice(last);
}

/**
 * Every tag that starts with a match of `start` (global and sticky-free, e.g.
 * /<[a-z]/gi or /<([a-z][a-z0-9]*)\b/gi) and runs to the first `>` after it,
 * replaced by `replace(tag, groups, attrs)`: what `text.replace(start + "[^>]*>")`
 * does, where `attrs` is the `[^>]*` part and `groups` are `start`'s captures.
 */
export function replaceTags(html: string, start: RegExp, replace: (tag: string, groups: readonly (string | undefined)[], attrs: string) => string): string {
  if (!start.global) throw new Error("replaceTags: the start pattern must be global");
  const gtAt = nextIndexOf(html, ">");
  let out = "";
  let last = 0;
  start.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = start.exec(html))) {
    const from = m.index;
    const afterName = start.lastIndex === from ? from + 1 : start.lastIndex;
    const gt = gtAt(afterName);
    if (gt === -1) break;
    out += html.slice(last, from) + replace(html.slice(from, gt + 1), m.slice(1), html.slice(afterName, gt));
    last = gt + 1;
    start.lastIndex = gt + 1;
  }
  start.lastIndex = 0;
  return out + html.slice(last);
}

/**
 * `text.replace(pattern, replace)` for a pattern that, once its opening
 * (`start`, global) has matched, can't run past the first of `stops` after
 * the opening except through it, can't succeed with no stop after it, and
 * whose success at that stop doesn't depend on where it began. So when one
 * try fails, every later try whose opening ends before the same stop fails
 * too, and is skipped; and once no stop is left, nothing later can match.
 * `pattern` is tried sticky at each opening. Used for `{{widget …}}` and
 * `{{media url=…}}` directives.
 */
export function replaceStopped(text: string, start: RegExp, pattern: RegExp, stops: string, replace: (match: string, ...groups: string[]) => string): string {
  if (!start.global || !pattern.sticky) throw new Error("replaceStopped: start must be global and pattern sticky");
  const stopAt = (() => {
    let from = 0;
    let at = -2;
    const find = (p: number) => {
      for (let i = p; i < text.length; i += 1) if (stops.includes(text[i]!)) return i;
      return -1;
    };
    return (p: number) => {
      if (at === -2 || p < from || (at !== -1 && p > at)) {
        from = p;
        at = find(p);
      }
      return at;
    };
  })();
  let failedStop: number | null = null;
  let out = "";
  let last = 0;
  start.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = start.exec(text))) {
    const from = m.index;
    const stop = stopAt(start.lastIndex);
    if (stop === -1) break;
    if (stop === failedStop && start.lastIndex < stop) {
      start.lastIndex = from + 1;
      continue;
    }
    pattern.lastIndex = from;
    const hit = pattern.exec(text);
    if (!hit) {
      failedStop = stop;
      start.lastIndex = from + 1;
      continue;
    }
    out += text.slice(last, from) + replace(hit[0], ...hit.slice(1).map((g) => g ?? ""));
    last = from + hit[0].length;
    start.lastIndex = Math.max(last, from + 1);
  }
  start.lastIndex = 0;
  return out + text.slice(last);
}
