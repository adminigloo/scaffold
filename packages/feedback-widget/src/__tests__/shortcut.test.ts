import { describe, expect, it } from "vitest";
import { isFeedbackShortcut } from "../FeedbackContext.js";

/**
 * Pure predicate, no DOM required — see the contract note on
 * `isFeedbackShortcut` in FeedbackContext.tsx.
 */
describe("isFeedbackShortcut", () => {
  it("matches Ctrl+Shift+B", () => {
    expect(isFeedbackShortcut({ ctrlKey: true, metaKey: false, shiftKey: true, key: "b" })).toBe(true);
  });

  it("matches Cmd+Shift+B (macOS, metaKey instead of ctrlKey)", () => {
    expect(isFeedbackShortcut({ ctrlKey: false, metaKey: true, shiftKey: true, key: "B" })).toBe(true);
  });

  it("matches Print Screen alone, with no modifiers", () => {
    expect(isFeedbackShortcut({ ctrlKey: false, metaKey: false, shiftKey: false, key: "PrintScreen" })).toBe(true);
  });

  it("does not match Shift+B with no Ctrl or Cmd", () => {
    expect(isFeedbackShortcut({ ctrlKey: false, metaKey: false, shiftKey: true, key: "b" })).toBe(false);
  });

  it("does not match Ctrl+B with no Shift", () => {
    expect(isFeedbackShortcut({ ctrlKey: true, metaKey: false, shiftKey: false, key: "b" })).toBe(false);
  });

  it("does not match an unrelated key", () => {
    expect(isFeedbackShortcut({ ctrlKey: true, metaKey: false, shiftKey: true, key: "a" })).toBe(false);
  });
});
