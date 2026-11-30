import { describe, expect, it } from "vitest";
import {
  captureElement,
  captureOverlays,
  captureScreenshot,
  DEFAULT_OVERLAY_SELECTORS,
  isUsableScreenshot,
  pageBackground,
  stitchOverlays,
} from "../screenshot.js";
import type { ScreenshotData } from "../types.js";

/**
 * These run in the node test environment — no DOM, no canvas — so they pin the
 * contracts that hold WITHOUT a browser: the SSR guards and the no-op paths.
 * The capture and compositing themselves are proven with pixels in a real
 * browser: scaffold/e2e (feedback-capture, feedback-centered-modal,
 * feedback-layers, feedback-over-radix specs).
 */

const main: ScreenshotData = {
  dataUrl: "data:image/jpeg;base64,AAAA",
  width: 100,
  height: 100,
  capturedAt: 0,
};

describe("screenshot capture contracts", () => {
  it("defaults to catching accessible dialogs and the opt-in attribute", () => {
    expect(DEFAULT_OVERLAY_SELECTORS).toContain('[role="dialog"]');
    expect(DEFAULT_OVERLAY_SELECTORS).toContain('[role="alertdialog"]');
    expect(DEFAULT_OVERLAY_SELECTORS).toContain("[data-feedback-overlay]");
  });

  it("captureOverlays is a no-op without a document (SSR / node)", async () => {
    await expect(captureOverlays()).resolves.toEqual([]);
  });

  it("captureElement returns null without a window (SSR / node)", async () => {
    await expect(captureElement({} as HTMLElement)).resolves.toBeNull();
  });

  it("stitchOverlays returns the page screenshot unchanged when there is nothing to stitch", async () => {
    await expect(stitchOverlays(main, [])).resolves.toBe(main);
  });

  it("stitchOverlays does not throw or hang when overlays exist but no DOM does", async () => {
    // In node there is no document to build a canvas with; the function must
    // degrade to the page screenshot rather than crash on `new Image()`.
    const shot = await stitchOverlays(main, [
      {
        dataUrl: main.dataUrl,
        width: 10,
        height: 10,
        rect: { left: 0, top: 0, width: 10, height: 10 },
        fill: null,
        backdropColor: null,
        isBackdrop: false,
        isModal: true,
        alpha: 1,
        element: {} as Element,
      },
    ]);
    expect(shot).toBe(main);
  });

  it("the Ask Lou chat marker is still an opt-in overlay", () => {
    expect(DEFAULT_OVERLAY_SELECTORS).toContain("[data-chat-panel]");
  });

  it("isUsableScreenshot rejects empty, short, and non-image payloads", () => {
    expect(isUsableScreenshot(undefined)).toBe(false);
    expect(isUsableScreenshot("")).toBe(false);
    expect(isUsableScreenshot("data:image/jpeg;base64,short")).toBe(false);
    expect(isUsableScreenshot(`data:image/jpeg;base64,${"A".repeat(200)}`)).toBe(true);
    expect(isUsableScreenshot(`${"A".repeat(200)}`)).toBe(false);
  });

  it("captureScreenshot throws outside a browser (SSR / node)", async () => {
    await expect(captureScreenshot()).rejects.toThrow(/browser/);
  });

  it("pageBackground falls back to white without a document (SSR / node)", () => {
    // Pins the fix from the sibling project (Riddler Go, FB-2026-001): the
    // capture's canvas color must match what the page actually painted, not
    // a hardcoded white — a dark page captured onto a white canvas showed
    // dark cards floating on white. The paint logic itself (reading
    // getComputedStyle on body/documentElement) needs a real DOM, pinned in
    // scaffold/e2e; this only pins the no-document guard.
    expect(pageBackground()).toBe("#ffffff");
  });
});
