import { createContext, destroyContext, domToCanvas, type Options } from "modern-screenshot";
import { redactClone } from "./redaction.js";
import type { ScreenshotData, WholePageScreenshot } from "./types.js";

/**
 * Ported from Ask Lou's capture path, then corrected in a real browser. The
 * screenshot must be exactly what the reporter was looking at.
 *
 * THE POSITION:FIXED PROBLEM, AND WHY THIS FILE IS MORE THAN ONE CALL.
 * `domToCanvas` clones the DOM to rasterise it, and a clone loses the fixed
 * positioning context — so `position: fixed` layers (a modal, a dialog, an open
 * AI chat panel, a toast, a fixed header) DO NOT APPEAR where they were in a
 * page capture. A reporter with a modal open who submits feedback about that
 * modal would get a screenshot of the page BEHIND it, which is the one thing
 * they were not looking at. This cost real work to diagnose the first time.
 *
 * The fix, kept here so it cannot be lost in a port again: capture each layer
 * INDIVIDUALLY (where it is the capture root, so fixed positioning is moot),
 * record its viewport rect, then STITCH the layers back onto the page capture
 * at those rects, in the order the browser painted them. `captureOverlays` does
 * the layers; `captureScreenshot` does the page (leaving the captured layers
 * out, so nothing is drawn twice); `stitchOverlays` composites them. The caller
 * runs `captureOverlays` BEFORE opening its own UI (so the reporter's modal is
 * still on screen) and stitches after.
 *
 * Ask Lou found layers by opt-in markers (`[data-chat-panel]`, `[data-modal]`),
 * which works in an app whose every modal you wrote. A package a stranger
 * installs cannot know their markers, so layers are found by what actually
 * makes them go missing — computed `position: fixed`, the top layer, and
 * `position: sticky` (which the page clone never "sticks") — whatever library
 * drew them. The markers still work. Every rule below was pinned by a browser
 * test in `e2e/` after a review found it wrong.
 */

export interface ScreenshotOptions {
  scale?: number;
  quality?: number;
  redactSensitiveFields?: boolean;
  excludeSelectors?: string[];
  /**
   * Elements to leave out of the page capture — the layers `captureOverlays`
   * already captured. On an unscrolled page the capture can render a fixed layer
   * in place, and the stitch would then draw it a SECOND time: invisible for an
   * opaque panel, visibly doubled for a see-through one (a backdrop dims twice).
   */
  excludeElements?: ReadonlySet<Element>;
  /**
   * Cancels the capture (Escape, or the caller's own time limit). Checked
   * before the capture starts and again periodically while the DOM is cloned,
   * and races the whole capture call too — so an abort lands promptly even if
   * the library's own clone walk does not notice it. Throws
   * `CaptureAbortedError`.
   */
  signal?: AbortSignal;
  /**
   * The canvas color behind the capture. Defaults to `pageBackground()` — the
   * page's own painted color — rather than white, so a dark host (a game
   * screen, a dark-themed dashboard) comes back as a dark screenshot instead
   * of dark cards floating on a white canvas a reporter never saw.
   */
  backgroundColor?: string;
}

/** A computed `background-color` that actually paints something. */
function isPaint(bg: string | null | undefined): bg is string {
  return !!bg && bg !== "transparent" && !/^rgba?\(\s*0,\s*0,\s*0,\s*0\s*\)$/.test(bg);
}

/**
 * The color the page is ACTUALLY painted, for the canvas behind the capture.
 *
 * A capture canvas filled with white behind a dark page draws every
 * transparent or rounded corner, and every region `domToCanvas` leaves
 * unpainted, as a white mismatch — on a dark host this reads as a visibly
 * wrong screenshot, not a subtle one. Checks `body` then `documentElement`
 * (a host may paint either one) and falls back to white only when neither
 * paints anything, matching how the browser itself paints the canvas.
 *
 * Takes the document (default the top one) so a same-origin iframe gets its
 * OWN page's color rather than the host's — `getComputedStyle` must run
 * against the element's own window, since a frame can be zoomed or themed
 * independently of its host.
 */
export function pageBackground(doc?: Document): string {
  const d = doc ?? (typeof document === "undefined" ? undefined : document);
  if (!d) return "#ffffff";
  const win = d.defaultView ?? (typeof window === "undefined" ? undefined : window);
  if (!win) return "#ffffff";
  for (const el of [d.body, d.documentElement]) {
    if (!el) continue;
    const bg = win.getComputedStyle(el).backgroundColor;
    if (isPaint(bg)) return bg;
  }
  return "#ffffff";
}

/**
 * Thrown when a capture is cancelled — by the reporter (Escape) or by the
 * caller's own time limit (`CAPTURE_TIME_LIMIT_MS`). The caller tells the two
 * apart (it is the one holding the `AbortController`, and knows which of
 * `abort()` or the timer fired), so this carries no reason of its own.
 */
export class CaptureAbortedError extends Error {
  constructor(message = "screenshot capture was canceled") {
    super(message);
    this.name = "CaptureAbortedError";
  }
}

/**
 * How long a capture may run before the caller should abort it. A heavy page
 * (a huge table, hundreds of images) can otherwise leave the reporter looking
 * at a spinner that never resolves; past this, open the feedback window
 * without a screenshot rather than make them wait indefinitely.
 */
export const CAPTURE_TIME_LIMIT_MS = 12_000;

// ---------------------------------------------------------------------------
// The upload budget (0.6.0)
// ---------------------------------------------------------------------------

/**
 * The longest picture (as a data URL) one upload carries. The platform
 * refuses a file over 4 MB (@adminigloo/feedback's upload route; Vercel
 * refuses a request body over 4.5 MB before it gets there), and a data URL is
 * 4/3 of the file's bytes. A picture over it was refused and the report went
 * without one; a whole page many screens tall, or a very large screen at 2x,
 * can be. Ported from a sibling app's fix.
 */
export const UPLOAD_MAX_DATA_URL_LENGTH = Math.floor((4_000_000 * 4) / 3);

/** What `encodeJpegWithinBudget` needs of a canvas (a real one, or a test's). */
export interface EncodableCanvas {
  width: number;
  height: number;
  toDataURL(type: string, quality?: number): string;
}

/** The quality a picture over budget drops to before it is shrunk. */
const SMALLER_FILE_QUALITY = 0.7;

/** A copy of the canvas at `ratio` of its size. */
function scaledCopy(canvas: EncodableCanvas, ratio: number): EncodableCanvas {
  const copy = document.createElement("canvas");
  copy.width = Math.max(1, Math.round(canvas.width * ratio));
  copy.height = Math.max(1, Math.round(canvas.height * ratio));
  copy.getContext("2d")?.drawImage(canvas as HTMLCanvasElement, 0, 0, copy.width, copy.height);
  return copy;
}

/**
 * The canvas as a JPEG small enough to upload: at `firstQuality` when it
 * fits, else at a lower quality, else shrunk (a JPEG's size follows its pixel
 * count, so each try shrinks to about the share that fits), up to four times.
 * A screen-sized picture fits at the first try. The width and height are the
 * picture's own, after any shrinking.
 */
export function encodeJpegWithinBudget(
  canvas: EncodableCanvas,
  firstQuality: number,
  maxLength: number = UPLOAD_MAX_DATA_URL_LENGTH,
  shrink: (canvas: EncodableCanvas, ratio: number) => EncodableCanvas = scaledCopy,
): { dataUrl: string; width: number; height: number } {
  let source = canvas;
  let dataUrl = source.toDataURL("image/jpeg", firstQuality);
  if (dataUrl.length > maxLength && firstQuality > SMALLER_FILE_QUALITY) {
    dataUrl = source.toDataURL("image/jpeg", SMALLER_FILE_QUALITY);
  }
  for (let shrinks = 0; dataUrl.length > maxLength && shrinks < 4; shrinks++) {
    const ratio = Math.min(0.9, Math.sqrt(maxLength / dataUrl.length) * 0.95);
    source = shrink(source, ratio);
    dataUrl = source.toDataURL("image/jpeg", SMALLER_FILE_QUALITY);
  }
  return { dataUrl, width: source.width, height: source.height };
}

/**
 * Lazy images load for the copy (0.6.0). The capture library waits for every
 * image on the page that hasn't loaded, up to its time limit, and a
 * `loading="lazy"` image out of sight never loads by itself: every such image
 * cost the full wait. They are asked to load now (`eager`), and the returned
 * function puts each one's own `loading` back as it was written, so the page
 * goes on loading its images as it scrolls. The caller runs it once the copy
 * is made or cancelled. Ported from a sibling app's fix.
 */
export function askForLazyImages(doc: Document = document): () => void {
  const lazy = Array.from(doc.getElementsByTagName("img")).filter(
    (image) => !image.complete && image.getAttribute("loading")?.trim().toLowerCase() === "lazy",
  );
  const asWritten = lazy.map((image) => image.getAttribute("loading") ?? "lazy");
  lazy.forEach((image) => image.setAttribute("loading", "eager"));
  let putBack = false;
  return () => {
    if (putBack) return;
    putBack = true;
    lazy.forEach((image, index) => image.setAttribute("loading", asWritten[index]!));
  };
}

/**
 * Make `promise` reject with `CaptureAbortedError` the moment `signal` fires,
 * even if `promise` itself never notices the abort. Capture libraries clone
 * the DOM in their own loop; without this race, an Escape press or a time
 * limit would have to wait for that loop to finish on its own.
 */
function raceSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new CaptureAbortedError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new CaptureAbortedError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/**
 * THE LIBRARY'S STYLE SANDBOX, READY BEFORE THE CLONE STARTS. modern-screenshot
 * reads each tag's default styles from a hidden iframe it makes lazily, the
 * first time it needs one, with `srcdoc` — which loads ASYNCHRONOUSLY, and as
 * that navigation commits the frame's document has, for a moment, no <body>.
 * The clone walk yields to the event loop every YIELD_EVERY nodes, which lets
 * that commit land mid-clone, and the library then throws on
 * `body.appendChild`: in 0.5.0 every capture of a page that takes more than a
 * moment to copy failed ("Taking a screenshot didn't work"; Stonelight's
 * /feedback page, 2026-12-07 — the e2e pages were all quick ones). So the
 * frame is made here, and its document is WRITTEN synchronously (open, write,
 * close: no navigation, so nothing can swap it later) before the clone
 * starts; the library uses it instead of making its own (`Context.sandbox`).
 * Waiting for a `srcdoc` frame's load event is not enough: the first load
 * can be the initial about:blank's, with the srcdoc commit still to come.
 */
let sandboxCount = 0;
function readySandbox(ownerDocument: Document): HTMLIFrameElement | undefined {
  const body = ownerDocument.body;
  if (!body) return undefined;
  const frame = ownerDocument.createElement("iframe");
  sandboxCount += 1;
  frame.id = `__SANDBOX__aif-${sandboxCount}`;
  frame.width = "0";
  frame.height = "0";
  frame.style.visibility = "hidden";
  frame.style.position = "fixed";
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("data-feedback-ignore", "");
  body.appendChild(frame);
  const doc = frame.contentDocument;
  if (doc) {
    doc.open();
    doc.write('<!DOCTYPE html><html><head><meta charset="UTF-8"><title></title></head><body></body></html>');
    doc.close();
  }
  if (!frame.contentDocument?.body) {
    // Not ours to fix: let the library make its own, as 0.4 did.
    frame.remove();
    return undefined;
  }
  return frame;
}

/**
 * `domToCanvas`, with the sandbox made ready first (above) and the whole run
 * raced against `signal`. A cancel settles the reporter's side at once; the
 * library's own walk stops at its next yield (`makeCloneHandler` throws), and
 * the context — sandbox included — is destroyed when it does.
 */
function rasterize(node: Node, options: Options, signal?: AbortSignal): Promise<HTMLCanvasElement> {
  const work = (async () => {
    const context = await createContext(node, options);
    try {
      const sandbox = readySandbox(node.ownerDocument ?? document);
      if (sandbox) context.sandbox = sandbox;
      return await domToCanvas(context);
    } finally {
      destroyContext(context);
    }
  })();
  // Raced below; once the race has settled, a later rejection is nobody's.
  work.catch(() => {});
  return raceSignal(work, signal);
}

/**
 * Elements visited between cooperative yields during the clone walk. Without
 * a break, a page with thousands of nodes (a big table) clones in one
 * uninterrupted pass and the tab stops responding to anything — including the
 * Escape press meant to cancel it — until it finishes.
 */
const YIELD_EVERY = 80;

/** Resolves on the next tick, so a long clone walk gives the tab a turn. */
const nextTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * `<select>` shows the CHOSEN option in the copy. `modern-screenshot` copies a
 * form control's live value onto the clone as a `value` CONTENT ATTRIBUTE
 * (its `It()`, called just before `onCloneEachNode`) — which `<input>` and
 * `<textarea>` render from, but a `<select>` has no such attribute at all, so
 * every copy showed whichever `<option>` the markup marks `selected` (the
 * first one, usually). The clone's own `value` attribute still carries the
 * right string, though, so it is read back here and used to select the
 * matching cloned `<option>` directly — no reference to the live element
 * needed, and the live page is never touched.
 */
export function applySelectFix(node: Node): void {
  if (!(node instanceof Element) || node.tagName !== "SELECT") return;
  const select = node as HTMLSelectElement;
  const chosen = select.getAttribute("value");
  if (chosen === null) return;
  let matched = false;
  for (const option of Array.from(select.options)) {
    const isChosen = !matched && option.value === chosen;
    // The copy is drawn from its MARKUP (serialized into an SVG image), so
    // the `selected` ATTRIBUTE is what reaches the picture; the `selected`
    // property alone is lost in serialization, and the copy showed the first
    // option (caught in a real browser, e2e feedback-capture-cancel-discard).
    if (isChosen) option.setAttribute("selected", "");
    else option.removeAttribute("selected");
    option.selected = isChosen;
    if (isChosen) matched = true;
  }
}

/**
 * A checkbox or radio button shows its CURRENT state in the copy. The copy is
 * drawn from serialized markup, and markup only carries the `checked`
 * ATTRIBUTE — the state the page was loaded with — so a box the reporter
 * ticked (or a radio they moved) came out as it was on page load: exactly the
 * wrong picture for "I ticked this and nothing happened". The clone itself
 * knows better: `modern-screenshot` clones with `cloneNode`, and cloning an
 * `<input>` copies its live checkedness. That is read back here and written
 * as the attribute — on the clone only; the live page is never touched.
 * (Ask Lou's capture rewrite keeps checkbox/radio state too, cb11e5b6.)
 */
export function applyCheckedFix(node: Node): void {
  if (!(node instanceof Element) || node.tagName !== "INPUT") return;
  const input = node as HTMLInputElement;
  const type = (input.getAttribute("type") ?? "").toLowerCase();
  if (type !== "checkbox" && type !== "radio") return;
  // Read the state BEFORE touching the attribute: on a box nobody has
  // clicked, changing the attribute changes the state too.
  const checked = input.checked;
  if (checked) input.setAttribute("checked", "");
  else input.removeAttribute("checked");
}

/**
 * Markers that always count as an overlay (when they sit in a layer the page
 * capture drops). Layers are found without them; these keep the opt-in path
 * Ask Lou shipped — `[data-chat-panel]` is its chat window's marker — and let a
 * host tag a bespoke panel explicitly.
 */
export const DEFAULT_OVERLAY_SELECTORS = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  "[data-feedback-overlay]",
  "[data-chat-panel]",
];

/**
 * Never a layer, never in any shot: the widget's own UI, and anything a host
 * opts out with `data-feedback-ignore`.
 */
const NEVER_CAPTURE =
  "[data-aif-modal], [data-aif-button], [data-aif-portal], [data-feedback-ignore]";

/**
 * Hover UI. By the time the reporter has moved the pointer to the feedback
 * button, a tooltip is describing the wrong thing.
 */
const TRANSIENT = "[role='tooltip']";

/**
 * A `<picture>`'s `<source>`s. The capture inlines each `<img>`'s chosen file
 * (`currentSrc`) and clears its srcset, but a `<source>` left in the clone wins
 * the pick again inside the SVG image, points at a URL that image may not
 * load, and the picture comes out blank (a hero photo shot as its flat
 * background colour on the studio site, 2026-11-24). The `<img>` already holds
 * what the reporter saw, so the sources stay out of every shot.
 */
const PICTURE_SOURCES = "picture > source";

/** A page can carry any number of layers; capture the topmost this many. */
const MAX_LAYERS = 12;

/**
 * The capture runs BEFORE the feedback UI opens, so every second here is a
 * second the click looks dead. Images a layer is still loading are waited on
 * for this long (the library's default is 30s; a lazy avatar list in a chat
 * held one probe for 8s, two unfinished images for 32s), and a layer that still
 * is not done by the budget is left to the page capture.
 */
const LAYER_RESOURCE_TIMEOUT_MS = 1500;
const LAYER_BUDGET_MS = 4000;

/** One layer to put back on the page screenshot, bottom-most first. */
export interface OverlayShot {
  /** Transparent PNG of the layer (empty for a `fill` layer). */
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
  /** Where it sat in the viewport, in CSS px. */
  readonly rect: { left: number; top: number; width: number; height: number };
  /**
   * A flat colour to paint over `rect` instead of an image — a backdrop/scrim:
   * a full-viewport layer with nothing in it but a translucent background.
   * Painting its real colour reproduces the dimming the reporter saw, whatever
   * shade the host chose.
   */
  readonly fill: string | null;
  /** A native modal `<dialog>`'s `::backdrop` colour, painted before the layer. */
  readonly backdropColor: string | null;
  /** A backdrop/scrim layer (see `fill`). */
  readonly isBackdrop: boolean;
  /**
   * A dialog over a dimmed page (it has a backdrop), rather than a side panel —
   * a chat, a toast. Informational: the dimming itself is the backdrop layer.
   */
  readonly isModal: boolean;
  /**
   * Opacity inherited from ancestors (the layer is its own capture root, so its
   * own opacity is in the image; a wrapper's is not).
   */
  readonly alpha: number;
  /** The live element, so the page capture can leave it out. */
  readonly element: Element;
}

/**
 * The page, exactly the viewport. The capture box IS the viewport and the
 * library's scroll restore translates the document by its scroll offset, so the
 * visible region lands at the origin.
 *
 * Earlier this captured the whole document and then cropped at the scroll
 * offset — but the library had already applied the offset, so every scrolled
 * page came out showing content from TWICE the scroll distance down (or blank
 * white near the bottom), and an app shell whose `<html>` has no height of its
 * own (a fixed inset-0 root) threw outright and lost the screenshot.
 */
/**
 * Builds the `onCloneEachNode` callback shared by every capture: redaction,
 * the `<select>` and checkbox/radio fixes, and — since this runs once per node in the clone — the
 * cooperative yield that keeps a big page's capture cancellable instead of
 * freezing the tab for its whole duration.
 */
function makeCloneHandler(options: { redact: boolean; signal?: AbortSignal }): (node: Node) => void | Promise<void> {
  let visited = 0;
  return (node: Node) => {
    if (options.redact) redactClone(node);
    applySelectFix(node);
    applyCheckedFix(node);
    visited += 1;
    if (visited % YIELD_EVERY !== 0) return;
    if (options.signal?.aborted) throw new CaptureAbortedError();
    return nextTick();
  };
}

export async function captureScreenshot(options: ScreenshotOptions = {}): Promise<ScreenshotData> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error("screenshot capture only runs in the browser");
  }
  if (options.signal?.aborted) throw new CaptureAbortedError();
  const scale = options.scale ?? Math.min(window.devicePixelRatio || 1, 2);
  const quality = options.quality ?? 0.92;
  const redact = options.redactSensitiveFields ?? true;
  const excludeElements = options.excludeElements;
  const excludeSelectors = [
    NEVER_CAPTURE,
    TRANSIENT,
    PICTURE_SOURCES,
    // Radix (and libraries that follow its shape) portal popovers/menus into
    // this wrapper; it is fixed and positioned by a transform, so the page
    // capture would draw it in the wrong place. `captureOverlays` takes it.
    "[data-radix-popper-content-wrapper]",
    ...(options.excludeSelectors ?? []),
  ];

  // Lazy images load for the copy, and are lazy again once it is made or
  // cancelled (the race below rejects at once on a cancel).
  const putBackLazyImages = askForLazyImages();
  let canvas: HTMLCanvasElement;
  try {
    canvas = await rasterize(
      document.documentElement,
      {
        scale,
        width: window.innerWidth,
        height: window.innerHeight,
        backgroundColor: options.backgroundColor ?? pageBackground(),
        // How long an image still loading is waited on. The library waits on every
        // image in the document — the excluded layers' too — and the reporter is
        // watching a spinner; a picture that has not loaded in 3s is shown blank.
        timeout: 3000,
        features: { restoreScrollPosition: true },
        onCloneEachNode: makeCloneHandler({ redact, signal: options.signal }),
        filter: (node: Node) => {
          if (!(node instanceof Element)) return true;
          if (excludeElements?.has(node)) return false;
          return !matchesAny(node, excludeSelectors);
        },
      },
      options.signal,
    );
  } finally {
    putBackLazyImages();
  }

  // Under the platform's upload cap (0.6.0): a very large screen at 2x can
  // be over it.
  return { ...encodeJpegWithinBudget(canvas, quality), capturedAt: Date.now() };
}

/** Whether `node` matches any of `selectors`; an invalid caller selector is skipped, never the capture. */
function matchesAny(node: Element, selectors: readonly string[]): boolean {
  for (const selector of selectors) {
    try {
      if (node.matches(selector)) return true;
    } catch {
      /* invalid caller selector — skip it, never the capture */
    }
  }
  return false;
}

/**
 * Styles pinned onto the CLONE of a captured layer (never the live element).
 *
 * THE CORNER-ONLY BUG. Nearly every real dialog centres itself with
 * `left:50%; top:50%` plus a -50% shift, and the capture library copies the
 * element's computed styles onto the clone it rasterises. It drops `position`
 * for the root, but NOT the shift — so the panel renders half its own size up
 * and to the left of the capture box, and the screenshot shows only its
 * bottom-right corner. On Tailwind v4 the shift is the independent CSS
 * `translate` property (computed `transform` is literally "none"); on v3 it is
 * `transform`. Neutralising only one of them is the fix that ships a corner
 * anyway — the sibling project (Riddler Go) did exactly that before finding the
 * second — so all four transform-family properties go. Animation is frozen for
 * the same reason: a zoom-in `scale` caught mid-flight is a shift too.
 *
 * Min/max sizes go too: the clone is pinned to the layer's layout size, and a
 * copied `max-width: calc(100% - 2rem)` (stock shadcn DialogContent) would
 * resolve against that box instead of the viewport and squeeze the layer — on
 * a phone every shadcn dialog came out 32px narrow.
 */
const OVERLAY_CLONE_STYLE: Partial<CSSStyleDeclaration> = {
  transform: "none",
  translate: "none",
  rotate: "none",
  scale: "none",
  animation: "none",
  transition: "none",
  margin: "0",
  maxWidth: "none",
  maxHeight: "none",
  minWidth: "0",
  minHeight: "0",
};

/** Layout size of an element (SVG has no offsetWidth). */
function layoutSize(element: Element): { width: number; height: number } {
  if (element instanceof HTMLElement) return { width: element.offsetWidth, height: element.offsetHeight };
  const r = element.getBoundingClientRect();
  return { width: Math.round(r.width), height: Math.round(r.height) };
}

/**
 * Capture a single element as its own screenshot — the escape hatch for a
 * layer the page capture drops. Here the element IS the capture root, so its
 * fixed positioning never enters the equation. Returns null on failure so a
 * broken layer never fails the whole report.
 *
 * - The capture box is the element's LAYOUT size, not its bounding rect: with
 *   the transforms neutralised the clone renders at layout size, and a rect
 *   shrunk by a mid-animation `scale` would crop it. The stitch draws it into
 *   the bounding rect.
 * - Scroll positions inside it are restored — an AI chat panel is scrolled to
 *   its LATEST message, and a capture of its top would show the start of the
 *   conversation instead of what the reporter was reading.
 * - `transparent` keeps the alpha channel (PNG, no fill), so rounded corners and
 *   see-through regions show the page beneath instead of white boxes.
 * - `exclude` leaves out descendants captured as layers of their own (a fixed
 *   menu inside a modal), which the clone would otherwise draw in the wrong
 *   place.
 */
export async function captureElement(
  element: Element,
  options: {
    scale?: number;
    quality?: number;
    transparent?: boolean;
    exclude?: ReadonlySet<Element>;
    resourceTimeoutMs?: number;
    signal?: AbortSignal;
    /** Canvas color behind a non-transparent capture. Defaults to `pageBackground()`. */
    backgroundColor?: string;
  } = {},
): Promise<ScreenshotData | null> {
  if (typeof window === "undefined") return null;
  if (options.signal?.aborted) throw new CaptureAbortedError();
  // The capture library renders an <svg> ROOT as an empty image (it draws the
  // same svg fine as a child), so an SVG layer is captured through a wrapper of
  // our own: a copy of it, pinned in place, in a throwaway container. The host's
  // node is never moved or changed.
  if (element instanceof SVGElement && !(element.parentElement?.hasAttribute("data-aif-svg-wrap"))) {
    const { width, height } = layoutSize(element);
    const wrap = document.createElement("div");
    wrap.setAttribute("data-aif-svg-wrap", "");
    wrap.setAttribute("aria-hidden", "true");
    wrap.style.cssText = `position:fixed;left:-100000px;top:0;width:${width}px;height:${height}px;pointer-events:none`;
    const copy = element.cloneNode(true) as SVGElement;
    copy.style.position = "static";
    copy.style.inset = "auto";
    copy.style.margin = "0";
    copy.setAttribute("width", String(width));
    copy.setAttribute("height", String(height));
    wrap.appendChild(copy);
    document.body.appendChild(wrap);
    try {
      return await captureElement(wrap, options);
    } finally {
      wrap.remove();
    }
  }
  const scale = options.scale ?? Math.min(window.devicePixelRatio || 1, 2);
  const quality = options.quality ?? 0.92;
  const transparent = options.transparent ?? false;
  const exclude = options.exclude;
  try {
    const { width, height } = layoutSize(element);
    const canvas = await rasterize(
      element,
      {
        scale,
        backgroundColor: transparent ? null : options.backgroundColor ?? pageBackground(element.ownerDocument),
        timeout: options.resourceTimeoutMs ?? 8000,
        features: { restoreScrollPosition: true },
        ...(width > 0 && height > 0 ? { width, height } : {}),
        style: OVERLAY_CLONE_STYLE,
        onCloneEachNode: makeCloneHandler({ redact: true, signal: options.signal }),
        filter: (node: Node) => {
          if (!(node instanceof Element) || node === element) return true;
          if (exclude?.has(node)) return false;
          return !(node.matches(NEVER_CAPTURE) || node.matches(TRANSIENT) || node.matches(PICTURE_SOURCES));
        },
      },
      options.signal,
    );
    const dataUrl = transparent
      ? canvas.toDataURL("image/png")
      : canvas.toDataURL("image/jpeg", quality);
    if (!dataUrl || dataUrl.length < 100) return null;
    return { dataUrl, width: canvas.width, height: canvas.height, capturedAt: Date.now() };
  } catch (error) {
    // A cancel must stop the whole report, not just this one layer.
    if (error instanceof CaptureAbortedError) throw error;
    return null;
  }
}

/** In the browser's top layer: a modal `<dialog>` or an open popover. */
function isTopLayer(el: Element): boolean {
  try {
    if (el.tagName === "DIALOG" && el.matches(":modal")) return true;
  } catch {
    if (el.tagName === "DIALOG" && (el as HTMLDialogElement).open) return true;
  }
  try {
    return el.matches(":popover-open");
  } catch {
    return false;
  }
}

/** Parse `rgb()/rgba()` from computed style; null for anything else. */
function parseColor(value: string): { r: number; g: number; b: number; a: number } | null {
  const m = value.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)/);
  if (!m) return null;
  let a = 1;
  if (m[4] !== undefined) a = m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a };
}

const isNone = (value: string | undefined): boolean => !value || value === "none";

/**
 * Makes `position: fixed` descendants position against THIS element instead of
 * the viewport — then they scroll and clip with it, and the page (or layer)
 * capture already draws them in the right place.
 */
function isContainingBlockForFixed(style: CSSStyleDeclaration): boolean {
  return (
    !isNone(style.transform) ||
    !isNone(style.translate) ||
    !isNone(style.scale) ||
    !isNone(style.rotate) ||
    !isNone(style.filter) ||
    !isNone(style.perspective) ||
    !isNone(style.backdropFilter) ||
    /paint|layout|strict|content/.test(style.contain || "") ||
    /transform|perspective|filter/.test(style.willChange || "")
  );
}

/** The element's children, and those of its open shadow root. */
function childElements(node: Element): Element[] {
  const children = Array.from(node.children);
  if (node.shadowRoot) children.push(...Array.from(node.shadowRoot.children));
  return children;
}

function parentOf(el: Element): Element | null {
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

interface FoundLayer {
  el: Element;
  /** The layer this one was found inside (a fixed menu in a modal), if any. */
  parent: Element | null;
}

/**
 * The layers a page capture drops, in document order.
 *
 * - Every outermost element with computed `position: fixed` or in the top layer,
 *   unless an ancestor is a containing block for it (a transform, filter, …),
 *   in which case it scrolls and clips with that ancestor and the page capture
 *   draws it right.
 * - Every `position: sticky` element: the page clone never scrolls, so nothing
 *   is ever "stuck" in it, and a scrolled page lost its sticky header.
 * - A fixed element with no box of its own — a toast region whose toasts are
 *   absolutely placed inside it, a `display: contents` wrapper — is looked
 *   THROUGH: its children are in the dropped layer too, and each is a layer.
 * - Inside a layer, the search continues: a fixed menu or a sticky footer inside
 *   a modal cannot be placed by the modal's own capture, so each is a layer of
 *   its own (unless the modal is a containing block for it, when the modal's
 *   capture already positions it relative to the modal).
 * - Open shadow roots are searched; SVG elements count.
 */
/**
 * `position: sticky` always counts as a layer the page capture cannot
 * trust — the clone is never scrolled, so nothing in it is ever "stuck",
 * and a scrolled page would lose its sticky header or column. Exported
 * as its own predicate so the rule is pinned by a plain unit test rather
 * than only by the pixel-level e2e specs that exercise it end to end.
 */
export function isStickyPosition(position: string): boolean {
  return position === "sticky";
}

function collectLayers(
  parent: Element,
  out: FoundLayer[],
  state: { containing: boolean; inDropped: boolean; within: Element | null },
): void {
  for (const child of childElements(parent)) {
    if (!(child instanceof HTMLElement || child instanceof SVGElement)) continue;
    if (child.matches(NEVER_CAPTURE)) continue;
    const style = getComputedStyle(child);
    if (style.display === "none") continue;

    const topLayer = isTopLayer(child);
    const fixed = style.position === "fixed" && !state.containing;
    const sticky = isStickyPosition(style.position);
    const isLayer = topLayer || fixed || sticky || state.inDropped;

    if (isLayer) {
      const r = child.getBoundingClientRect();
      if (r.width >= 4 && r.height >= 4) {
        out.push({ el: child, parent: state.within });
        collectLayers(child, out, {
          // A fixed descendant positions against this layer if it is a
          // containing block — then its clone places it already.
          containing: topLayer || fixed ? isContainingBlockForFixed(style) : state.containing || isContainingBlockForFixed(style),
          inDropped: false,
          within: child,
        });
        continue;
      }
      if (topLayer || fixed) {
        collectLayers(child, out, { containing: false, inDropped: true, within: state.within });
        continue;
      }
    }
    collectLayers(child, out, {
      containing: state.containing || isContainingBlockForFixed(style),
      inDropped: false,
      within: state.within,
    });
  }
}

/** Opacity inherited from ancestors (0-1). */
function ancestorOpacity(el: Element): number {
  let alpha = 1;
  for (let node = parentOf(el); node && node !== document.documentElement; node = parentOf(node)) {
    alpha *= parseFloat(getComputedStyle(node).opacity) || 0;
    if (alpha < 0.02) return 0;
  }
  return alpha;
}

/** On screen at all: visible, not see-through-to-nothing, and in the viewport. */
function isOnScreen(el: Element): boolean {
  if (el.matches(TRANSIENT)) return false;
  const style = getComputedStyle(el);
  if (style.visibility === "hidden" || (parseFloat(style.opacity) || 0) < 0.02) return false;
  const r = el.getBoundingClientRect();
  return r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
}

/** Creates a stacking context (the unit paint order is decided in). */
function createsStackingContext(style: CSSStyleDeclaration, parentStyle: CSSStyleDeclaration | null): boolean {
  if (style.position === "fixed" || style.position === "sticky") return true;
  if (style.zIndex !== "auto" && style.position !== "static") return true;
  if (
    style.zIndex !== "auto" &&
    parentStyle &&
    /flex|grid/.test(parentStyle.display)
  ) {
    return true;
  }
  if ((parseFloat(style.opacity) || 0) < 1) return true;
  if (isContainingBlockForFixed(style)) return true;
  if (style.isolation === "isolate") return true;
  if (style.mixBlendMode && style.mixBlendMode !== "normal") return true;
  if (!isNone(style.clipPath) || !isNone((style as unknown as { mask?: string }).mask)) return true;
  return false;
}

/**
 * Paint order as a path: the z-index of every stacking context from the
 * outermost down to the layer itself. Two layers compare level by level; the
 * first difference decides, and a tie falls back to document order — which is
 * how the browser breaks ties too. A single "outermost z-index" (the first
 * version) stacked Sonner's toasts upside down (they share their region's
 * z-index and are ordered by their own) and ignored `isolation: isolate`. The
 * top layer beats everything.
 */
function stackPath(el: Element): number[] {
  const path: number[] = [];
  for (let node: Element | null = el; node && node !== document.documentElement; node = parentOf(node)) {
    if (isTopLayer(node)) {
      path.unshift(Number.MAX_SAFE_INTEGER);
      break;
    }
    const style = getComputedStyle(node);
    const parent = parentOf(node);
    const parentStyle = parent ? getComputedStyle(parent) : null;
    if (createsStackingContext(style, parentStyle)) {
      path.unshift(style.zIndex === "auto" ? 0 : parseInt(style.zIndex, 10) || 0);
    }
  }
  return path;
}

function comparePaths(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) return a[i]! - b[i]!;
  }
  return 0;
}

/**
 * Is this layer painted UNDER some of the page's own content? A fixed full-page
 * background (a gradient, a video) under `position: relative` content is a
 * fixed element too — drawn on top of the page capture it would replace the
 * page. Sampled with the browser's own hit-testing: if page content (not this
 * layer, not another layer) is topmost at ANY sample point, the page paints over
 * this layer there, so drawing it on top would hide that content — it is left
 * to the page capture instead (right where it was on an unscrolled page; a
 * scrolled page loses a background rather than its content). Points where the
 * page is not hit-testable (a Radix modal's `pointer-events: none` body) prove
 * nothing and are skipped.
 */
function isBuriedUnderPage(el: Element, layers: ReadonlyArray<Element>): boolean {
  const r = el.getBoundingClientRect();
  const left = Math.max(0, r.left);
  const top = Math.max(0, r.top);
  const right = Math.min(window.innerWidth, r.right);
  const bottom = Math.min(window.innerHeight, r.bottom);
  if (right - left < 2 || bottom - top < 2) return false;
  const points: Array<[number, number]> = [
    [(left + right) / 2, (top + bottom) / 2],
    [left + (right - left) * 0.25, top + (bottom - top) * 0.25],
    [left + (right - left) * 0.75, top + (bottom - top) * 0.25],
    [left + (right - left) * 0.25, top + (bottom - top) * 0.75],
    [left + (right - left) * 0.75, top + (bottom - top) * 0.75],
  ];
  const root = el.getRootNode() as Document | ShadowRoot;
  for (const [x, y] of points) {
    const hits = (root.elementsFromPoint?.(x, y) ?? document.elementsFromPoint(x, y)).filter(
      (hit) => !hit.closest(NEVER_CAPTURE),
    );
    const top = hits[0];
    if (!top || top === document.documentElement || top === document.body) continue;
    if (top === el || el.contains(top)) continue;
    // Another layer on top is ordered by the stitch; PAGE content on top means
    // this layer is underneath the page.
    if (!layers.some((other) => other !== el && (other === top || other.contains(top)))) return true;
  }
  return false;
}

/**
 * A scrim: covers the viewport, holds nothing, and tints what is behind it.
 * Returns the colour to paint (background alpha × opacity), or null.
 */
function backdropFill(el: Element, alpha: number): string | null {
  if (el.childElementCount > 0 || (el.textContent ?? "").trim() !== "") return null;
  const r = el.getBoundingClientRect();
  if (r.left > 1 || r.top > 1 || r.right < window.innerWidth - 1 || r.bottom < window.innerHeight - 1) {
    return null;
  }
  const style = getComputedStyle(el);
  if (style.backgroundImage !== "none") return null;
  const bg = parseColor(style.backgroundColor);
  if (!bg) return null;
  const a = bg.a * (parseFloat(style.opacity) || 0) * alpha;
  if (a < 0.02) return null;
  return `rgba(${bg.r}, ${bg.g}, ${bg.b}, ${a.toFixed(3)})`;
}

const DIALOG_LIKE = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-modal]';

function isDialogLike(el: Element): boolean {
  return el.tagName === "DIALOG" || el.matches(DIALOG_LIKE) || el.querySelector(DIALOG_LIKE) !== null;
}

/** Resolve after `ms` with null — the loser of a race against a slow capture. */
const timeout = (ms: number) => new Promise<null>((resolve) => setTimeout(() => resolve(null), ms));

/**
 * Find the open layers the page capture cannot see and capture each one, with
 * its viewport rect, bottom-most first, so they can be stitched back on.
 *
 * MUST RUN BEFORE THE FEEDBACK UI OPENS — that is the whole point. Once the
 * widget's own modal is up, the reporter's modal can be covered or dismissed,
 * and then there is nothing left to capture.
 *
 * `selectors` adds opt-in markers on top of the computed-style search (Ask
 * Lou's `[data-chat-panel]`, `[data-feedback-overlay]`); they too must sit in a
 * dropped layer. Sensitive content is redacted on each clone (redaction.ts).
 */
export async function captureOverlays(
  selectors: string[] = DEFAULT_OVERLAY_SELECTORS,
  options: { scale?: number; signal?: AbortSignal } = {},
): Promise<OverlayShot[]> {
  if (typeof document === "undefined" || typeof window === "undefined") return [];
  if (options.signal?.aborted) throw new CaptureAbortedError();

  const found: FoundLayer[] = [];
  collectLayers(document.body, found, { containing: false, inDropped: false, within: null });
  // Opt-in markers inside a fixed layer that no found layer already covers.
  for (const selector of selectors) {
    try {
      document.querySelectorAll(selector).forEach((el) => {
        if (found.some((f) => f.el === el || f.el.contains(el))) return;
        if (el.closest(NEVER_CAPTURE)) return;
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) return;
        for (let node = parentOf(el); node && node !== document.body; node = parentOf(node)) {
          if (getComputedStyle(node).position === "fixed" || isTopLayer(node)) {
            found.push({ el, parent: null });
            return;
          }
        }
      });
    } catch {
      /* a bad caller selector must not sink the capture */
    }
  }

  const all = found.map((f) => f.el);
  const candidates = found
    .filter((f) => isOnScreen(f.el))
    .map((f, order) => ({ ...f, order, alpha: ancestorOpacity(f.el), path: stackPath(f.el) }))
    // Under the page's own background: never visible, and drawing it on top
    // would cover the page.
    .filter((c) => c.alpha > 0 && (c.path[0] ?? 0) >= 0)
    // Under some of the page's own content (only top-level, non-dialog
    // layers — a nested one is inside its parent's capture anyway, and a
    // dialog is the very thing being reported).
    .filter((c) => c.parent !== null || isTopLayer(c.el) || isDialogLike(c.el) || !isBuriedUnderPage(c.el, all))
    .sort((a, b) => comparePaths(a.path, b.path) || a.order - b.order);

  if (candidates.length > MAX_LAYERS) {
    console.warn(
      `[feedback] ${candidates.length} layers on screen; capturing the top ${MAX_LAYERS}, the rest are left as the page capture draws them`,
    );
    candidates.splice(0, candidates.length - MAX_LAYERS);
  }

  const kept = new Set(candidates.map((c) => c.el));
  const hasBackdrop =
    candidates.some((c) => backdropFill(c.el, c.alpha) !== null) || candidates.some((c) => isTopLayer(c.el));

  const shots = await Promise.all(
    candidates.map(async (c): Promise<OverlayShot | null> => {
      const r = c.el.getBoundingClientRect();
      const rect = { left: r.left, top: r.top, width: r.width, height: r.height };
      const fill = backdropFill(c.el, c.alpha);
      if (fill) {
        return {
          dataUrl: "",
          width: 0,
          height: 0,
          rect,
          fill,
          backdropColor: null,
          isBackdrop: true,
          isModal: false,
          alpha: 1,
          element: c.el,
        };
      }
      let backdropColor: string | null = null;
      if (c.el.tagName === "DIALOG" && isTopLayer(c.el)) {
        const bd = parseColor(getComputedStyle(c.el, "::backdrop").backgroundColor);
        if (bd && bd.a > 0.02) backdropColor = `rgba(${bd.r}, ${bd.g}, ${bd.b}, ${bd.a})`;
      }
      // Nested layers are captured on their own; keep them out of this clone.
      const nested = new Set(candidates.filter((o) => o.parent === c.el && kept.has(o.el)).map((o) => o.el));
      const shot = await Promise.race([
        captureElement(c.el, {
          scale: options.scale,
          transparent: true,
          exclude: nested,
          resourceTimeoutMs: LAYER_RESOURCE_TIMEOUT_MS,
          signal: options.signal,
        }),
        timeout(LAYER_BUDGET_MS),
      ]);
      if (!shot) {
        console.warn("[feedback] a layer could not be captured in time; the page capture draws it instead");
        return null;
      }
      return {
        dataUrl: shot.dataUrl,
        width: shot.width,
        height: shot.height,
        rect,
        fill: null,
        backdropColor,
        isBackdrop: false,
        isModal:
          isDialogLike(c.el) &&
          (hasBackdrop || c.el.matches('[aria-modal="true"], [data-modal], [role="alertdialog"]')),
        alpha: c.alpha,
        element: c.el,
      };
    }),
  );
  return shots.filter((s): s is OverlayShot => s !== null);
}

/**
 * Draw the captured layers back onto the page screenshot at their viewport
 * positions, bottom-most first — so a backdrop dims exactly what it dimmed on
 * screen (the page, and a chat panel under it) and a modal sits bright on top.
 * The page screenshot IS the viewport, so viewport rects line up directly; the
 * scale is DERIVED from the canvas actually produced (a recomputed ratio drew
 * layers at the wrong size in the sibling project).
 */
export async function stitchOverlays(
  main: ScreenshotData,
  overlays: OverlayShot[],
  scale?: number,
): Promise<ScreenshotData> {
  if (overlays.length === 0 || typeof document === "undefined") return main;

  const loadImage = (src: string): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("image failed to decode"));
      img.src = src;
    });

  try {
    const mainImg = await loadImage(main.dataUrl);
    const canvas = document.createElement("canvas");
    canvas.width = mainImg.width;
    canvas.height = mainImg.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return main;

    ctx.drawImage(mainImg, 0, 0);
    const s = scale ?? mainImg.width / window.innerWidth;

    for (const layer of overlays) {
      if (layer.backdropColor) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = layer.backdropColor;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      const x = Math.round(layer.rect.left * s);
      const y = Math.round(layer.rect.top * s);
      const w = Math.round(layer.rect.width * s);
      const h = Math.round(layer.rect.height * s);
      if (layer.fill) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = layer.fill;
        ctx.fillRect(x, y, w, h);
        continue;
      }
      try {
        const img = await loadImage(layer.dataUrl);
        ctx.globalAlpha = layer.alpha ?? 1;
        ctx.drawImage(img, x, y, w, h);
      } catch {
        /* one undecodable layer must not cost the others */
      }
    }
    ctx.globalAlpha = 1;

    return { ...encodeJpegWithinBudget(canvas, 0.92), capturedAt: Date.now() };
  } catch {
    // Stitching is an enhancement; a failure falls back to the page screenshot.
    return main;
  }
}

// ---------------------------------------------------------------------------
// The whole page (0.6.0)
// ---------------------------------------------------------------------------
//
// "Whole page" is the second picture a report can send, for a report about
// things too far apart for one screen: a number off to the side of a wide
// table, the top and the bottom of a long list. It is the page's main
// scrolling panel (or the window, when the page itself scrolls) copied in
// full, scrolled-out rows and columns included. Ported from a sibling app's
// fix and adapted to this capture: the sibling app
// measures and empties the page itself before copying; here the library's
// own filter leaves out what a band doesn't need, and the overlays the
// screen picture stitches back on are simply left out (a modal over the page
// isn't the page).

/**
 * How long the whole page may take. It copies every row and column, so it is
 * much slower than the screen picture (a sibling app's biggest table, tens of
 * thousands of elements, takes about 45 seconds on a fast PC). It runs while
 * the feedback window is already open and blocks nothing.
 */
export const WHOLE_PAGE_TIME_LIMIT_MS = 90_000;

/** Below this window width (a phone's) the whole page isn't offered. */
export const WHOLE_PAGE_MIN_VIEWPORT_WIDTH = 768;

/** A canvas this size is safe in every browser; a bigger page is scaled down to fit. */
const WHOLE_PAGE_MAX_PIXELS = 24_000_000;
const WHOLE_PAGE_MAX_SIDE = 16_384;

/** Below this share of the screen, a scrolling box is a list or a menu, not the page's main panel. */
const WHOLE_PAGE_MIN_SCREEN_SHARE = 0.15;

/**
 * The most elements one band of the whole page copies. Chrome draws a copy
 * with too much in it as nothing at all (in a sibling app, 3,200 elements drew fine,
 * 37,000 came out white), so a big page is copied in bands and stacked.
 */
const WHOLE_PAGE_BAND_ELEMENTS = 6_000;

/**
 * How long an image still loading (and the finished copy, an SVG image of
 * its own) is waited on. Longer than the screen picture's 3 seconds: images
 * below the fold only start loading now, a band's copy is big, and nobody is
 * waiting on a spinner.
 */
const WHOLE_PAGE_RESOURCE_TIMEOUT_MS = 10_000;

/** What the "Whole page" picture copies in full. */
export interface WholePageTarget {
  /** The page's scrolling panel, or null for the window itself. */
  element: HTMLElement | null;
  /** Its full size in CSS pixels, scrolled-out parts included. */
  width: number;
  height: number;
  /** Its label on the page (a `role="region"` with an `aria-label`), if it has one. */
  label: string | null;
}

/** A box that scrolls, with how much of it is on the screen. */
export interface ScrollingBox {
  visibleArea: number;
}

const SCROLLS = /^(auto|scroll|overlay)$/;

/**
 * The page's main panel among the boxes that scroll: the one taking up most
 * of the screen. One under 15% of the screen (a list, a menu) isn't the page.
 */
export function pickMainScroller<T extends ScrollingBox>(
  boxes: readonly T[],
  viewport: { width: number; height: number },
): T | null {
  let best: T | null = null;
  for (const box of boxes) if (!best || box.visibleArea > best.visibleArea) best = box;
  if (!best) return null;
  return best.visibleArea >= viewport.width * viewport.height * WHOLE_PAGE_MIN_SCREEN_SHARE ? best : null;
}

/**
 * What "Whole page" copies: the window when the page itself scrolls, else
 * the panel that scrolls (an app that keeps the page still and scrolls one
 * panel: a statement, a table, a feed). Null when everything is already on
 * the screen, or in no browser. The widget's own window is never a candidate.
 */
export function findWholePageTarget(): WholePageTarget | null {
  if (typeof document === "undefined" || !document.body) return null;
  const root = document.documentElement;
  const viewport = { width: root.clientWidth, height: root.clientHeight };
  if (viewport.width <= 0 || viewport.height <= 0) return null;
  if (root.scrollHeight > root.clientHeight + 1 || root.scrollWidth > root.clientWidth + 1) {
    return { element: null, width: root.scrollWidth, height: root.scrollHeight, label: null };
  }
  const scrollers: (ScrollingBox & { element: HTMLElement })[] = [];
  for (const element of [document.body, ...Array.from(document.body.querySelectorAll<HTMLElement>("*"))]) {
    if (!(element instanceof HTMLElement)) continue;
    // Sizes first: cheap to read, and most elements don't overflow.
    const overflowsX = element.scrollWidth > element.clientWidth + 1;
    const overflowsY = element.scrollHeight > element.clientHeight + 1;
    if (!overflowsX && !overflowsY) continue;
    if (element.closest(NEVER_CAPTURE)) continue;
    const style = getComputedStyle(element);
    const scrolls = (overflowsX && SCROLLS.test(style.overflowX)) || (overflowsY && SCROLLS.test(style.overflowY));
    if (!scrolls) continue;
    const r = element.getBoundingClientRect();
    const seenWidth = Math.min(viewport.width, r.right) - Math.max(0, r.left);
    const seenHeight = Math.min(viewport.height, r.bottom) - Math.max(0, r.top);
    scrollers.push({ element, visibleArea: Math.max(0, seenWidth) * Math.max(0, seenHeight) });
  }
  const main = pickMainScroller(scrollers, viewport);
  if (!main) return null;
  const label = main.element.closest('[role="region"][aria-label]')?.getAttribute("aria-label")?.trim() || null;
  return { element: main.element, width: main.element.scrollWidth, height: main.element.scrollHeight, label };
}

/**
 * The scale of the whole-page picture: as sharp as the screen picture when
 * it fits (the pixel ratio, at most 2), smaller when the page is too big for
 * a canvas (24 million pixels, 16,384 on a side).
 */
export function wholePageScale(width: number, height: number, devicePixelRatio: number): number {
  const sharp = Math.min(devicePixelRatio || 1, 2);
  const byPixels = Math.sqrt(WHOLE_PAGE_MAX_PIXELS / Math.max(1, width * height));
  const bySide = WHOLE_PAGE_MAX_SIDE / Math.max(1, width, height);
  return Math.min(sharp, byPixels, bySide);
}

/**
 * The bands a page this tall is copied in, top to bottom, so each holds about
 * 6,000 elements (taking them as spread evenly). One band for most pages.
 */
export function wholePageBands(height: number, elementCount: number): { top: number; bottom: number }[] {
  const count = Math.max(1, Math.ceil(elementCount / WHOLE_PAGE_BAND_ELEMENTS));
  const bandHeight = Math.max(1, Math.ceil(height / count));
  const bands: { top: number; bottom: number }[] = [];
  for (let top = 0; top < height; top += bandHeight) bands.push({ top, bottom: Math.min(height, top + bandHeight) });
  return bands.length > 0 ? bands : [{ top: 0, bottom: Math.max(0, height) }];
}

/**
 * The copy of the scrolling box, opened up to show all of it. The library
 * moves a scrolled box's children back by its scroll (`restoreScrollPosition`,
 * which is what the screen picture wants); in a full-size copy that would cut
 * off the top and the left, so it is undone here, on the copy only.
 */
export function expandScrollClone(clone: HTMLElement, scroll: { x: number; y: number }): void {
  clone.style.setProperty("overflow", "visible", "important");
  clone.style.setProperty("max-width", "none", "important");
  clone.style.setProperty("max-height", "none", "important");
  if (scroll.x === 0 && scroll.y === 0) return;
  for (const child of Array.from(clone.children)) {
    if (!(child instanceof HTMLElement)) continue;
    const matrix = new DOMMatrix(child.style.transform);
    matrix.e += scroll.x;
    matrix.f += scroll.y;
    if (matrix.isIdentity) child.style.removeProperty("transform");
    else child.style.setProperty("transform", matrix.toString());
  }
}

/**
 * Lays the copy out at the page's full size and scales it to the picture's,
 * so the library's SVG is only as big as the picture. A band further down
 * (`bandTop`, in CSS pixels) is moved up into the SVG's frame.
 */
export function shrinkCopy(
  clone: HTMLElement,
  full: { width: number; height: number },
  scale: number,
  bandTop = 0,
): void {
  clone.style.setProperty("width", `${full.width}px`, "important");
  clone.style.setProperty("height", `${full.height}px`, "important");
  clone.style.setProperty("transform-origin", "0 0", "important");
  clone.style.setProperty(
    "transform",
    bandTop === 0 ? `scale(${scale})` : `scale(${scale}) translateY(${-bandTop}px)`,
    "important",
  );
}

/**
 * The layers the whole page leaves out: every `position: fixed` or top-layer
 * layer in `scope` (a modal and its backdrop, a menu, a toast, a fixed
 * header). Unscrolled at full size, the copy has no screen for them to be
 * fixed to: a backdrop would dim the whole page and a modal would sit in its
 * middle. The screen picture is the one that shows them. Sticky elements stay:
 * in an unscrolled copy they already sit where they belong.
 */
function wholePageLeftOut(scope: Element): Set<Element> {
  const found: FoundLayer[] = [];
  // A panel that is a containing block for fixed descendants (a transform, a
  // filter) carries them with it: its copy already places them.
  const containing = scope !== document.body && isContainingBlockForFixed(getComputedStyle(scope));
  collectLayers(scope, found, { containing, inDropped: false, within: null });
  const leftOut = new Set<Element>();
  for (const layer of found) {
    if (layer.parent !== null) continue;
    if (isStickyPosition(getComputedStyle(layer.el).position)) continue;
    leftOut.add(layer.el);
  }
  return leftOut;
}

/**
 * The elements with something inside `band` (screen coordinates, top and
 * bottom): an element whose box is in it, and every ancestor of one. The rest
 * of a band's copy is emptied (each outermost such element kept as an empty
 * box of its own size, so nothing moves), which keeps each band's copy small
 * enough for the browser to draw.
 */
function elementsInBand(root: Element, band: { top: number; bottom: number }): WeakSet<Element> {
  const elements = Array.from(root.getElementsByTagName("*"));
  const inBand = new WeakSet<Element>();
  inBand.add(root);
  // Last to first: every element comes before its descendants in document
  // order, so a child's answer is known before its parent's.
  for (let i = elements.length - 1; i >= 0; i--) {
    const element = elements[i]!;
    let shows = inBand.has(element);
    if (!shows) {
      const r = element.getBoundingClientRect();
      shows = (r.width > 0 || r.height > 0) && r.bottom > band.top && r.top < band.bottom;
    }
    if (!shows) continue;
    inBand.add(element);
    if (element.parentElement) inBand.add(element.parentElement);
  }
  return inBand;
}

/**
 * The "Whole page" picture: the page's scrolling panel (or the window, when
 * the page itself scrolls) copied in full, scrolled-out rows and columns
 * included. Null when nothing is out of sight. Taken after the feedback
 * window has opened (the screen picture stays fast), with the window itself,
 * and every fixed layer, left out; sensitive fields are blanked as in every
 * picture. Encoded under the upload cap.
 *
 * Throws `CaptureAbortedError` when `signal` fires; the time limit is the
 * caller's (`WHOLE_PAGE_TIME_LIMIT_MS`).
 */
export async function captureWholePage(
  options: { signal?: AbortSignal; excludeSelectors?: string[] } = {},
): Promise<WholePageScreenshot | null> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error("screenshot capture only runs in the browser");
  }
  const { signal } = options;
  if (signal?.aborted) throw new CaptureAbortedError();

  const target = findWholePageTarget();
  if (!target) return null;
  const panel = target.element;
  const root = panel ?? document.documentElement;
  const scroll = { x: root.scrollLeft, y: root.scrollTop };
  const scale = wholePageScale(target.width, target.height, window.devicePixelRatio || 1);
  // The picture's own size: the library draws its SVG at the size it's
  // given, so the copy is shrunk inside the SVG instead of after.
  const outWidth = Math.max(1, Math.round(target.width * scale));
  const outHeight = Math.max(1, Math.round(target.height * scale));
  const excludeSelectors = [
    NEVER_CAPTURE,
    TRANSIENT,
    PICTURE_SOURCES,
    "[data-radix-popper-content-wrapper]",
    ...(options.excludeSelectors ?? []),
  ];
  const leftOut = wholePageLeftOut(panel ?? document.body);
  const bands = wholePageBands(target.height, root.getElementsByTagName("*").length);
  // Where the copied content starts on the screen, for placing each band.
  const contentTop = panel ? panel.getBoundingClientRect().top + panel.clientTop - panel.scrollTop : -window.scrollY;
  const background = pageBackground();

  const copyBand = async (band: { top: number; bottom: number }): Promise<HTMLCanvasElement> => {
    const inBand =
      bands.length > 1 ? elementsInBand(root, { top: contentTop + band.top, bottom: contentTop + band.bottom }) : null;
    return rasterize(
      root,
      {
        scale: 1,
        width: outWidth,
        height: Math.max(1, Math.round(band.bottom * scale) - Math.round(band.top * scale)),
        backgroundColor: background,
        timeout: WHOLE_PAGE_RESOURCE_TIMEOUT_MS,
        features: { restoreScrollPosition: true },
        onCloneEachNode: makeCloneHandler({ redact: true, signal }),
        onCloneNode: (clone: Node) => {
          if (!(clone instanceof HTMLElement)) return;
          expandScrollClone(clone, scroll);
          shrinkCopy(clone, target, scale, band.top);
        },
        filter: (node: Node) => {
          // Outside this band: kept as an empty box, so nothing below moves up.
          const parent = node.parentElement;
          if (inBand && parent && !inBand.has(parent)) return false;
          if (!(node instanceof Element)) return true;
          if (leftOut.has(node)) return false;
          return !matchesAny(node, excludeSelectors);
        },
      },
      signal,
    );
  };

  const putBackLazyImages = askForLazyImages();
  try {
    let canvas: HTMLCanvasElement;
    if (bands.length === 1) {
      canvas = await copyBand(bands[0]!);
    } else {
      canvas = document.createElement("canvas");
      canvas.width = outWidth;
      canvas.height = outHeight;
      const drawing = canvas.getContext("2d");
      if (!drawing) throw new Error("no canvas for the whole page");
      drawing.fillStyle = background;
      drawing.fillRect(0, 0, outWidth, outHeight);
      for (const band of bands) {
        if (signal?.aborted) throw new CaptureAbortedError();
        drawing.drawImage(await copyBand(band), 0, Math.round(band.top * scale));
      }
    }
    return { ...encodeJpegWithinBudget(canvas, 0.85), capturedAt: Date.now(), label: target.label };
  } finally {
    putBackLazyImages();
  }
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(",");
  const mime = parts[0]?.match(/:(.*?);/)?.[1] ?? "image/jpeg";
  const binary = atob(parts[1] ?? "");
  let n = binary.length;
  const bytes = new Uint8Array(n);
  while (n--) bytes[n] = binary.charCodeAt(n);
  return new Blob([bytes], { type: mime });
}

/** A capture that produced (almost) nothing is a failure, not a screenshot. */
export function isUsableScreenshot(dataUrl: string | undefined): dataUrl is string {
  return !!dataUrl && dataUrl.length > 100 && dataUrl.startsWith("data:image/");
}
