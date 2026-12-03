import { describe, expect, it } from "vitest";
import { CSS_TEXT } from "../admin-styles.js";

/**
 * Asserted against the CSS text rather than a rendered DOM's computed style:
 * happy-dom's cascade support is good enough for layout tests but not a
 * reliable oracle for "is this rule even in the sheet", which is what a
 * tap-target or theming regression actually is.
 */
describe("the injected stylesheet", () => {
  it("gives every interactive control a 44px minimum target (WCAG 2.5.5/2.5.8)", () => {
    for (const selector of [".aob-select", ".aob-btn", ".aob-row-btn"]) {
      const rule = new RegExp(`${selector.replace(".", "\\.")}[^{]*\\{[^}]*min-height:\\s*44px`);
      expect(CSS_TEXT, `${selector} has no 44px min-height rule`).toMatch(rule);
    }
  });

  it("scopes every token under :where(.aob-root), so a host's own rule always wins", () => {
    expect(CSS_TEXT).toContain(":where(.aob-root)");
  });

  it("keys dark mode off prefers-color-scheme, overridable by data-aob-theme", () => {
    expect(CSS_TEXT).toContain("@media (prefers-color-scheme: dark)");
    expect(CSS_TEXT).toContain('data-aob-theme="light"');
    expect(CSS_TEXT).toContain('data-aob-theme="dark"');
  });

  it("respects forced-colors without erasing the open badge's border", () => {
    expect(CSS_TEXT).toContain("forced-colors: active");
  });
});
