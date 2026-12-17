import { describe, expect, it } from "vitest";
import { CSS_TEXT } from "../styles.js";

/**
 * QA 2026-12-16, at 390px wide: the floating Feedback button covered page
 * content. On phones it takes a smaller footprint and keeps clear of the home
 * indicator; wider screens keep the button they had.
 */
describe("the floating button on phones", () => {
  it("shrinks and sits above the safe area under the phone width only", () => {
    const base = CSS_TEXT.slice(CSS_TEXT.indexOf(".aif-fab {"));
    expect(base.slice(0, base.indexOf("}"))).toContain("right: 20px; bottom: 20px;");
    const phone = CSS_TEXT.indexOf("@media (max-width: 480px)");
    expect(phone).toBeGreaterThan(-1);
    const block = CSS_TEXT.slice(phone, CSS_TEXT.indexOf("\n}", phone));
    expect(block).toContain(".aif-fab { right: 12px; bottom: calc(12px + env(safe-area-inset-bottom, 0px)); padding: 8px 12px; font-size: 12px; }");
  });
});
