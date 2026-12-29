"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Scene } from "../video/scene.js";
import { SocialStyles } from "./styles.js";

/**
 * <ScenePlayer> (social 0.8): an app's own moving picture (../video/scene.ts), shown live at
 * the column's width with a time bar under it, and made into a post from there: Copy picture
 * (the moment showing, onto the clipboard, or shown to copy by hand), Make a video (the whole
 * loop, frame by frame on the scene's own clock, ../video/render.ts `makeSceneVideo`), then
 * Download video.
 *
 * The app renders its stage as this component's children, at the scene's own size, and builds
 * the scene from it (its `seek` draws the stage, its `snapshot` flattens it: `snapshotStage`
 * does that for a stage of layers). Until the scene exists (the stage hasn't mounted), the
 * player shows the stage and waits.
 */

type Made = { readonly kind: "made"; readonly url: string; readonly name: string; readonly seconds: number };
type State = { readonly kind: "idle" } | { readonly kind: "making"; readonly done: number } | Made | { readonly kind: "failed"; readonly message: string };

export interface ScenePlayerProps {
  /** The scene, once the stage is up; null until then. */
  readonly scene: Scene | null;
  /** The stage itself, at the scene's own size. */
  readonly children: ReactNode;
  /** The stage's size before the scene exists (the scene's own once it does). */
  readonly width: number;
  readonly height: number;
  /** The video's file name, without ".mp4" ("post"). */
  readonly name: string;
  /** How many times the loop plays in the video (default 2). */
  readonly loops?: number;
  /** Frames a second (default 30). */
  readonly fps?: number;
  /** Words for the picture's readers ("Two barkeeps behind their bars"). */
  readonly label?: string;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

export function ScenePlayer({ scene, children, width, height, name, loops = 2, fps = 30, label }: ScenePlayerProps) {
  const frame = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [state, setState] = useState<State>({ kind: "idle" });
  const [still, setStill] = useState<{ url: string; copied: boolean } | null>(null);
  const [able, setAble] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const urls = useRef<string[]>([]);
  const making = state.kind === "making";
  const loop = scene?.loop ?? 1;
  const w = scene?.width ?? width;
  const h = scene?.height ?? height;

  // The stage at the column's width, whatever the column is.
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const fit = () => setScale(el.clientWidth / w);
    fit();
    const watch = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    watch?.observe(el);
    return () => watch?.disconnect();
  }, [w]);

  // Whether this browser can make the video at this size.
  useEffect(() => {
    let live = true;
    import("../video/render.js")
      .then((m) => m.canMakeVideo(w, h))
      .then((ok) => live && setAble(ok))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [w, h]);

  // The clock: time runs while it plays, and stands still while a video is made (the video holds the clocks then).
  useEffect(() => {
    if (!scene || !playing || making) return;
    let last = performance.now();
    let raf = requestAnimationFrame(function step(now) {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setT((prev) => (prev + dt) % scene.loop);
      raf = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(raf);
  }, [scene, playing, making]);

  // The stage at the time on the bar.
  useLayoutEffect(() => {
    if (scene && !making) scene.seek(t);
  }, [scene, t, making]);

  // Pictures and videos live in memory: let them go with the player.
  useEffect(
    () => () => {
      abort.current?.abort();
      for (const url of urls.current) URL.revokeObjectURL(url);
    },
    [],
  );

  const keep = (blob: Blob) => {
    const url = URL.createObjectURL(blob);
    urls.current.push(url);
    return url;
  };

  const copy = async () => {
    if (!scene) return;
    const picture = await scene.snapshot();
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")?.drawImage(picture, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return;
    let copied = false;
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      copied = true;
    } catch {
      copied = false;
    }
    setStill({ url: keep(blob), copied });
  };

  const make = async () => {
    if (!scene) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setState({ kind: "making", done: 0 });
    try {
      const { makeSceneVideo } = await import("../video/render.js");
      let shown = 0;
      const made = await makeSceneVideo(scene, {
        fps,
        loops,
        signal: controller.signal,
        onProgress: (done) => {
          if (Math.floor(done * 100) > shown) {
            shown = Math.floor(done * 100);
            setState({ kind: "making", done });
          }
        },
      });
      setState({ kind: "made", url: keep(made.blob), name: `${name}.mp4`, seconds: made.seconds });
    } catch (error) {
      if ((error as { name?: string } | null)?.name === "AbortError") return setState({ kind: "idle" });
      setState({ kind: "failed", message: error instanceof Error ? error.message : String(error) });
    }
  };

  return (
    <div className="social social-scene">
      <SocialStyles />
      <div className="social-scene-frame" ref={frame} style={{ aspectRatio: `${w} / ${h}` }} role="img" aria-label={label ?? "The moving picture"}>
        <div className="social-scene-stage" style={{ width: w, height: h, transform: `scale(${scale})` }}>
          {children}
        </div>
      </div>

      <div className="social-scene-time">
        <button type="button" className="social-button social-button-quiet" disabled={!scene || making} onClick={() => setPlaying((p) => !p)} aria-pressed={!playing}>
          {playing ? "Pause" : "Play"}
        </button>
        <input
          type="range"
          min={0}
          max={loop}
          step={1 / fps}
          value={t}
          disabled={!scene || making}
          aria-label="The moment showing"
          onChange={(e) => {
            setPlaying(false);
            setT(Number(e.target.value));
          }}
        />
        <span>
          {clock(t)} / {clock(loop)}
        </span>
      </div>

      <div className="social-actions">
        <button type="button" className="social-button" disabled={!scene || making} onClick={() => void copy()}>
          Copy picture
        </button>
        {making ? (
          <>
            <button type="button" className="social-button" disabled>
              Making the video… {Math.round((state as { done: number }).done * 100)}%
            </button>
            <button type="button" className="social-button social-button-quiet" onClick={() => abort.current?.abort()}>
              Cancel
            </button>
          </>
        ) : able ? (
          <button type="button" className="social-button social-button-primary" disabled={!scene} onClick={() => void make()}>
            {state.kind === "made" ? "Make it again" : state.kind === "failed" ? "Try the video again" : "Make a video"}
          </button>
        ) : null}
      </div>

      {state.kind === "made" ? (
        <div className="social-video-made">
          <video className="social-video" src={state.url} width={w} height={h} controls muted playsInline loop aria-label={`The video, ${Math.round(state.seconds)} seconds`} />
          <div className="social-actions">
            <a className="social-button social-button-primary" href={state.url} download={state.name}>
              Download video
            </a>
          </div>
          <p className="social-note">
            {Math.round(state.seconds)} seconds at {w}×{h}, {loops} loops, no sound. Upload it as a video in the post.
          </p>
        </div>
      ) : null}
      {state.kind === "failed" ? (
        <p className="social-note" role="alert">
          The video couldn&rsquo;t be made in this browser ({state.message}). Copy picture still works.
        </p>
      ) : null}

      {still ? (
        <div>
          <img className="social-scene-still" src={still.url} alt="The moment copied" />
          <p className="social-note" role="status">
            {still.copied ? "Copied: paste it into your post." : "This browser wouldn't copy it from here: right-click the picture and choose Copy image."}
          </p>
        </div>
      ) : null}
    </div>
  );
}
