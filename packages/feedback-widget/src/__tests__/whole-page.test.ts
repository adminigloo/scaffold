// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 0.7.0's capture pieces, with the capture library itself stood in for
 * (happy-dom has no layout and no real canvas; the pixels are the e2e specs'
 * job, e2e/tests/feedback-whole-page.spec.ts): the upload budget, lazy images
 * loading for the copy and going back, which box "Whole page" copies, its
 * scale and bands, and how its copy is opened up and shrunk.
 */

const library = vi.hoisted(() => ({
  createContext: vi.fn(async (node: Node, options: Record<string, unknown>) => ({ node, options }) as Record<string, unknown>),
  destroyContext: vi.fn(),
  domToCanvas: vi.fn(),
}));
vi.mock("modern-screenshot", () => library);

import {
  askForLazyImages,
  CaptureAbortedError,
  captureScreenshot,
  captureWholePage,
  encodeJpegWithinBudget,
  expandScrollClone,
  findWholePageTarget,
  pickMainScroller,
  shrinkCopy,
  UPLOAD_MAX_DATA_URL_LENGTH,
  wholePageBands,
  wholePageScale,
  type EncodableCanvas,
} from "../screenshot.js";

/** A canvas whose JPEG is `bytesPerPixel` characters a pixel at quality 0.7, twice that above it. */
function fakeCanvas(width: number, height: number, bytesPerPixel = 0.1): EncodableCanvas & { qualities: number[]; bytesPerPixel: number } {
  const qualities: number[] = [];
  return {
    width,
    height,
    qualities,
    bytesPerPixel,
    toDataURL(_type: string, quality = 0.92) {
      qualities.push(quality);
      const perPixel = quality > 0.7 ? bytesPerPixel * 2 : bytesPerPixel;
      return `data:image/jpeg;base64,${"A".repeat(Math.max(200, Math.round(width * height * perPixel)))}`;
    },
  };
}

/** A smaller copy, as `scaledCopy` makes one: the same picture in fewer pixels. */
const shrinkFake = (canvas: EncodableCanvas, ratio: number): EncodableCanvas =>
  fakeCanvas(Math.round(canvas.width * ratio), Math.round(canvas.height * ratio), (canvas as ReturnType<typeof fakeCanvas>).bytesPerPixel);

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("encodeJpegWithinBudget", () => {
  it("keeps the first quality when the picture fits", () => {
    const canvas = fakeCanvas(1280, 800);
    const out = encodeJpegWithinBudget(canvas, 0.92, 1_000_000, shrinkFake);
    expect(canvas.qualities).toEqual([0.92]);
    expect([out.width, out.height]).toEqual([1280, 800]);
  });

  it("drops the quality before it shrinks anything", () => {
    const canvas = fakeCanvas(1000, 1000); // 200,000 at 0.92, 100,000 at 0.7
    const out = encodeJpegWithinBudget(canvas, 0.92, 150_000, shrinkFake);
    expect(canvas.qualities).toEqual([0.92, 0.7]);
    expect(out.dataUrl.length).toBeLessThanOrEqual(150_000);
    expect([out.width, out.height]).toEqual([1000, 1000]);
  });

  it("shrinks a picture still over the cap until it fits, and says its new size", () => {
    const canvas = fakeCanvas(4000, 16000, 1); // 64,000,000 characters at 0.7
    const out = encodeJpegWithinBudget(canvas, 0.85, UPLOAD_MAX_DATA_URL_LENGTH, shrinkFake);
    expect(out.dataUrl.length).toBeLessThanOrEqual(UPLOAD_MAX_DATA_URL_LENGTH);
    expect(out.width).toBeLessThan(4000);
    expect(out.height / out.width).toBeCloseTo(4, 1);
  });

  it("gives up shrinking after four tries rather than looping forever", () => {
    let shrinks = 0;
    const stubborn: EncodableCanvas = { width: 100, height: 100, toDataURL: () => `data:image/jpeg;base64,${"A".repeat(10_000)}` };
    encodeJpegWithinBudget(stubborn, 0.9, 1_000, () => {
      shrinks += 1;
      return stubborn;
    });
    expect(shrinks).toBe(4);
  });

  it("the cap is the platform's 4 MB file, as a data URL", () => {
    expect(UPLOAD_MAX_DATA_URL_LENGTH).toBe(Math.floor((4_000_000 * 4) / 3));
    expect((UPLOAD_MAX_DATA_URL_LENGTH * 3) / 4).toBeLessThan(4 * 1024 * 1024);
  });
});

/** An image the page loads only when scrolled to, not loaded yet. */
function lazyImage(loading = "lazy", complete = false): HTMLImageElement {
  const image = document.createElement("img");
  image.setAttribute("loading", loading);
  Object.defineProperty(image, "complete", { value: complete });
  document.body.appendChild(image);
  return image;
}

describe("askForLazyImages", () => {
  it("asks lazy images that haven't loaded to load now, and puts each back as it was written", () => {
    const lazy = lazyImage("lazy");
    const shouty = lazyImage("LAZY");
    const loaded = lazyImage("lazy", true);
    const eager = lazyImage("eager");
    const putBack = askForLazyImages();
    expect([lazy, shouty, loaded, eager].map((image) => image.getAttribute("loading"))).toEqual(["eager", "eager", "lazy", "eager"]);
    putBack();
    expect([lazy, shouty, loaded, eager].map((image) => image.getAttribute("loading"))).toEqual(["lazy", "LAZY", "lazy", "eager"]);
    // Twice is the same as once.
    lazy.setAttribute("loading", "auto");
    putBack();
    expect(lazy.getAttribute("loading")).toBe("auto");
  });
});

describe("the screen picture with lazy images (0.7.0)", () => {
  beforeEach(() => {
    library.domToCanvas.mockReset();
  });

  it("loads them for the copy, then leaves them lazy on the page again", async () => {
    const image = lazyImage();
    let duringCopy: string | null = null;
    library.domToCanvas.mockImplementation(async () => {
      duringCopy = image.getAttribute("loading");
      return fakeCanvas(1200, 800);
    });
    await captureScreenshot({ scale: 1 });
    expect(duringCopy).toBe("eager");
    expect(image.getAttribute("loading")).toBe("lazy");
  });

  it("leaves them lazy again when the capture is cancelled", async () => {
    const image = lazyImage();
    const controller = new AbortController();
    let copying!: () => void;
    const started = new Promise<void>((resolve) => (copying = resolve));
    library.domToCanvas.mockImplementation(() => {
      copying();
      return new Promise(() => undefined);
    });
    const pending = captureScreenshot({ scale: 1, signal: controller.signal });
    const outcome = expect(pending).rejects.toBeInstanceOf(CaptureAbortedError);
    await started;
    expect(image.getAttribute("loading")).toBe("eager");
    controller.abort();
    await outcome;
    expect(image.getAttribute("loading")).toBe("lazy");
  });

  it("leaves them lazy again when the capture fails", async () => {
    const image = lazyImage();
    library.domToCanvas.mockRejectedValue(new TypeError("boom"));
    await expect(captureScreenshot({ scale: 1 })).rejects.toBeInstanceOf(TypeError);
    expect(image.getAttribute("loading")).toBe("lazy");
  });

  it("encodes the screen picture under the upload cap", async () => {
    const canvas = fakeCanvas(2000, 2000, 1); // 4,000,000 at 0.7, 8,000,000 at 0.92
    library.domToCanvas.mockResolvedValue(canvas);
    const shot = await captureScreenshot({ scale: 1 });
    expect(canvas.qualities).toEqual([0.92, 0.7]);
    expect(shot.dataUrl.length).toBeLessThanOrEqual(UPLOAD_MAX_DATA_URL_LENGTH);
  });
});

describe("pickMainScroller", () => {
  const viewport = { width: 1000, height: 800 };

  it("picks the box taking up most of the screen", () => {
    expect(pickMainScroller([{ visibleArea: 50_000, id: "menu" }, { visibleArea: 600_000, id: "main" }], viewport)?.id).toBe("main");
  });

  it("picks none under 15% of the screen: a list or a menu isn't the page", () => {
    expect(pickMainScroller([{ visibleArea: 119_999 }], viewport)).toBeNull();
    expect(pickMainScroller([{ visibleArea: 120_000 }], viewport)).not.toBeNull();
    expect(pickMainScroller([], viewport)).toBeNull();
  });
});

describe("wholePageScale", () => {
  it("is as sharp as the screen when the page fits (the pixel ratio, at most 2)", () => {
    expect(wholePageScale(1200, 3000, 1)).toBe(1);
    expect(wholePageScale(1200, 3000, 1.5)).toBe(1.5);
    expect(wholePageScale(1200, 3000, 3)).toBe(2);
    expect(wholePageScale(1200, 3000, 0)).toBe(1);
  });

  it("is smaller for a page too big for a canvas: 24 million pixels, 16,384 on a side", () => {
    const tall = wholePageScale(1600, 27_000, 2);
    expect(1600 * tall * 27_000 * tall).toBeLessThanOrEqual(24_000_000 + 1);
    expect(27_000 * wholePageScale(300, 27_000, 2)).toBeLessThanOrEqual(16_384 + 1e-6);
  });
});

describe("wholePageBands", () => {
  it("is one band for most pages", () => {
    expect(wholePageBands(3000, 2500)).toEqual([{ top: 0, bottom: 3000 }]);
  });

  it("cuts a page with many elements into bands of about 6,000, top to bottom, with nothing missed", () => {
    const bands = wholePageBands(27_001, 37_000);
    expect(bands).toHaveLength(7);
    expect(bands[0]!.top).toBe(0);
    expect(bands.at(-1)!.bottom).toBe(27_001);
    for (let i = 1; i < bands.length; i++) expect(bands[i]!.top).toBe(bands[i - 1]!.bottom);
  });

  it("never gives an empty list", () => {
    expect(wholePageBands(0, 0)).toEqual([{ top: 0, bottom: 0 }]);
  });
});

describe("expandScrollClone and shrinkCopy", () => {
  it("opens the copy up and undoes the library's move by the scroll, on the copy's children", () => {
    const clone = document.createElement("div");
    const moved = document.createElement("div");
    moved.style.transform = "matrix(1, 0, 0, 1, -40, -900)";
    const unmoved = document.createElement("div");
    clone.append(moved, unmoved);
    expandScrollClone(clone, { x: 40, y: 900 });
    expect(clone.style.getPropertyValue("overflow")).toBe("visible");
    expect(clone.style.getPropertyPriority("overflow")).toBe("important");
    expect(clone.style.getPropertyValue("max-height")).toBe("none");
    expect(moved.style.transform).toBe("");
    // The library moves every child of a scrolled box, so every one is moved back.
    expect(new DOMMatrix(unmoved.style.transform).f).toBe(900);
  });

  it("leaves the children alone when nothing was scrolled", () => {
    const clone = document.createElement("div");
    const child = document.createElement("div");
    clone.append(child);
    expandScrollClone(clone, { x: 0, y: 0 });
    expect(child.style.transform).toBe("");
  });

  it("lays the copy out at full size and scales it to the picture, a lower band moved up", () => {
    const clone = document.createElement("div");
    shrinkCopy(clone, { width: 1200, height: 9000 }, 0.5);
    expect([clone.style.width, clone.style.height, clone.style.transform]).toEqual(["1200px", "9000px", "scale(0.5)"]);
    shrinkCopy(clone, { width: 1200, height: 9000 }, 0.5, 4500);
    expect(clone.style.transform).toBe("scale(0.5) translateY(-4500px)");
  });
});

/** Gives an element the sizes a browser would measure (happy-dom has no layout). */
function sized(element: HTMLElement, sizes: { scroll: [number, number]; client: [number, number]; rect?: [number, number, number, number] }): HTMLElement {
  const [scrollWidth, scrollHeight] = sizes.scroll;
  const [clientWidth, clientHeight] = sizes.client;
  for (const [name, value] of Object.entries({ scrollWidth, scrollHeight, clientWidth, clientHeight })) {
    Object.defineProperty(element, name, { configurable: true, value });
  }
  if (sizes.rect) {
    const [left, top, width, height] = sizes.rect;
    element.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  }
  return element;
}

function viewport(scrollHeight = 800): void {
  sized(document.documentElement, { scroll: [1000, scrollHeight], client: [1000, 800] });
}

function panel(label?: string): HTMLElement {
  const region = document.createElement("section");
  if (label) {
    region.setAttribute("role", "region");
    region.setAttribute("aria-label", label);
  }
  const scroller = document.createElement("div");
  scroller.style.overflowY = "auto";
  sized(scroller, { scroll: [900, 5000], client: [900, 700], rect: [50, 80, 900, 700] });
  region.append(scroller);
  document.body.append(region);
  return scroller;
}

describe("findWholePageTarget: what Whole page copies", () => {
  it("the window, when the page itself scrolls", () => {
    viewport(3200);
    expect(findWholePageTarget()).toEqual({ element: null, width: 1000, height: 3200, label: null });
  });

  it("the panel that scrolls, when the page stays still, with its name on the page", () => {
    viewport();
    const scroller = panel("Balance Sheet");
    expect(findWholePageTarget()).toEqual({ element: scroller, width: 900, height: 5000, label: "Balance Sheet" });
  });

  it("nothing, when only a small list or menu scrolls", () => {
    viewport();
    const menu = document.createElement("ul");
    menu.style.overflowY = "auto";
    sized(menu, { scroll: [200, 900], client: [200, 300], rect: [0, 0, 200, 300] });
    document.body.append(menu);
    expect(findWholePageTarget()).toBeNull();
  });

  it("nothing, when a box overflows but doesn't scroll (overflow: hidden)", () => {
    viewport();
    const clipped = panel();
    clipped.style.overflowY = "hidden";
    expect(findWholePageTarget()).toBeNull();
  });

  it("never the feedback window's own body", () => {
    viewport();
    const dialog = document.createElement("dialog");
    dialog.setAttribute("data-aif-modal", "");
    const body = document.createElement("div");
    body.style.overflowY = "auto";
    sized(body, { scroll: [900, 5000], client: [900, 700], rect: [50, 50, 900, 700] });
    dialog.append(body);
    document.body.append(dialog);
    expect(findWholePageTarget()).toBeNull();
  });
});

describe("captureWholePage", () => {
  beforeEach(() => {
    library.domToCanvas.mockReset();
    library.createContext.mockClear();
  });

  it("is null when everything is already on the screen", async () => {
    viewport();
    expect(await captureWholePage()).toBeNull();
    expect(library.createContext).not.toHaveBeenCalled();
  });

  it("copies the panel at its full size, opened up and shrunk inside the picture, without the widget or any fixed layer", async () => {
    viewport();
    const scroller = panel("Balance Sheet");
    Object.defineProperty(scroller, "scrollTop", { configurable: true, value: 1200 });
    const row = document.createElement("div");
    const toast = document.createElement("div");
    toast.style.position = "fixed";
    sized(toast, { scroll: [200, 40], client: [200, 40], rect: [700, 20, 200, 40] });
    scroller.append(row, toast);
    const widget = document.createElement("div");
    widget.setAttribute("data-aif-modal", "");
    scroller.append(widget);
    const image = lazyImage();

    const canvas = fakeCanvas(900, 5000);
    let options!: Record<string, (node: Node) => unknown> & { width: number; height: number; scale: number };
    library.domToCanvas.mockImplementation(async (context: { options: typeof options }) => {
      options = context.options;
      expect(image.getAttribute("loading")).toBe("eager");
      return canvas;
    });
    const shot = await captureWholePage();

    expect(shot).toMatchObject({ width: 900, height: 5000, label: "Balance Sheet" });
    expect(library.createContext.mock.calls[0]![0]).toBe(scroller);
    expect([options.width, options.height, options.scale]).toEqual([900, 5000, 1]);
    expect(options.filter!(row)).toBe(true);
    expect(options.filter!(widget)).toBe(false);
    expect(options.filter!(toast)).toBe(false);

    const clone = document.createElement("div");
    const child = document.createElement("div");
    child.style.transform = "matrix(1, 0, 0, 1, 0, -1200)";
    clone.append(child);
    options.onCloneNode!(clone);
    expect(child.style.transform).toBe("");
    expect([clone.style.width, clone.style.height, clone.style.transform]).toEqual(["900px", "5000px", "scale(1)"]);
    // Lazy again once it's done.
    expect(image.getAttribute("loading")).toBe("lazy");
  });

  it("throws CaptureAbortedError when cancelled, and puts lazy images back", async () => {
    viewport(3000);
    const image = lazyImage();
    const controller = new AbortController();
    let copying!: () => void;
    const started = new Promise<void>((resolve) => (copying = resolve));
    library.domToCanvas.mockImplementation(() => {
      copying();
      return new Promise(() => undefined);
    });
    const pending = captureWholePage({ signal: controller.signal });
    const outcome = expect(pending).rejects.toBeInstanceOf(CaptureAbortedError);
    await started;
    controller.abort();
    await outcome;
    expect(image.getAttribute("loading")).toBe("lazy");
  });

  it("throws at once for a signal already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(captureWholePage({ signal: controller.signal })).rejects.toBeInstanceOf(CaptureAbortedError);
  });
});
