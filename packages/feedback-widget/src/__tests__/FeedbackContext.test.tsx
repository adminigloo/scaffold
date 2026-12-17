// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * `screenshot.ts`'s own capture/compositing is mocked out here — happy-dom has
 * no real canvas (see screenshot-capture.test.ts's header note), and these
 * tests are about the ORCHESTRATION around capture (ask-lou cb11e5b6, fixes
 * 2 and 3): capture before the window opens, Escape cancelling it with a
 * message distinct from a timeout, and a close mid-capture leaving the form
 * able to reopen immediately. `CaptureAbortedError`/`CAPTURE_TIME_LIMIT_MS`
 * and everything else pass through to the real module.
 */
vi.mock("../screenshot.js", async () => {
  const actual = await vi.importActual<typeof import("../screenshot.js")>("../screenshot.js");
  return {
    ...actual,
    captureOverlays: vi.fn(async () => []),
    captureScreenshot: vi.fn(async () => ({
      dataUrl: `data:image/jpeg;base64,${"A".repeat(200)}`,
      width: 10,
      height: 10,
      capturedAt: 0,
    })),
    stitchOverlays: vi.fn(async (page: unknown) => page),
  };
});

import { CaptureAbortedError, captureOverlays, captureScreenshot } from "../screenshot.js";
import { FeedbackProvider, useFeedback, type FeedbackContextValue } from "../FeedbackContext.js";
import { FeedbackModal } from "../FeedbackModal.js";
import type { FeedbackConfig } from "../types.js";

const captureOverlaysMock = vi.mocked(captureOverlays);

let root: Root | undefined;
let container: HTMLElement | undefined;
let latest: FeedbackContextValue | undefined;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  latest = undefined;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function Harness() {
  latest = useFeedback();
  return <FeedbackModal />;
}

const DEFAULT_CONFIG: FeedbackConfig = { baseUrl: "https://x.test/api/igloo", clientKey: "aik_test" };

async function mount(config: FeedbackConfig = DEFAULT_CONFIG): Promise<void> {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ categories: [] }), { status: 200 })),
  );
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <FeedbackProvider config={config}>
        <Harness />
      </FeedbackProvider>,
    );
  });
}

/** Resolves once the current microtask queue (and any zero-delay timers) drain. */
async function tick(ms = 0): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function pressEscape(): void {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
}

/** A capture that never finishes on its own — only an abort settles it. */
function hangUntilAborted(): void {
  captureOverlaysMock.mockImplementation(
    (_selectors, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () => reject(new CaptureAbortedError()));
      }),
  );
}

describe("capture happens BEFORE the feedback window opens", () => {
  it("isOpen stays false while the overlay capture is still running, and only flips true once it resolves", async () => {
    let resolveOverlays!: (value: []) => void;
    captureOverlaysMock.mockImplementation(() => new Promise((resolve) => (resolveOverlays = resolve)));

    await mount();
    let openDone = false;
    const openPromise = act(async () => {
      void latest!.openFeedback().then(() => (openDone = true));
      await Promise.resolve();
    });
    await openPromise;

    expect(latest!.isCapturing).toBe(true);
    expect(latest!.isOpen).toBe(false);

    await act(async () => {
      resolveOverlays([]);
      await new Promise((r) => setTimeout(r, 150)); // the page screenshot and the stitch, plus settle
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(openDone).toBe(true);
    expect(latest!.isOpen).toBe(true);
  });

  it("the PAGE is photographed before the window opens too (0.6.0), and the window opens straight onto the shot", async () => {
    captureOverlaysMock.mockImplementation(async () => []);
    const openAtPageShot: boolean[] = [];
    vi.mocked(captureScreenshot).mockImplementationOnce(async () => {
      openAtPageShot.push(latest!.isOpen);
      // The badge, not the dialog, is what the reporter sees meanwhile.
      openAtPageShot.push(document.querySelector("dialog[data-aif-modal]") !== null);
      return { dataUrl: `data:image/jpeg;base64,${"A".repeat(200)}`, width: 10, height: 10, capturedAt: 0 };
    });
    await mount();
    await act(async () => {
      await latest!.openFeedback();
    });
    expect(openAtPageShot).toEqual([false, false]);
    expect(latest!.isOpen).toBe(true);
    expect(latest!.step).toBe("annotate");
  });

  it("Escape during the PAGE capture cancels it, and the window never opens", async () => {
    captureOverlaysMock.mockImplementation(async () => []);
    vi.mocked(captureScreenshot).mockImplementationOnce(
      (options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => reject(new CaptureAbortedError()));
        }),
    );
    await mount();
    let done = false;
    await act(async () => {
      void latest!.openFeedback().then(() => (done = true));
      await tick(10);
    });
    expect(latest!.isCapturing).toBe(true);
    await act(async () => pressEscape());
    await tick(10);
    expect(done).toBe(true);
    expect(latest!.isOpen).toBe(false);
    expect(latest!.captureIssue).toBeNull();
  });
});

describe("Escape cancels an in-flight capture", () => {
  it("closes the form with no screenshot and no 'timed out' message — the reporter asked for this", async () => {
    hangUntilAborted();
    await mount();

    await act(async () => {
      void latest!.openFeedback();
      await Promise.resolve();
    });
    expect(latest!.isCapturing).toBe(true);

    await act(async () => {
      pressEscape();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(latest!.isCapturing).toBe(false);
    expect(latest!.isOpen).toBe(false);
    expect(latest!.captureIssue).toBeNull();
  });

  it("reopening right after an Escape-cancelled capture works (no stale capturingRef)", async () => {
    hangUntilAborted();
    await mount();

    await act(async () => {
      void latest!.openFeedback();
      await Promise.resolve();
    });
    await act(async () => {
      pressEscape();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(latest!.isCapturing).toBe(false);

    captureOverlaysMock.mockImplementation(async () => []);
    await act(async () => {
      void latest!.openFeedback();
      await Promise.resolve();
    });
    // The reopen really ran (a stale capturingRef returns early and nothing
    // opens): since 0.6.0 the whole capture finishes before the window opens.
    await tick(10);
    expect(latest!.isOpen).toBe(true);
    expect(latest!.step).toBe("annotate");
  });
});

describe("the capture time limit", () => {
  it("opens the form with a 'timed out' message, distinct from Escape (no message) and a real failure", async () => {
    vi.useFakeTimers();
    hangUntilAborted();
    await mount();

    await act(async () => {
      void latest!.openFeedback();
    });
    expect(latest!.isCapturing).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });

    expect(latest!.isCapturing).toBe(false);
    expect(latest!.isOpen).toBe(true);
    expect(latest!.step).toBe("describe");
    expect(latest!.captureIssue).toBe("timeout");
  });
});

describe("closing mid-capture is a safe reset", () => {
  it("the × button during 'capture' aborts cleanly and an immediate reopen still works", async () => {
    hangUntilAborted();
    await mount();

    await act(async () => {
      void latest!.openFeedback();
      await Promise.resolve();
    });
    expect(latest!.isCapturing).toBe(true);

    await act(async () => {
      latest!.closeFeedback();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(latest!.isCapturing).toBe(false);
    expect(latest!.isOpen).toBe(false);

    captureOverlaysMock.mockImplementation(async () => []);
    await act(async () => {
      void latest!.openFeedback();
      await Promise.resolve();
    });
    // The reopen really ran (a stale capturingRef returns early and nothing
    // opens): since 0.6.0 the whole capture finishes before the window opens.
    await tick(10);
    expect(latest!.isOpen).toBe(true);
    expect(latest!.step).toBe("annotate");
  });
});

describe("'Discard this feedback?'", () => {
  it("asks before closing a description in progress, and 'Keep editing' keeps the draft", async () => {
    // A form-only config skips capture entirely and opens straight to the
    // words — the simplest way to reach the "describe" step for this check.
    await mount({ ...DEFAULT_CONFIG, screenshot: false });
    await act(async () => {
      await latest!.openFeedback();
    });
    expect(latest!.isOpen).toBe(true);
    expect(latest!.step).toBe("describe");

    await act(async () => {
      latest!.setDescription("the export button does nothing when I click it");
    });

    await act(async () => {
      latest!.closeFeedback();
    });
    expect(latest!.isDiscardPromptOpen).toBe(true);
    expect(latest!.isOpen).toBe(true); // still open — nothing was lost yet

    await act(async () => {
      latest!.keepEditing();
    });
    expect(latest!.isDiscardPromptOpen).toBe(false);
    expect(latest!.isOpen).toBe(true);
    expect(latest!.description).toBe("the export button does nothing when I click it");
  });

  it("'Discard' actually closes and clears the draft", async () => {
    await mount({ ...DEFAULT_CONFIG, screenshot: false });
    await act(async () => {
      await latest!.openFeedback();
    });
    await act(async () => {
      latest!.setDescription("a real report, not yet sent");
    });
    await act(async () => {
      latest!.closeFeedback();
    });
    expect(latest!.isDiscardPromptOpen).toBe(true);

    await act(async () => {
      latest!.confirmDiscard();
    });
    expect(latest!.isOpen).toBe(false);
    expect(latest!.isDiscardPromptOpen).toBe(false);
    expect(latest!.description).toBe("");
  });

  it("closes immediately with no draft to lose (an empty form, or after success)", async () => {
    await mount({ ...DEFAULT_CONFIG, screenshot: false });
    await act(async () => {
      await latest!.openFeedback();
    });
    expect(latest!.description).toBe("");

    await act(async () => {
      latest!.closeFeedback();
    });
    expect(latest!.isDiscardPromptOpen).toBe(false);
    expect(latest!.isOpen).toBe(false);
  });

  it("also asks when closing mid-ANNOTATION — marks drawn, 'Done' not yet clicked", async () => {
    // `annotatedDataUrl` (what the old check relied on) is only set once
    // "Done"/"Skip" commits the drawing; before that, the marks exist only
    // as `AnnotationStage`'s own canvas state. `reportAnnotationMarks` is
    // the context hook it calls on every change — exercised directly here,
    // the same way the real component calls it.
    await mount();
    await act(async () => {
      void latest!.openFeedback();
      await Promise.resolve();
      await tick(150);
    });
    expect(latest!.step).toBe("annotate");
    expect(latest!.description).toBe(""); // nothing in the old check would have caught this

    await act(async () => {
      latest!.reportAnnotationMarks(true); // a rectangle (or any mark) drawn on the canvas
    });

    await act(async () => {
      latest!.closeFeedback();
    });
    expect(latest!.isDiscardPromptOpen).toBe(true);
    expect(latest!.isOpen).toBe(true); // still open — the mark is not lost yet

    // "Keep editing" must not lose what was drawn: the canvas (AnnotationStage)
    // stays mounted — hidden, not unmounted — behind the prompt, so its own
    // state (the marks) was never destroyed. Proved here by identity: the
    // same toolbar DOM node is still there afterwards, never recreated.
    const toolbarBefore = document.querySelector('[role="toolbar"]');
    expect(toolbarBefore).not.toBeNull();

    await act(async () => {
      latest!.keepEditing();
    });
    expect(latest!.isDiscardPromptOpen).toBe(false);
    expect(latest!.isOpen).toBe(true);
    expect(latest!.step).toBe("annotate");
    expect(document.querySelector('[role="toolbar"]')).toBe(toolbarBefore);

    // Closing again still asks — "Keep editing" really kept the draft's mark.
    await act(async () => {
      latest!.closeFeedback();
    });
    expect(latest!.isDiscardPromptOpen).toBe(true);
  });

  it("finishing annotation (Done/Skip) hands off to the 'describe' step's own check — no stale prompt", async () => {
    await mount();
    await act(async () => {
      void latest!.openFeedback();
      await Promise.resolve();
      await tick(150);
    });
    expect(latest!.step).toBe("annotate");

    await act(async () => {
      latest!.reportAnnotationMarks(true);
    });
    // "Done" (skip, here) commits the drawing and moves on — nothing left
    // for the "annotate" branch of the check to fire on.
    await act(async () => {
      latest!.finishAnnotating(null);
    });
    expect(latest!.step).toBe("describe");

    await act(async () => {
      latest!.closeFeedback();
    });
    expect(latest!.isDiscardPromptOpen).toBe(false);
    expect(latest!.isOpen).toBe(false);
  });
});

describe("Escape and marks inside the annotation step, through the real stage", () => {
  async function openOnAnnotate(): Promise<void> {
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue({
      left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10, x: 0, y: 0, toJSON: () => ({}),
    } as DOMRect);
    await mount();
    await act(async () => {
      void latest!.openFeedback();
      await Promise.resolve();
      await tick(150);
    });
    expect(latest!.step).toBe("annotate");
  }

  function drawLayer(): HTMLCanvasElement {
    return document.querySelector<HTMLCanvasElement>("canvas.aif-draw-layer")!;
  }

  async function pointer(type: string, x: number, y: number): Promise<void> {
    await act(async () => {
      drawLayer().dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1 }));
    });
  }

  it("Escape while typing a text label cancels the label, not the whole feedback window", async () => {
    await openOnAnnotate();
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Text"]')!.click());
    await pointer("pointerdown", 5, 5);
    const input = document.querySelector<HTMLInputElement>("input.aif-text-input")!;
    expect(input).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Wrong total");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(document.querySelector("input.aif-text-input")).toBeNull();
    expect(latest!.isOpen).toBe(true);
    expect(latest!.isDiscardPromptOpen).toBe(false);
    expect(latest!.step).toBe("annotate");
    expect(latest!.screenshot).not.toBeNull();
    vi.restoreAllMocks();
  });

  it("a shape still being dragged out counts as unsaved work: Escape asks first", async () => {
    await openOnAnnotate();
    await pointer("pointerdown", 1, 1);
    await pointer("pointermove", 8, 8);
    await act(async () => pressEscape());
    expect(latest!.isOpen).toBe(true);
    expect(latest!.isDiscardPromptOpen).toBe(true);
    vi.restoreAllMocks();
  });
});

describe("a report carries the failed requests the app recorded", () => {
  it("sends recordFailedRequest's entries, with their request id, in recentErrors", async () => {
    const { recordFailedRequest, clearRecordedFailedRequests } = await import("../failedRequests.js");
    clearRecordedFailedRequests();
    await mount({ ...DEFAULT_CONFIG, screenshot: false });
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.body) bodies.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ ticketNumber: "FB-00001", ticketToken: null }), { status: 201 });
      }),
    );
    recordFailedRequest({ requestId: "req-77", method: "POST", url: "/api/trpc/export.run", status: 500 });
    await act(async () => {
      await latest!.openFeedback();
    });
    await act(async () => latest!.setDescription("The export button does nothing at all."));
    await act(async () => {
      await latest!.submit();
    });
    const sent = bodies.find((body) => typeof body === "object" && body !== null && "recentErrors" in body) as { recentErrors: Array<{ requestId?: string; type: string }> };
    expect(sent.recentErrors).toContainEqual(expect.objectContaining({ type: "failedRequest", requestId: "req-77" }));
    clearRecordedFailedRequests();
  });
});

describe("a screenshot that didn't upload is said on the sent screen (QA 2026-12-16)", () => {
  function answering(upload: () => Response, bodies: unknown[]) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/v1/upload")) return upload();
        if (url.endsWith("/v1/submit")) {
          bodies.push(JSON.parse(String(init?.body)));
          return new Response(JSON.stringify({ ticketNumber: "FB-00002", ticketToken: null }), { status: 201 });
        }
        return Response.json({ categories: [] });
      }),
    );
  }

  it("the report still goes, without the picture, and the sent screen says the screenshot didn't make it", async () => {
    await mount();
    const bodies: unknown[] = [];
    answering(() => new Response(null, { status: 500 }), bodies);
    await act(async () => {
      await latest!.openFeedback();
    });
    expect(latest!.screenshot).not.toBeNull();
    await act(async () => latest!.setDescription("The export button does nothing at all."));
    await act(async () => {
      await latest!.submit();
    });
    expect(latest!.uploadIssue).toBe(true);
    expect(latest!.ticketNumber).toBe("FB-00002");
    expect(bodies[0]).not.toHaveProperty("screenshotUrl");
    expect(document.body.textContent).toContain("on their way");
    expect(document.body.textContent).toContain("The screenshot didn't make it, so the team has your words and the page details, not the picture.");
  });

  it("says nothing of the kind when the upload went", async () => {
    await mount();
    const bodies: unknown[] = [];
    answering(() => Response.json({ url: "https://store.test/shot.jpg" }), bodies);
    await act(async () => {
      await latest!.openFeedback();
    });
    await act(async () => latest!.setDescription("The export button does nothing at all."));
    await act(async () => {
      await latest!.submit();
    });
    expect(latest!.uploadIssue).toBe(false);
    expect(bodies[0]).toMatchObject({ screenshotUrl: "https://store.test/shot.jpg" });
    expect(document.body.textContent).not.toContain("didn't make it");
  });
});
