import { describe, expect, it } from "vitest";
import { ASSISTANT_WIDGET_CSS } from "../styles.js";

/**
 * THE CARD'S BOOKING SLOT IS THE APP'S, read from the stylesheet. What the
 * app draws with `renderBooking` (`.aia-card-book`: @adminigloo/booking-widget's
 * <QuickBook>, say) brings its own styles at one class each, the same weight
 * as the panel's resets. Before 0.5 those resets reached into the slot, so
 * whichever sheet the page loaded last decided the card's look (the kit's
 * e2e, site-assistant-booking.spec.ts, measures it in Chromium with the
 * sheets in both orders). Now every rule that reaches elements by tag from
 * an element the slot sits inside stops at the slot.
 *
 * Two rules still reach in, on purpose: `box-sizing: border-box` on every
 * element and `[tabindex="-1"]:focus { outline: none }`, which say what the
 * booking sheet's own say, so their order can't matter.
 */

/** The classes on the slot and on every element it sits inside, from the launcher's frame down. */
const AROUND_THE_SLOT = ["aia-root", "aia-chat", "aia-public", "aia-pub-frame", "aia-thread", "aia-msg", "aia-assistant", "aia-card-times", "aia-card-booking", "aia-card-book"];
const GUARD = ":not(:where(.aia-card-book *))";
const TAG = /(?:^|[\s>+~(,])(?:h[1-6]|p|ul|ol|li|dl|dt|dd|fieldset|legend|button|input|select|textarea|a|label|span|div|svg|time|form|section|nav|table)(?=$|[\s>+~),:.[])/;

/** Every selector in the sheet, split at top-level commas, outside and inside @media blocks. */
function selectors(css: string): string[] {
  const out: string[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const match of text.matchAll(/([^{}@;]+)\{[^{}]*\}/g)) {
    const list = match[1]!.trim();
    let depth = 0;
    let from = 0;
    for (let i = 0; i < list.length; i += 1) {
      const c = list[i];
      if (c === "(") depth += 1;
      else if (c === ")") depth -= 1;
      else if (c === "," && depth === 0) {
        out.push(list.slice(from, i).trim());
        from = i + 1;
      }
    }
    out.push(list.slice(from).trim());
  }
  return out.filter(Boolean);
}

/** Does `selector` reach elements by tag from inside one of the slot's ancestors? */
function reachesByTag(selector: string): boolean {
  const bare = selector.split(GUARD).join("").replace(/\[[^\]]*\]/g, "[]");
  const at = AROUND_THE_SLOT.map((name) => bare.search(new RegExp(String.raw`\.${name}(?![\w-])`))).filter((i) => i >= 0);
  if (at.length === 0) return false;
  const after = bare.slice(Math.min(...at));
  // A descendant (or sibling) step after the ancestor, to a tag.
  return TAG.test(after.replace(/^\.[\w-]+(?:\.[\w-]+|\[\])*/, ""));
}

describe("the card's booking slot", () => {
  const all = selectors(ASSISTANT_WIDGET_CSS);

  it("the parser finds the panel's resets", () => {
    expect(all.some((s) => s.startsWith(".aia-root :where(button, input, select, textarea)"))).toBe(true);
    expect(all.filter(reachesByTag).length).toBeGreaterThanOrEqual(7);
  });

  it("no rule reaches into it by tag: the resets, the answer's paragraphs and the card's own list all stop at it", () => {
    for (const selector of all.filter(reachesByTag)) expect(selector, selector).toContain(GUARD);
  });

  it("the guard weighs nothing: each rule is as specific as before, so the panel's own elements look as they did", () => {
    // :not() is as specific as its argument, and :where() is zero.
    expect(GUARD.startsWith(":not(:where(")).toBe(true);
    expect(ASSISTANT_WIDGET_CSS).toContain(`.aia-root :where(button, input, select, textarea)${GUARD} { font: inherit; color: inherit; letter-spacing: inherit; }`);
    expect(ASSISTANT_WIDGET_CSS).toContain(`.aia-root :where(h2, h3, h4, p, ul, ol, fieldset, legend)${GUARD} { margin: 0; padding: 0; }`);
    expect(ASSISTANT_WIDGET_CSS).toContain(`.aia-card-times ul${GUARD} { list-style: none; display: grid; gap: 4px; }`);
  });
});
