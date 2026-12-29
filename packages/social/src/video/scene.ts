/**
 * SCENES: AN APP'S OWN MOVING PICTURE, AS A POST (social 0.8).
 *
 * A card video (./render.ts `makeCardVideo`) moves the parts of a signed card. A scene is
 * the app's own: a little stage it draws itself (a canvas, its characters as live SVG, an
 * effects layer over them), with a loop length, and two things it can do:
 *
 *   seek(t)      put the stage at `t` seconds from the start, there and then
 *   snapshot()   the stage as it looks now, as one picture
 *
 * The package does the rest: a live preview with a time bar (`<ScenePlayer>` in ./ui), a
 * picture of any moment, and the video (`makeSceneVideo`), made frame by frame on the
 * scene's own clock, so a frame is exactly the moment it says, however long it took to
 * draw. Built from a fan site's LinkedIn post (Nov 2026): two keepers, a rooster that
 * crosses from one world into the other, lightning, and a foot from the sky.
 *
 * Browser-only, like the rest of ./video.
 */

export interface Scene {
  /** The stage's own size, in CSS pixels: a video is made at this size unless told otherwise. */
  readonly width: number;
  readonly height: number;
  /** One loop, in seconds. A video is a whole number of loops, so it repeats with no seam. */
  readonly loop: number;
  /** Puts the stage at `t` seconds from the start (draw it, set its characters' faces). Synchronous. */
  readonly seek: (t: number) => void;
  /** The stage as it looks now, as one picture (`snapshotStage` does this for a stage of layers). */
  readonly snapshot: () => Promise<CanvasImageSource>;
}

export interface SceneSpec {
  /** Frames a second. Keep it at 23 or more: TikTok and Instagram refuse slower video. */
  readonly fps: number;
  /** How many times the loop plays in the video. */
  readonly loops: number;
}

/** 30 frames a second, two loops: long enough to see it come round, short enough to post. */
export const DEFAULT_SCENE: SceneSpec = { fps: 30, loops: 2 };

/** How many frames a video of `loops` loops takes. The last frame stops short of the loop's end, so it wraps cleanly. */
export function sceneFrames(loop: number, spec: SceneSpec = DEFAULT_SCENE): number {
  if (!(loop > 0)) throw new Error("A scene's loop must be longer than nothing.");
  return Math.max(1, Math.round(loop * Math.max(1, Math.round(spec.loops)) * spec.fps));
}

// ---- Taking over the page's clocks -------------------------------------------------------------

/**
 * The page's clocks, held by the video while it's made (`takeClocks`):
 *
 *   tick(t)     the frame's time: performance.now() says `t`, and every animation-frame
 *               callback waiting (a character's own motion loop, say) runs once, at `t`
 *   settle(t)   after the scene has been put at `t`: every CSS and Web animation on the
 *               page paused at its own age, `t` less the frame it first appeared in, so a
 *               blink loops on and a hop that a new face set off plays from its start
 *   release()   everything back as it was, the paused animations playing again, and any
 *               waiting callbacks handed to the real requestAnimationFrame
 */
export interface SceneClock {
  readonly tick: (t: number) => void;
  readonly settle: (t: number) => void;
  readonly release: () => void;
}

/** What `takeClocks` reaches for, so a test can hand it its own. */
export interface ClockHost {
  readonly performance: { now(): number };
  requestAnimationFrame: (callback: FrameRequestCallback) => number;
  cancelAnimationFrame: (handle: number) => void;
  readonly document?: { getAnimations?(): Animation[] };
}

/**
 * Takes over the page's clocks for a frame-by-frame render (see `SceneClock`). Without it, a
 * character that moves on requestAnimationFrame or CSS animations moves on wall time while
 * the frames are drawn, slower or faster than the video plays.
 */
export function takeClocks(host: ClockHost = globalThis as unknown as ClockHost): SceneClock {
  const perf = host.performance;
  const hadNow = Object.prototype.hasOwnProperty.call(perf, "now");
  const ownNow = hadNow ? perf.now : undefined;
  const realNow = perf.now.bind(perf);
  const base = realNow();
  let fake = base;
  Object.defineProperty(perf, "now", { configurable: true, writable: true, value: () => fake });

  const realRaf = host.requestAnimationFrame;
  const realCancel = host.cancelAnimationFrame;
  const waiting = new Map<number, FrameRequestCallback>();
  let handle = 0;
  host.requestAnimationFrame = (callback) => {
    handle += 1;
    waiting.set(handle, callback);
    return handle;
  };
  host.cancelAnimationFrame = (h) => {
    waiting.delete(h);
  };

  const born = new WeakMap<Animation, number>();
  const paused = new Set<Animation>();
  let released = false;

  return {
    tick(t) {
      fake = base + t * 1000;
      const due = [...waiting.values()];
      waiting.clear();
      for (const callback of due) callback(fake);
    },
    settle(t) {
      for (const animation of host.document?.getAnimations?.() ?? []) {
        if (!born.has(animation)) born.set(animation, t);
        try {
          animation.pause();
          animation.currentTime = (t - born.get(animation)!) * 1000;
          paused.add(animation);
        } catch {
          // An animation that won't seek (finished and removed) simply keeps its own time.
        }
      }
    },
    release() {
      if (released) return;
      released = true;
      if (hadNow) Object.defineProperty(perf, "now", { configurable: true, writable: true, value: ownNow });
      else delete (perf as { now?: unknown }).now;
      host.requestAnimationFrame = realRaf;
      host.cancelAnimationFrame = realCancel;
      for (const animation of paused) {
        try {
          animation.play();
        } catch {
          // Gone from the page: nothing to play.
        }
      }
      for (const callback of waiting.values()) realRaf.call(host, callback);
      waiting.clear();
    },
  };
}

// ---- Flattening a live stage to one picture -----------------------------------------------------

/** The properties a drawing needs written onto it to look the same as a picture on its own. */
const BAKED = [
  "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "opacity", "fill-opacity", "stroke-opacity",
  "visibility", "transform", "filter", "mix-blend-mode", "fill-rule", "clip-path", "mask", "paint-order", "stop-color", "stop-opacity",
  "font-family", "font-size", "font-weight", "font-style", "letter-spacing", "text-anchor", "dominant-baseline",
] as const;

/** Parts that draw nothing themselves and must never be dropped, whatever their display says. */
const DEFINITIONS = "defs, clipPath, mask, linearGradient, radialGradient, pattern, filter, symbol, marker";

/**
 * A live SVG drawing as it looks this instant, as standalone markup: every style it gets from
 * the page's stylesheets written onto it, and what isn't showing left out. An SVG drawn as an
 * image is a document of its own and sees none of the page's CSS, so a character styled by
 * class (and by its mood, its night look) would come out black without this.
 */
export function bakeSvg(svg: SVGSVGElement, width?: number, height?: number): string {
  const view = svg.ownerDocument.defaultView;
  if (!view) throw new Error("The drawing isn't on a page.");
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const from = [svg, ...Array.from(svg.querySelectorAll("*"))];
  const to = [clone, ...Array.from(clone.querySelectorAll("*"))];
  const gone: Element[] = [];
  from.forEach((el, i) => {
    const out = to[i]!;
    const cs = view.getComputedStyle(el);
    if (cs.display === "none" && !el.closest(DEFINITIONS)) {
      gone.push(out);
      return;
    }
    const parts: string[] = [];
    for (const p of BAKED) {
      const v = cs.getPropertyValue(p);
      if (v) parts.push(`${p}:${v}`);
    }
    if (cs.transform && cs.transform !== "none") parts.push(`transform-origin:${cs.transformOrigin}`, `transform-box:${cs.getPropertyValue("transform-box")}`);
    out.removeAttribute("class");
    out.setAttribute("style", parts.join(";"));
  });
  for (const el of gone) el.remove();
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  if (width) clone.setAttribute("width", String(width));
  if (height) clone.setAttribute("height", String(height));
  return new XMLSerializer().serializeToString(clone);
}

/** A live SVG drawing as a picture, this instant (`bakeSvg`, loaded). */
export function svgPicture(svg: SVGSVGElement, width: number, height: number): Promise<HTMLImageElement> {
  const markup = bakeSvg(svg, width, height);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("A drawing on the stage couldn't be made into a picture."));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  });
}

/**
 * A stage of layers as one picture: its children, bottom to top in page order, each where it
 * sits (a canvas copied, a picture drawn, an SVG drawing, or a box holding one, baked), at the
 * stage's own size, whatever CSS scale the stage is shown at. Hidden layers are left out.
 */
export async function snapshotStage(stage: HTMLElement): Promise<HTMLCanvasElement> {
  const width = stage.offsetWidth;
  const height = stage.offsetHeight;
  const out = stage.ownerDocument.createElement("canvas");
  out.width = width;
  out.height = height;
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("This browser has no canvas to draw the picture on.");
  const view = stage.ownerDocument.defaultView!;
  const box = stage.getBoundingClientRect();
  const scale = width ? box.width / width : 1;
  for (const el of Array.from(stage.children)) {
    const cs = view.getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    const r = el.getBoundingClientRect();
    const x = (r.left - box.left) / scale;
    const y = (r.top - box.top) / scale;
    const w = r.width / scale;
    const h = r.height / scale;
    if (!w || !h) continue;
    ctx.globalAlpha = Number(cs.opacity || 1);
    if (el instanceof HTMLCanvasElement || el instanceof HTMLImageElement) ctx.drawImage(el, x, y, w, h);
    else {
      const svg = el instanceof SVGSVGElement ? el : el.querySelector("svg");
      if (svg) ctx.drawImage(await svgPicture(svg, Math.round(w), Math.round(h)), x, y, w, h);
    }
  }
  ctx.globalAlpha = 1;
  return out;
}
