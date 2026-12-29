// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { useSessionRecorder, type UseSessionRecorderReturn } from "../useSessionRecorder.js";

/**
 * The click trail's capture-phase registration (from an earlier app): clicks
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

  it("still excludes a modal click even when a bubble-phase handler unmounts the target first — the exact earlier-app regression", async () => {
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

describe("useSessionRecorder clips on capture, so the report always fits", () => {
  it("cuts a long page address in the trail to 200 characters (a pre-0.14 platform refused the whole report over it)", async () => {
    const recorder = await mountRecorder();
    const deep = `/reports/${"segment/".repeat(80)}end`;
    await act(async () => history.pushState(null, "", deep));
    const nav = recorder.getEvents().find((event) => event.type === "navigation");
    expect(nav?.value?.length).toBe(200);
    expect(deep.startsWith(nav!.value!)).toBe(true);
    await act(async () => history.pushState(null, "", "/"));
  });

  it("keeps a script error's message to 500 characters and its stack to whole lines within 1000", async () => {
    const recorder = await mountRecorder();
    const error = new Error("m".repeat(3000));
    error.stack = ["Error: boom", ...Array.from({ length: 100 }, (_, i) => `    at f${i} (https://app.test/a.js:${i}:1)`)].join("\n");
    await act(async () => {
      window.dispatchEvent(new ErrorEvent("error", { message: error.message, error, filename: `https://app.test/${"x".repeat(900)}.js` }));
    });
    const [captured] = recorder.getErrors();
    expect(captured?.message.length).toBe(500);
    expect(captured?.url?.length).toBe(300);
    expect(captured!.stack!.length).toBeLessThanOrEqual(1000);
    expect(error.stack.charAt(captured!.stack!.length)).toBe("\n");
  });
});

describe("useSessionRecorder records console.error the way devtools prints it", () => {
  it("applies React's format string and keeps the Error's stack, while the log still goes out", async () => {
    const logged: unknown[][] = [];
    const before = console.error;
    console.error = (...args: unknown[]) => void logged.push(args);
    try {
      const recorder = await mountRecorder();
      const error = new Error("render failed");
      console.error("The above error occurred in the <%s> component.", "InvoiceTable", error);
      const entry = recorder.getErrors().find((captured) => captured.message.startsWith("The above error"));
      expect(entry?.type).toBe("consoleError");
      expect(entry?.message).toBe("The above error occurred in the <InvoiceTable> component. Error: render failed");
      expect(entry?.stack?.split("\n")[0]).toBe("Error: render failed");
      // The page's own log line went out, exactly as written.
      expect(logged).toContainEqual(["The above error occurred in the <%s> component.", "InvoiceTable", error]);
    } finally {
      if (root) await act(async () => root!.unmount());
      root = undefined;
      console.error = before;
    }
  });

  it("records a console.error with a NUL in it as U+FFFD, so the platform can store it", async () => {
    const NUL = String.fromCharCode(0);
    const REPLACEMENT = String.fromCharCode(0xfffd);
    const before = console.error;
    console.error = () => undefined;
    try {
      const recorder = await mountRecorder();
      console.error(`bad byte ${NUL} in the export`, new Error(`parse${NUL}failed`));
      const entry = recorder.getErrors().find((captured) => captured.message.startsWith("bad byte"));
      expect(entry?.message).toBe(`bad byte ${REPLACEMENT} in the export Error: parse${REPLACEMENT}failed`);
      expect(entry?.stack ?? "").not.toContain(NUL);
    } finally {
      if (root) await act(async () => root!.unmount());
      root = undefined;
      console.error = before;
    }
  });

  it("records a failed request tRPC logs by name only, never its inputs or result (0.6.0)", async () => {
    const before = console.error;
    console.error = () => undefined;
    try {
      const recorder = await mountRecorder();
      // What tRPC's loggerLink writes in a browser for a failed mutation (colour mode "css").
      console.error(
        "%c << mutation #7 %cbudget.saveLine%c %O",
        "background-color: #904dfc; color: white;",
        "background-color: #904dfc; font-weight: bold;",
        "background-color: #904dfc; font-weight: normal;",
        { input: { companyId: 169, amount: 125000, note: "Payroll for Smith" }, result: { error: {} }, elapsedMs: 40 },
      );
      // And with colours off.
      console.error("<< query #4 cashFlow.statement", { input: { companyId: 169 } });
      const messages = recorder.getErrors().map((captured) => captured.message);
      expect(messages).toEqual([
        "<< mutation budget.saveLine (request details left out)",
        "<< query cashFlow.statement (request details left out)",
      ]);
      expect(JSON.stringify(recorder.getErrors())).not.toMatch(/125000|Smith|169/);
    } finally {
      if (root) await act(async () => root!.unmount());
      root = undefined;
      console.error = before;
    }
  });

  it("puts console.error back on unmount", async () => {
    const before = console.error;
    await mountRecorder();
    expect(console.error).not.toBe(before);
    await act(async () => root!.unmount());
    root = undefined;
    expect(console.error).toBe(before);
  });
});
