// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnnotationStage } from "../AnnotationStage.js";
import type { ScreenshotData } from "../types.js";

/**
 * The annotation stage reports the reporter's marks to the form, so closing
 * mid-annotation asks "Discard this feedback?" (ported from Ask Lou,
 * cb11e5b6): each mark is reported once drawn (Ask Lou's canvas was one
 * behind, so the first mark went unreported), and a shape still being dragged
 * out or a typed-in text label counts too.
 *
 * happy-dom has no canvas 2D context and no layout, so the draw layer's box
 * is given a size here; the stage must still record the drag without its
 * live preview.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SHOT: ScreenshotData = { dataUrl: `data:image/jpeg;base64,${"A".repeat(200)}`, width: 400, height: 300, capturedAt: 0 };

let root: Root | undefined;
let container: HTMLElement | undefined;

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    right: 400,
    bottom: 300,
    width: 400,
    height: 300,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.restoreAllMocks();
});

async function mountStage(onMarksChange: (hasMarks: boolean) => void): Promise<HTMLElement> {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<AnnotationStage screenshot={SHOT} onDone={() => undefined} onSkip={() => undefined} onMarksChange={onMarksChange} />);
  });
  return container;
}

function drawLayer(): HTMLCanvasElement {
  return container!.querySelector("canvas.aif-draw-layer")!;
}

async function pointer(type: "pointerdown" | "pointermove" | "pointerup", x: number, y: number): Promise<void> {
  await act(async () => {
    drawLayer().dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1 }));
  });
}

async function press(label: string): Promise<void> {
  const button = container!.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!button) throw new Error(`no button ${label}`);
  await act(async () => button.click());
}

const last = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.at(-1)?.[0];

describe("AnnotationStage reports the reporter's marks", () => {
  it("reports the FIRST mark as soon as it is drawn, then undo, redo and clear", async () => {
    const onMarks = vi.fn();
    await mountStage(onMarks);
    expect(last(onMarks)).toBe(false);

    await pointer("pointerdown", 20, 20);
    await pointer("pointermove", 120, 90);
    await pointer("pointerup", 120, 90);
    expect(last(onMarks)).toBe(true);

    await press("Undo");
    expect(last(onMarks)).toBe(false);
    await press("Redo");
    expect(last(onMarks)).toBe(true);
    await press("Clear all annotations");
    expect(last(onMarks)).toBe(false);
  });

  it("counts a shape still being dragged out, and lets it go if it comes to nothing", async () => {
    const onMarks = vi.fn();
    await mountStage(onMarks);
    await pointer("pointerdown", 20, 20);
    await pointer("pointermove", 90, 70);
    expect(last(onMarks)).toBe(true); // not yet committed, but it is work in progress

    // A twitch (under the size threshold) is not a mark.
    await pointer("pointerup", 90, 70);
    expect(last(onMarks)).toBe(true); // the drag became a real rectangle
    await press("Undo");
    await pointer("pointerdown", 20, 20);
    await pointer("pointerup", 21, 21);
    expect(last(onMarks)).toBe(false);
  });

  it("counts a text label with something typed in it; Escape cancels just that label", async () => {
    const onMarks = vi.fn();
    await mountStage(onMarks);
    await press("Text");
    await pointer("pointerdown", 50, 50);
    const input = container!.querySelector<HTMLInputElement>("input.aif-text-input")!;
    expect(input).not.toBeNull();
    expect(last(onMarks)).toBe(false); // an empty box is nothing to lose

    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setValue.call(input, "Wrong total");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(last(onMarks)).toBe(true);

    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => {
      input.dispatchEvent(escape);
    });
    expect(container!.querySelector("input.aif-text-input")).toBeNull();
    expect(last(onMarks)).toBe(false);
  });

  it("keeps a typed label when the Text tool places another (it was thrown away without asking)", async () => {
    const onMarks = vi.fn();
    await mountStage(onMarks);
    await press("Text");
    await pointer("pointerdown", 50, 50);
    const input = container!.querySelector<HTMLInputElement>("input.aif-text-input")!;
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setValue.call(input, "Wrong total");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    // Somewhere else, for a second label: no blur happens (the drawing layer moves no focus).
    await pointer("pointerup", 50, 50);
    await pointer("pointerdown", 200, 150);
    const next = container!.querySelector<HTMLInputElement>("input.aif-text-input")!;
    expect(next.value).toBe("");
    // The first label is kept as a mark: there is work to lose.
    expect(last(onMarks)).toBe(true);

    // Exactly one mark was made of it: one Undo leaves nothing (the new box is empty).
    await act(async () => next.blur());
    await press("Undo");
    expect(last(onMarks)).toBe(false);
    await press("Redo");
    expect(last(onMarks)).toBe(true);
  });
});
