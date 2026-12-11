// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 0.7.0 in the widget's state and window, with the capture itself stood in
 * for (the pixels are e2e/tests/feedback-whole-page.spec.ts's job):
 *
 *   - "Whole page" is taken in the background once the window opens (not on
 *     a phone), with its own time limit, and stopped when the window closes.
 *   - Each picture keeps its own marks; only the picture showing when the
 *     person presses Continue or Skip is uploaded, and the report says which.
 *   - A screenshot that fails, times out or comes back empty is reported;
 *     Escape isn't, and neither is the whole page running past its limit.
 */

vi.mock("../screenshot.js", async () => {
  const actual = await vi.importActual<typeof import("../screenshot.js")>("../screenshot.js");
  return {
    ...actual,
    captureOverlays: vi.fn(async () => []),
    captureScreenshot: vi.fn(async () => SCREEN_SHOT),
    stitchOverlays: vi.fn(async (page: unknown) => page),
    captureWholePage: vi.fn(),
  };
});

import { CaptureAbortedError, captureScreenshot, captureWholePage, WHOLE_PAGE_TIME_LIMIT_MS } from "../screenshot.js";
import { FeedbackProvider, useFeedback, type FeedbackContextValue } from "../FeedbackContext.js";
import { FeedbackModal } from "../FeedbackModal.js";

const SCREEN_SHOT = { dataUrl: `data:image/jpeg;base64,${"S".repeat(200)}`, width: 1200, height: 800, capturedAt: 0 };
const PAGE_SHOT = { dataUrl: `data:image/jpeg;base64,${"P".repeat(200)}`, width: 1200, height: 6000, capturedAt: 0, label: "Balance Sheet" };

const wholePageMock = vi.mocked(captureWholePage);
const screenMock = vi.mocked(captureScreenshot);

let root: Root | undefined;
let container: HTMLElement | undefined;
let latest: FeedbackContextValue | undefined;
let requests: Array<{ url: string; init: RequestInit }> = [];

beforeEach(() => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
  requests = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      requests.push({ url, init });
      if (url.endsWith("/v1/upload")) {
        const kind = (init.body as FormData).get("kind");
        return Response.json({ url: `https://store.test/${String(kind)}.jpg` });
      }
      if (url.endsWith("/v1/submit")) return Response.json({ ticketNumber: "FB-00007", ticketToken: "aft_x" }, { status: 201 });
      if (url.endsWith("/v1/capture-failure")) return new Response(null, { status: 204 });
      return Response.json({ categories: [] });
    }),
  );
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  latest = undefined;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  screenMock.mockImplementation(async () => SCREEN_SHOT);
});

function Harness() {
  latest = useFeedback();
  return <FeedbackModal />;
}

async function mount(): Promise<void> {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <FeedbackProvider config={{ baseUrl: "https://x.test/api/igloo", clientKey: "aik_test" }}>
        <Harness />
      </FeedbackProvider>,
    );
  });
}

async function settle(ms = 150): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function open(): Promise<void> {
  await act(async () => {
    await latest!.openFeedback();
  });
  await settle();
}

/** A whole page that answers only when told to, and reports its signal. */
function heldWholePage() {
  let resolve!: (value: typeof PAGE_SHOT | null) => void;
  let reject!: (error: unknown) => void;
  let signal: AbortSignal | undefined;
  wholePageMock.mockImplementation(
    (options) =>
      new Promise((res, rej) => {
        signal = options?.signal;
        resolve = res;
        reject = rej;
        options?.signal?.addEventListener("abort", () => rej(new CaptureAbortedError()));
      }),
  );
  return {
    resolve: async (value: typeof PAGE_SHOT | null) => {
      await act(async () => resolve(value));
      await settle(0);
    },
    reject: async (error: unknown) => {
      await act(async () => reject(error));
      await settle(0);
    },
    signal: () => signal,
  };
}

/** The bytes a picture's data URL holds, as the upload sends them. */
function bytesOf(dataUrl: string): number[] {
  return Array.from(atob(dataUrl.split(",")[1] ?? ""), (c) => c.charCodeAt(0));
}

/** The bytes of the first screenshot upload. */
async function firstUploadBytes(): Promise<number[]> {
  const form = requests.find((request) => request.url.endsWith("/v1/upload"))!.init.body as FormData;
  return Array.from(new Uint8Array(await (form.get("file") as Blob).arrayBuffer()));
}

const failureReports = () =>
  requests.filter((request) => request.url.endsWith("/v1/capture-failure")).map((request) => JSON.parse(String(request.init.body)) as Record<string, unknown>);

describe("the whole page is taken in the background once the window is open", () => {
  it("capturing → ready, with the tabs saying so, never holding up the window", async () => {
    const held = heldWholePage();
    await mount();
    await open();
    expect(latest!.isOpen).toBe(true);
    expect(latest!.step).toBe("annotate");
    expect(latest!.wholePage.status).toBe("capturing");
    const pageTab = () => [...document.querySelectorAll<HTMLButtonElement>("[role=tab]")][1]!;
    expect(pageTab().textContent).toBe("Taking the whole page…");
    expect(pageTab().disabled).toBe(true);

    await held.resolve(PAGE_SHOT);
    expect(latest!.wholePage).toEqual({ status: "ready", screenshot: PAGE_SHOT });
    expect(pageTab().textContent).toBe("Whole page");
    expect(pageTab().disabled).toBe(false);
  });

  it("isn't offered on a phone: no capture, no tabs", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    await mount();
    await open();
    expect(wholePageMock).not.toHaveBeenCalled();
    expect(latest!.wholePage.status).toBe("idle");
    expect(document.querySelector("[role=tablist]")).toBeNull();
  });

  it("says the page fits when nothing is out of sight", async () => {
    wholePageMock.mockResolvedValue(null);
    await mount();
    await open();
    expect(latest!.wholePage.status).toBe("unavailable");
    expect(document.querySelector(".aif-tab-hint")!.textContent).toContain("This page fits on the screen");
  });

  it("is stopped when the window closes, and its late answer is dropped", async () => {
    const held = heldWholePage();
    await mount();
    await open();
    await act(async () => latest!.closeFeedback());
    expect(held.signal()?.aborted).toBe(true);
    expect(latest!.wholePage.status).toBe("idle");
    await settle(0);
    expect(failureReports()).toEqual([]);
  });

  it("is stopped when the person continues with the screen picture: there is no way back to it", async () => {
    const held = heldWholePage();
    await mount();
    await open();
    await act(async () => latest!.finishAnnotating(null, "screen"));
    expect(held.signal()?.aborted).toBe(true);
    expect(latest!.wholePage.status).toBe("idle");
  });

  it("running past its own time limit says 'took too long' and is NOT reported", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    heldWholePage();
    await mount();
    await open();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WHOLE_PAGE_TIME_LIMIT_MS);
    });
    expect(latest!.wholePage).toEqual({ status: "failed", reason: "slow" });
    expect(failureReports()).toEqual([]);
  });

  it("a failure is reported: the page picture, the error's class, never its message", async () => {
    const held = heldWholePage();
    await mount();
    await open();
    await held.reject(new RangeError("Invalid array length near 'Payroll for Smith'"));
    expect(latest!.wholePage).toEqual({ status: "failed", reason: "error" });
    const [report] = failureReports();
    expect(report).toMatchObject({ picture: "page", reason: "error", errorName: "RangeError" });
    expect(JSON.stringify(report)).not.toContain("Smith");
  });

  it("an empty whole page is a failure too", async () => {
    wholePageMock.mockResolvedValue({ ...PAGE_SHOT, dataUrl: "data:," });
    await mount();
    await open();
    expect(latest!.wholePage).toEqual({ status: "failed", reason: "error" });
    expect(failureReports()).toEqual([expect.objectContaining({ picture: "page", reason: "error", errorName: "EmptyScreenshot" })]);
  });
});

describe("one picture is sent: the one showing at Continue or Skip", () => {
  async function ready(): Promise<void> {
    wholePageMock.mockResolvedValue(PAGE_SHOT);
    await mount();
    await open();
    expect(latest!.wholePage.status).toBe("ready");
  }

  async function describeAndSend(): Promise<void> {
    await act(async () => latest!.setDescription("The total at the bottom doesn't match the top."));
    await act(async () => {
      await latest!.submit();
    });
  }

  const uploads = () =>
    requests
      .filter((request) => request.url.endsWith("/v1/upload"))
      .map((request) => (request.init.body as FormData).get("kind") as string);
  const submitted = () => JSON.parse(String(requests.find((request) => request.url.endsWith("/v1/submit"))!.init.body)) as {
    clientMetadata: Record<string, unknown>;
    screenshotUrl?: string;
  };

  it("switching shows the other picture, one at a time, each keeping its own marks", async () => {
    // The draw layer's box (happy-dom has no layout), as AnnotationStage's own tests give it.
    const box = vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue({
      left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, x: 0, y: 0, toJSON: () => ({}),
    } as DOMRect);
    await ready();
    const pictures = () => [...document.querySelectorAll<HTMLImageElement>(".aif-stage img")].map((img) => img.alt);
    const undo = () => document.querySelector<HTMLButtonElement>('button[aria-label="Undo"]')!;
    const drawOn = async () => {
      const layer = document.querySelector<HTMLCanvasElement>("canvas.aif-draw-layer")!;
      for (const [type, x, y] of [["pointerdown", 10, 10], ["pointermove", 120, 90], ["pointerup", 120, 90]] as const) {
        await act(async () => {
          layer.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1 }));
        });
      }
    };

    expect(pictures()).toEqual(["Screenshot to annotate"]);
    await act(async () => latest!.setScreenshotView("page"));
    expect(latest!.screenshotView).toBe("page");
    // One stage: never a hidden second copy of the toolbar and the drawing layer.
    expect(pictures()).toEqual(["Whole page to annotate"]);
    expect(document.querySelectorAll("canvas.aif-draw-layer")).toHaveLength(1);
    // A tab panel named by the tab showing it.
    const panel = document.querySelector("[role=tabpanel]")!;
    expect(document.getElementById(panel.getAttribute("aria-labelledby")!)!.textContent).toBe("Whole page");

    await drawOn();
    expect(undo().disabled).toBe(false);
    await act(async () => latest!.setScreenshotView("screen"));
    expect(pictures()).toEqual(["Screenshot to annotate"]);
    expect(undo().disabled, "the screen picture has no marks of its own").toBe(true);
    await act(async () => latest!.setScreenshotView("page"));
    expect(undo().disabled, "the whole page kept its mark").toBe(false);
    // The marks on a picture not showing still count as unsaved work.
    await act(async () => latest!.setScreenshotView("screen"));
    await act(async () => latest!.closeFeedback());
    expect(latest!.isDiscardPromptOpen).toBe(true);
    box.mockRestore();
  });

  it("can't show the whole page before it's ready", async () => {
    heldWholePage();
    await mount();
    await open();
    await act(async () => latest!.setScreenshotView("page"));
    expect(latest!.screenshotView).toBe("screen");
  });

  it("marks on either picture are unsaved work: closing asks first", async () => {
    await ready();
    await act(async () => latest!.reportAnnotationMarks(true, "page"));
    await act(async () => latest!.reportAnnotationMarks(false, "screen"));
    await act(async () => latest!.closeFeedback());
    expect(latest!.isDiscardPromptOpen).toBe(true);
  });

  it("Skip on the whole page sends the whole page, and says so", async () => {
    await ready();
    await act(async () => latest!.setScreenshotView("page"));
    await act(async () => latest!.finishAnnotating(null, "page"));
    expect(latest!.sentView).toBe("page");
    expect(latest!.sentScreenshot).toBe(PAGE_SHOT);
    expect(document.querySelector(".aif-thumb img")!.getAttribute("src")).toBe(PAGE_SHOT.dataUrl);
    expect([...document.querySelectorAll(".aif-label")].map((el) => el.textContent)).toContain("Whole page");
    await describeAndSend();
    expect(uploads()).toEqual(["screenshot"]);
    expect(await firstUploadBytes()).toEqual(bytesOf(PAGE_SHOT.dataUrl));
    expect(submitted().clientMetadata.screenshotView).toBe("page");
  });

  it("Continue on the screen picture with marks sends the screen picture and its marked copy, never the whole page", async () => {
    await ready();
    await act(async () => latest!.finishAnnotating(`data:image/jpeg;base64,${"M".repeat(200)}`, "screen"));
    await describeAndSend();
    expect(uploads()).toEqual(["screenshot", "annotated"]);
    expect(await firstUploadBytes()).toEqual(bytesOf(SCREEN_SHOT.dataUrl));
    expect(submitted().clientMetadata.screenshotView).toBe("screen");
  });

  it("a report with no picture says nothing about which", async () => {
    screenMock.mockResolvedValue({ ...SCREEN_SHOT, dataUrl: "data:," });
    await mount();
    await open();
    expect(latest!.step).toBe("describe");
    await describeAndSend();
    expect(uploads()).toEqual([]);
    expect("screenshotView" in submitted().clientMetadata).toBe(false);
  });
});

describe("a screen picture that fails is reported", () => {
  it("an error: its class name, and the window still opens on the words", async () => {
    screenMock.mockRejectedValue(new DOMException("The canvas has been tainted by Payroll", "SecurityError"));
    await mount();
    await open();
    expect([latest!.isOpen, latest!.step, latest!.captureIssue]).toEqual([true, "describe", "failed"]);
    const [report] = failureReports();
    expect(report).toMatchObject({ picture: "screen", reason: "error", errorName: "SecurityError" });
    expect(Object.keys(report!).sort()).toEqual(["durationMs", "errorName", "pathname", "picture", "reason"]);
    expect(JSON.stringify(report)).not.toContain("Payroll");
  });

  it("an empty picture", async () => {
    screenMock.mockResolvedValue({ ...SCREEN_SHOT, dataUrl: "data:," });
    await mount();
    await open();
    expect(failureReports()).toEqual([expect.objectContaining({ picture: "screen", reason: "error", errorName: "EmptyScreenshot" })]);
  });

  it("the 12-second limit: reported as slow, with no error name", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    screenMock.mockImplementation(
      (options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => reject(new CaptureAbortedError()));
        }),
    );
    await mount();
    let done = false;
    await act(async () => {
      void latest!.openFeedback().then(() => (done = true));
      await vi.advanceTimersByTimeAsync(12_000);
    });
    await settle(0);
    expect(done).toBe(true);
    expect(latest!.captureIssue).toBe("timeout");
    const [report] = failureReports();
    expect(report).toMatchObject({ picture: "screen", reason: "slow" });
    expect(report!.errorName).toBeUndefined();
  });

  it("Escape is the person's choice, not a failure: nothing is reported", async () => {
    screenMock.mockImplementation(
      (options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => reject(new CaptureAbortedError()));
        }),
    );
    await mount();
    await act(async () => {
      void latest!.openFeedback();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await settle(10);
    expect(latest!.isOpen).toBe(false);
    expect(failureReports()).toEqual([]);
  });

  it("a report that can't be sent never gets in the way", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/v1/capture-failure")) throw new TypeError("Failed to fetch");
        return Response.json({ categories: [] });
      }),
    );
    screenMock.mockRejectedValue(new TypeError("boom"));
    await mount();
    await open();
    expect([latest!.isOpen, latest!.step]).toEqual([true, "describe"]);
  });
});
