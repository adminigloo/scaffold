// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  applyCheckedFix,
  applySelectFix,
  captureElement,
  captureOverlays,
  captureScreenshot,
  CaptureAbortedError,
} from "../screenshot.js";

/**
 * The parts of capture that need a real `window`/`document` to exercise at
 * all (the abort checks, and the `<select>` fix), but not a real canvas —
 * happy-dom's `getContext("2d")` is a no-op, so every case here returns or
 * throws BEFORE `domToCanvas` would ever be called. Pixel-level capture
 * itself stays the e2e specs' job (see screenshot.test.ts's header note).
 */

describe("abort checks run before any cloning, in a real window", () => {
  it("captureScreenshot throws CaptureAbortedError for an already-aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(captureScreenshot({ signal: controller.signal })).rejects.toBeInstanceOf(CaptureAbortedError);
  });

  it("captureElement throws CaptureAbortedError for an already-aborted signal, never degrading it to null", async () => {
    const controller = new AbortController();
    controller.abort();
    const el = document.createElement("div");
    await expect(captureElement(el, { signal: controller.signal })).rejects.toBeInstanceOf(CaptureAbortedError);
  });

  it("captureOverlays throws CaptureAbortedError for an already-aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(captureOverlays(undefined, { signal: controller.signal })).rejects.toBeInstanceOf(
      CaptureAbortedError,
    );
  });
});

describe("applySelectFix — the <select> fix", () => {
  /** A `<select>` as `modern-screenshot`'s clone step hands it to us: its
   *  children already cloned, and its `value` CONTENT ATTRIBUTE already set
   *  to the live element's `.value` by the library's own `It()` (the same
   *  attribute an `<input>`/`<textarea>` render from — a `<select>` has no
   *  such attribute, so it does nothing on its own). */
  function cloneOf(options: string[], chosenValue: string | null): HTMLSelectElement {
    const select = document.createElement("select");
    for (const value of options) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      select.appendChild(option);
    }
    if (chosenValue !== null) select.setAttribute("value", chosenValue);
    return select;
  }

  it("selects the option matching the clone's value attribute, not the markup's default (first) option", () => {
    const clone = cloneOf(["january", "february", "december"], "december");
    applySelectFix(clone);
    expect(clone.options[0]!.selected).toBe(false);
    expect(clone.options[1]!.selected).toBe(false);
    expect(clone.options[2]!.selected).toBe(true);
  });

  it("marks the choice in the MARKUP: the copy is serialized into an SVG image, and a property alone never reaches it", () => {
    // Setting only `option.selected` passed the test above and still drew the
    // first option in a real browser (e2e feedback-capture-cancel-discard).
    const clone = cloneOf(["january", "february", "december"], "december");
    clone.options[0]!.setAttribute("selected", "");
    applySelectFix(clone);
    const markup = new XMLSerializer().serializeToString(clone);
    expect(clone.options[2]!.hasAttribute("selected")).toBe(true);
    expect(clone.options[0]!.hasAttribute("selected")).toBe(false);
    expect(markup).toMatch(/<option[^>]*value="december"[^>]*selected|<option[^>]*selected[^>]*value="december"/);
  });

  it("does nothing when there is no value attribute at all (nothing for the library to have copied)", () => {
    const clone = cloneOf(["a", "b"], null);
    clone.options[0]!.selected = true;
    applySelectFix(clone);
    expect(clone.options[0]!.selected).toBe(true);
    expect(clone.options[1]!.selected).toBe(false);
  });

  it("ignores every other element — including a plain input, which the library already renders correctly from its own value attribute", () => {
    const input = document.createElement("input");
    input.setAttribute("value", "untouched");
    expect(() => applySelectFix(input)).not.toThrow();
    expect(input.getAttribute("value")).toBe("untouched");
  });

  it("selects only the FIRST option matching the value, when two share it (same as native <select> markup)", () => {
    const clone = cloneOf(["x", "x", "y"], "x");
    applySelectFix(clone);
    expect(clone.options[0]!.selected).toBe(true);
    expect(clone.options[1]!.selected).toBe(false);
    expect(clone.options[2]!.selected).toBe(false);
  });
});

describe("applyCheckedFix — a ticked checkbox or moved radio shows as it is now", () => {
  /*
   * A real browser's cloneNode copies an <input>'s live checkedness (the HTML
   * spec's cloning steps), and modern-screenshot clones with cloneNode, so the
   * clone this receives already knows the state; happy-dom does not copy it,
   * so these clones are given it directly. The real-browser path is proved in
   * e2e/tests/feedback-capture-cancel-discard.spec.ts.
   */
  function cloneOf(type: "checkbox" | "radio", markupChecked: boolean, nowChecked: boolean): HTMLInputElement {
    const input = document.createElement("input");
    input.setAttribute("type", type);
    if (markupChecked) input.setAttribute("checked", "");
    input.checked = nowChecked; // the dirty state, as the person left it
    return input;
  }

  it("writes a box the reporter ticked into the clone's markup", () => {
    const clone = cloneOf("checkbox", false, true);
    applyCheckedFix(clone);
    expect(clone.hasAttribute("checked")).toBe(true);
    expect(new XMLSerializer().serializeToString(clone)).toMatch(/checked/);
  });

  it("takes the attribute OFF a box the page loaded ticked and the reporter unticked", () => {
    const clone = cloneOf("checkbox", true, false);
    applyCheckedFix(clone);
    expect(clone.hasAttribute("checked")).toBe(false);
    expect(new XMLSerializer().serializeToString(clone)).not.toMatch(/checked/);
  });

  it("follows a radio group to the option chosen now", () => {
    const clones = [cloneOf("radio", true, false), cloneOf("radio", false, true)];
    clones.forEach(applyCheckedFix);
    expect(clones.map((radio) => radio.hasAttribute("checked"))).toEqual([false, true]);
  });

  it("ignores everything that is not a checkbox or radio", () => {
    const text = document.createElement("input");
    text.setAttribute("value", "untouched");
    applyCheckedFix(text);
    expect(text.hasAttribute("checked")).toBe(false);
    expect(() => applyCheckedFix(document.createTextNode("x"))).not.toThrow();
  });
});
