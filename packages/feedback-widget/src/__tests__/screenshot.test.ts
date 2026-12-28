import { describe, expect, it } from "vitest";
import {
  CAPTURE_TIME_LIMIT_MS,
  CaptureAbortedError,
  captureElement,
  captureOverlays,
  captureScreenshot,
  DEFAULT_OVERLAY_SELECTORS,
  isStickyPosition,
  isUsableScreenshot,
  pageBackground,
  stitchOverlays,
} from "../screenshot.js";
import type { ScreenshotData } from "../types.js";

/**
 * These run in the node test environment — no DOM, no canvas — so they pin the
 * contracts that hold WITHOUT a browser: the SSR guards and the no-op paths.
 * The capture and compositing themselves are proven with pixels in a real
 * browser: e2e/ (feedback-capture, feedback-centered-modal,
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

  it("isStickyPosition — the one computed-style check that makes a sticky header a layer", () => {
    // Pixel-level proof that a sticky header/column survives a scrolled
    // capture lives in the e2e specs (feedback-capture-regressions.spec.ts:
    // "a sticky header on a scrolled page is in the shot", "sticky bars
    // inside a scrolled modal stay where the reporter saw them"); this pins
    // the plain contract `collectLayers` is built on, without a browser.
    expect(isStickyPosition("sticky")).toBe(true);
    expect(isStickyPosition("fixed")).toBe(false);
    expect(isStickyPosition("static")).toBe(false);
    expect(isStickyPosition("relative")).toBe(false);
  });

  it("CaptureAbortedError carries a sensible default message and name", () => {
    const error = new CaptureAbortedError();
    expect(error.name).toBe("CaptureAbortedError");
    expect(error).toBeInstanceOf(Error);
    expect(error.message.length).toBeGreaterThan(0);
  });

  it("CAPTURE_TIME_LIMIT_MS is a real, finite budget", () => {
    expect(CAPTURE_TIME_LIMIT_MS).toBe(12_000);
  });

  it("captureElement returns null (not an abort) for an aborted signal when there is no window at all (SSR / node)", async () => {
    // The SSR guard wins here — there is no window to abort against. The
    // browser-environment "abort beats everything else" behaviour (a cancel
    // must stop the whole report, not just this one layer) is proven in
    // screenshot-capture.test.ts, where `window` is real.
    const controller = new AbortController();
    controller.abort();
    await expect(captureElement({} as Element, { signal: controller.signal })).resolves.toBeNull();
  });

  it("captureOverlays still takes the SSR no-op path even with an aborted signal (no document to abort against)", async () => {
    // The SSR guard (`return []`) runs before the abort check, so a signal
    // aborted before the call makes no difference here; the browser-
    // environment abort behaviour is proven in screenshot-capture.test.ts.
    const controller = new AbortController();
    controller.abort();
    await expect(captureOverlays(DEFAULT_OVERLAY_SELECTORS, { signal: controller.signal })).resolves.toEqual([]);
  });

  it("captureScreenshot throws outside a browser (SSR / node)", async () => {
    await expect(captureScreenshot()).rejects.toThrow(/browser/);
  });

  it("pageBackground falls back to white without a document (SSR / node)", () => {
    // Pins the fix from a sibling project (its FB-2026-001): the
    // capture's canvas color must match what the page actually painted, not
    // a hardcoded white — a dark page captured onto a white canvas showed
    // dark cards floating on white. The paint logic itself (reading
    // getComputedStyle on body/documentElement) needs a real DOM, pinned in
    // e2e; this only pins the no-document guard.
    expect(pageBackground()).toBe("#ffffff");
  });
});
