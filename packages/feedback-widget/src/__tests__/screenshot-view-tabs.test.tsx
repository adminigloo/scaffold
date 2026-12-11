// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { ScreenshotViewTabs, screenshotViewHint, wholePageTabLabel } from "../ScreenshotViewTabs.js";
import type { WholePageState } from "../FeedbackContext.js";
import type { ScreenshotView } from "../types.js";

/**
 * 0.7.0: "Visible screen" (the default) and "Whole page" above the picture.
 * The whole page is taken once the window is open, so its tab says what it's
 * doing until it can be picked, and the line under the tabs says why not.
 */

const SHOT = { dataUrl: "data:image/jpeg;base64,AAAA", width: 10, height: 40, capturedAt: 0 };
const READY: WholePageState = { status: "ready", screenshot: { ...SHOT, label: null } };

let root: Root | undefined;
let container: HTMLElement | undefined;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove();
  root = undefined;
});

describe("the words", () => {
  it("the tab says it is taking the whole page, then just Whole page", () => {
    expect(wholePageTabLabel({ status: "capturing" })).toBe("Taking the whole page…");
    for (const state of [READY, { status: "unavailable" }, { status: "failed", reason: "error" }, { status: "idle" }] as WholePageState[]) {
      expect(wholePageTabLabel(state)).toBe("Whole page");
    }
  });

  it("the line under the tabs says what the picture is, and why the whole page can't be picked", () => {
    expect(screenshotViewHint("screen", { status: "capturing" })).toBe("Exactly what was on your screen.");
    expect(screenshotViewHint("screen", READY)).toBe("Exactly what was on your screen. Only the picture you pick is sent.");
    expect(screenshotViewHint("screen", { status: "unavailable" })).toBe(
      "Exactly what was on your screen. This page fits on the screen, so there's no bigger picture.",
    );
    expect(screenshotViewHint("screen", { status: "failed", reason: "slow" })).toBe(
      "Exactly what was on your screen. The whole page took too long to capture.",
    );
    expect(screenshotViewHint("screen", { status: "failed", reason: "error" })).toBe(
      "Exactly what was on your screen. The whole page couldn't be captured.",
    );
    expect(screenshotViewHint("page", READY)).toBe(
      "The whole page, including what's scrolled out of view. Only the picture you pick is sent.",
    );
    expect(screenshotViewHint("page", { status: "ready", screenshot: { ...SHOT, label: "Balance Sheet" } })).toBe(
      "All of Balance Sheet, including what's scrolled out of view. Only the picture you pick is sent.",
    );
  });
});

async function render(wholePage: WholePageState): Promise<{ picked: ScreenshotView[] }> {
  const picked: ScreenshotView[] = [];
  function Host() {
    const [view, setView] = useState<ScreenshotView>("screen");
    return (
      <ScreenshotViewTabs
        view={view}
        onViewChange={(next) => {
          picked.push(next);
          setView(next);
        }}
        wholePage={wholePage}
        idBase="t"
      />
    );
  }
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(<Host />));
  return { picked };
}

const tabs = () => [...container!.querySelectorAll<HTMLButtonElement>("[role=tab]")];

describe("the tabs", () => {
  it("while the whole page is taken: Visible screen picked, Whole page waits and says so", async () => {
    await render({ status: "capturing" });
    const [screen, page] = tabs();
    expect(screen!.getAttribute("aria-selected")).toBe("true");
    expect(page!.disabled).toBe(true);
    expect(page!.textContent).toBe("Taking the whole page…");
    expect(page!.getAttribute("aria-controls")).toBe("t-panel");
    expect(container!.querySelector("[role=tablist]")!.getAttribute("aria-label")).toBe("Picture to send");
  });

  it("once it's ready: a click picks it, and the arrow keys move between the two", async () => {
    const { picked } = await render(READY);
    const [screen, page] = tabs();
    expect(page!.disabled).toBe(false);
    await act(async () => page!.click());
    expect(picked).toEqual(["page"]);
    expect(tabs()[1]!.getAttribute("aria-selected")).toBe("true");
    // Roving focus: only the picked tab is in the tab order.
    expect([tabs()[0]!.tabIndex, tabs()[1]!.tabIndex]).toEqual([-1, 0]);
    await act(async () => {
      container!.querySelector("[role=tablist]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(picked).toEqual(["page", "screen"]);
    expect(document.activeElement).toBe(screen);
  });

  it("the arrow keys never pick a whole page that isn't there", async () => {
    const { picked } = await render({ status: "unavailable" });
    await act(async () => {
      container!.querySelector("[role=tablist]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(picked).toEqual([]);
    expect(container!.querySelector(".aif-tab-hint")!.textContent).toContain("This page fits on the screen");
  });
});
