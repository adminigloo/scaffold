// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { useSessionRecorder, type UseSessionRecorderReturn } from "../useSessionRecorder.js";

/**
 * The click trail's capture-phase registration (Ask Lou, cb11e5b6): clicks
 * inside the widget are never recorded as page clicks, and — the actual bug —
 * the listener really comes OFF on cleanup, which only happens if `remove`
 * passes the same `{ capture: true }` the `add` used.
 */

let root: Root | undefined;
let container: HTMLElement | undefined;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

/** Mounts the hook via a tiny host component, exposing its latest return value. */
async function mountRecorder(): Promise<UseSessionRecorderReturn> {
  container = document.createElement("div");
  document.body.appendChild(container);
  let latest!: UseSessionRecorderReturn;
  function Host() {
    latest = useSessionRecorder();
    return null;
  }
  root = createRoot(container);
  await act(async () => {
    root!.render(<Host />);
  });
  return latest;
}

function clickOn(el: Element): void {
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

describe("useSessionRecorder's click trail", () => {
  it("records a click outside the widget", async () => {
    const recorder = await mountRecorder();
    const button = document.createElement("button");
    button.textContent = "Save";
    document.body.appendChild(button);

    await act(async () => clickOn(button));

    expect(recorder.getEvents()).toHaveLength(1);
    expect(recorder.getEvents()[0]?.type).toBe("click");
    button.remove();
  });

  it("never records a click inside [data-aif-modal] — the feedback window's own UI", async () => {
    const recorder = await mountRecorder();
    const modal = document.createElement("div");
    modal.setAttribute("data-aif-modal", "");
    const button = document.createElement("button");
    button.textContent = "Skip annotation";
    modal.appendChild(button);
    document.body.appendChild(modal);

    await act(async () => clickOn(button));

    expect(recorder.getEvents()).toHaveLength(0);
    modal.remove();
  });

  it("still excludes a modal click even when a bubble-phase handler unmounts the target first — the exact ask-lou regression", async () => {
    // The bug this guards: in the BUBBLE phase, React's own onClick can run
    // before a bubble-registered recorder listener and unmount the clicked
    // element (a step change, a closed dropdown) — so `target.closest(...)`
    // finds nothing any more, and the click lands in the trail as if it were
    // a page click. The fix is the CAPTURE phase, which runs first, while the
    // target is still attached and still inside [data-aif-modal].
    const recorder = await mountRecorder();
    const modal = document.createElement("div");
    modal.setAttribute("data-aif-modal", "");
    const button = document.createElement("button");
    button.textContent = "Next";
    // A bubble-phase listener on the button itself, unmounting it — standing
    // in for React's own bubble-phase onClick advancing a step.
    button.addEventListener("click", () => button.remove());
    modal.appendChild(button);
    document.body.appendChild(modal);

    await act(async () => clickOn(button));

    expect(recorder.getEvents()).toHaveLength(0);
    modal.remove();
  });

  it("removes its listener on unmount — a later click is never recorded by a stale capture-phase handler", async () => {
    const recorder = await mountRecorder();
    const button = document.createElement("button");
    document.body.appendChild(button);

    await act(async () => root!.unmount());
    root = undefined;

    clickOn(button);
    expect(recorder.getEvents()).toHaveLength(0);
    button.remove();
  });
});
