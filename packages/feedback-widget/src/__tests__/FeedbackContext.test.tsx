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

import { CaptureAbortedError, captureOverlays } from "../screenshot.js";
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
      await new Promise((r) => setTimeout(r, 150)); // the 100ms gap before the page screenshot, plus settle
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(openDone).toBe(true);
    expect(latest!.isOpen).toBe(true);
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
    expect(latest!.isCapturing).toBe(true);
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
    expect(latest!.isCapturing).toBe(true);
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
});
