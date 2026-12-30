import { describe, expect, it } from "vitest";
import { ASSISTANT_WIDGET_CSS } from "../styles.js";

/**
 * UNDER prefers-reduced-motion NOTHING MOVES, read from the stylesheet: every
 * rule that gives an element an animation is undone by a reduced-motion rule
 * for the same selector that comes AFTER it. Before 0.5 the launcher's frame
 * was undone by a rule placed before its own animation, which then won (same
 * specificity, later in the sheet), so the chat still rose into view; the
 * kit's e2e (site-assistant-booking.spec.ts) caught it in a browser.
 */

/** Each top-level rule's selectors and body, with where it starts, outside and inside reduced-motion blocks. */
function rules(css: string): Array<{ selectors: string[]; body: string; at: number; reduced: boolean }> {
  const found: Array<{ selectors: string[]; body: string; at: number; reduced: boolean }> = [];
  const block = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g;
  const reducedSpans: Array<[number, number]> = [];
  for (const match of css.matchAll(block)) {
    reducedSpans.push([match.index!, match.index! + match[0].length]);
    for (const inner of match[1]!.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      found.push({ selectors: inner[1]!.split(",").map((s) => s.trim()), body: inner[2]!, at: match.index!, reduced: true });
    }
  }
  for (const match of css.matchAll(/(^|\})\s*([^{}@]+)\{([^{}]*)\}/g)) {
    const at = match.index! + match[1]!.length;
    if (reducedSpans.some(([from, to]) => at >= from && at < to)) continue;
    found.push({ selectors: match[2]!.split(",").map((s) => s.trim()), body: match[3]!, at, reduced: false });
  }
  return found;
}

describe("reduced motion, in the stylesheet's own order", () => {
  it("every animated selector is set to `animation: none` by a reduced-motion rule after it", () => {
    const all = rules(ASSISTANT_WIDGET_CSS.replace(/\/\*[\s\S]*?\*\//g, ""));
    const animated = all.filter((rule) => !rule.reduced && /(?:^|;)\s*animation\s*:\s*(?!none)/.test(rule.body));
    expect(animated.length).toBeGreaterThan(0);
    for (const rule of animated) {
      for (const selector of rule.selectors) {
        const undone = all.some((other) => other.reduced && other.at > rule.at && other.selectors.includes(selector) && /animation\s*:\s*none/.test(other.body));
        expect(undone, `${selector} still animates under prefers-reduced-motion`).toBe(true);
      }
    }
  });
});
