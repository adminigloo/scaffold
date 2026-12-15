"use client";

import { useId, useRef, useState } from "react";
import { MEDIA_ALT_MAX, mediaWarnings, type MediaShape } from "../media.js";
import type { PlatformRules } from "../platforms.js";
import type { Platform, UploadedMedia } from "../types.js";
import type { ActionResult } from "./PostCard.js";

/**
 * "USE YOUR OWN PHOTO OR VIDEO" (social 0.8; Riddler Go's owner, 2026-12-14:
 * let her upload her own video or photos and use them in the post builder).
 *
 * The package never touches the file's bytes: the app passes an uploader
 * (`MediaUploader`, to its own storage), and the screen hands it the file the
 * person picked, then records what it stored on the draft (the handler's
 * media route). Before the upload the screen reads the file's size and length
 * in the browser, to fill in what the uploader leaves out and to warn, never
 * block, when its shape isn't the platform's.
 */

/**
 * The app's way to store a person's own file: put it where the app keeps
 * files, then answer where it is and what it is. `onProgress` takes 0 to 1 as
 * it goes. A `width`, `height` or `durationSeconds` that isn't a number above
 * 0 is filled from the file as this browser read it, so an uploader that only
 * stores the bytes can answer `{ url, width: 0, height: 0, isVideo }`. Throw
 * (with a plain sentence) when it can't store it.
 */
export type MediaUploader = (input: { file: File; postId: string; platform: string; onProgress?: (fraction: number) => void }) => Promise<UploadedMedia>;

/** Whether a picked file is a photo or a video, by its type: null for anything else. */
function kindOf(file: File): "photo" | "video" | null {
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("image/")) return "photo";
  return null;
}

/**
 * A photo's or a video's size (and a video's length) as this browser reads it,
 * from the file itself, before any upload: null when the browser can't open it
 * (a format it doesn't play) or it takes longer than `waitMs` to say.
 */
export async function readMediaFile(file: File, waitMs = 15_000): Promise<MediaShape | null> {
  const kind = kindOf(file);
  if (!kind || typeof document === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return null;
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<MediaShape | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), waitMs);
      const done = (shape: MediaShape | null) => {
        clearTimeout(timer);
        resolve(shape);
      };
      if (kind === "video") {
        const video = document.createElement("video");
        video.preload = "metadata";
        video.muted = true;
        video.onloadedmetadata = () => {
          const seconds = video.duration;
          done(
            video.videoWidth > 0 && video.videoHeight > 0
              ? { width: video.videoWidth, height: video.videoHeight, isVideo: true, ...(Number.isFinite(seconds) && seconds > 0 ? { durationSeconds: Math.round(seconds * 100) / 100 } : {}) }
              : null,
          );
        };
        video.onerror = () => done(null);
        video.src = url;
      } else {
        const image = new Image();
        image.onload = () => done(image.naturalWidth > 0 && image.naturalHeight > 0 ? { width: image.naturalWidth, height: image.naturalHeight, isVideo: false } : null);
        image.onerror = () => done(null);
        image.src = url;
      }
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

const positive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

/** What the uploader answered, with any size or length it left out filled from what the browser read. Null when the size is still unknown. */
export function completeMedia(stored: UploadedMedia, read: MediaShape | null): UploadedMedia | null {
  const width = positive(stored.width) ? Math.round(stored.width) : read?.width;
  const height = positive(stored.height) ? Math.round(stored.height) : read?.height;
  if (!positive(width) || !positive(height)) return null;
  const isVideo = typeof stored.isVideo === "boolean" ? stored.isVideo : (read?.isVideo ?? false);
  const durationSeconds = !isVideo ? undefined : positive(stored.durationSeconds) ? stored.durationSeconds : read?.isVideo ? read.durationSeconds : undefined;
  return {
    url: stored.url,
    width,
    height,
    isVideo,
    ...(stored.alt ? { alt: stored.alt } : {}),
    ...(durationSeconds !== undefined ? { durationSeconds } : {}),
  };
}

type Step =
  | { readonly kind: "idle" }
  | { readonly kind: "working"; readonly step: "reading" | "uploading" | "saving"; readonly fraction: number | null; readonly warnings: readonly string[] }
  | { readonly kind: "failed"; readonly message: string; readonly retry: (() => void) | null; readonly warnings: readonly string[] };

export interface OwnMediaProps {
  /** The draft (one platform's row) the file goes on. */
  readonly postId: string;
  readonly platform: Platform;
  /** The app's uploader (PostsAdmin's `uploadMedia`). */
  readonly uploadMedia: MediaUploader;
  /** Records the stored file on the draft (the handler's media route). */
  readonly setMedia: (id: string, media: UploadedMedia) => Promise<ActionResult>;
  /** The draft carries the person's own file already: the button offers another. */
  readonly replacing?: boolean;
  readonly disabled?: boolean;
  /** How a file's size and length are read (tests); `readMediaFile` by default. */
  readonly measure?: (file: File) => Promise<MediaShape | null>;
  /** The app's platform rules (social 0.9), for the shape warning. */
  readonly rules?: PlatformRules;
}

/** An action's message, or a sentence for one that threw. */
async function tryAction(task: () => Promise<ActionResult>): Promise<string | null> {
  try {
    const result = await task();
    return typeof result === "object" && result !== null ? result.error : null;
  } catch {
    return "That didn't work. Try again.";
  }
}

/**
 * Storing a file on a draft, step by step (social 0.8; shared with "Keep this
 * video on the post" since 0.9): upload it through the app's uploader with
 * its progress, fill in what the uploader left out, then record it on the
 * draft. A failure says what happened, and its Try again picks up where it
 * stopped (a failed record isn't uploaded twice). `onStored` hears each one
 * that's recorded.
 */
function useStoreMedia({
  postId,
  platform,
  uploadMedia,
  setMedia,
  onStored,
}: {
  readonly postId: string;
  readonly platform: Platform;
  readonly uploadMedia: MediaUploader;
  readonly setMedia: (id: string, media: UploadedMedia) => Promise<ActionResult>;
  readonly onStored?: (media: UploadedMedia) => void;
}) {
  const [state, setState] = useState<Step>({ kind: "idle" });

  const save = async (media: UploadedMedia, warnings: readonly string[]) => {
    setState({ kind: "working", step: "saving", fraction: null, warnings });
    const refused = await tryAction(() => setMedia(postId, media));
    if (refused) {
      setState({ kind: "failed", message: refused, retry: () => void save(media, warnings), warnings });
      return;
    }
    setState({ kind: "idle" });
    onStored?.(media);
  };

  /** Upload a file, then record it. `alt` describes it where the uploader didn't. */
  const upload = async (file: File, read: MediaShape | null, warnings: readonly string[], alt?: string) => {
    setState({ kind: "working", step: "uploading", fraction: null, warnings });
    let shown = -1;
    let stored: UploadedMedia;
    try {
      stored = await uploadMedia({
        file,
        postId,
        platform,
        onProgress: (fraction) => {
          // A redraw per percent, not per chunk.
          const percent = Math.max(0, Math.min(100, Math.floor(fraction * 100)));
          if (percent === shown) return;
          shown = percent;
          setState({ kind: "working", step: "uploading", fraction: percent / 100, warnings });
        },
      });
    } catch (error) {
      const why = error instanceof Error && error.message ? ` (${error.message.replace(/[.\s]+$/, "")})` : "";
      setState({ kind: "failed", message: `The upload didn't finish${why}. Check your connection and try again.`, retry: () => void upload(file, read, warnings, alt), warnings });
      return;
    }
    const complete = stored && typeof stored.url === "string" ? completeMedia(stored, read) : null;
    if (!complete) {
      setState({
        kind: "failed",
        message: "This browser couldn't read the file's size, so it can't go on the post. Try a JPEG, PNG or MP4, or another browser.",
        retry: null,
        warnings,
      });
      return;
    }
    const described = alt?.trim();
    await save(complete.alt || !described ? complete : { ...complete, alt: [...described].slice(0, MEDIA_ALT_MAX).join("") }, warnings);
  };

  return { state, setState, upload };
}

/** What a step says while it works ("Uploading… 42%"), or null when it isn't working. */
function progressOf(state: Step): string | null {
  if (state.kind !== "working") return null;
  if (state.step === "reading") return "Reading the file…";
  if (state.step === "saving") return "Putting it on the post…";
  return state.fraction === null ? "Uploading…" : `Uploading… ${Math.round(state.fraction * 100)}%`;
}

/** A step's live line (always there, so a screen reader hears each change; out of sight while there's nothing to say), its warnings, and its failure with Try again. */
function StepLines({ state }: { readonly state: Step }) {
  const progress = progressOf(state);
  const warnings = state.kind === "idle" ? [] : state.warnings;
  return (
    <>
      <p className={progress ? "social-note" : "social-sr"} role="status">
        {progress ?? ""}
      </p>
      {warnings.map((warning) => (
        <p key={warning} className="social-warning">
          {warning}
        </p>
      ))}
      {state.kind === "failed" ? (
        <p className="social-error" role="alert">
          {state.message}{" "}
          {state.retry ? (
            <button type="button" className="social-button" onClick={state.retry}>
              Try again
            </button>
          ) : null}
        </p>
      ) : null}
    </>
  );
}

/**
 * The button that opens the file picker (photos and videos; a phone offers its
 * camera roll), then reads, uploads and records the file, saying how far it
 * has got ("Uploading… 42%") and, in plain words, what went wrong, with Try
 * again. A 44px target, like every button here.
 */
export function OwnMedia({ postId, platform, uploadMedia, setMedia, replacing = false, disabled = false, measure = readMediaFile, rules }: OwnMediaProps) {
  const input = useRef<HTMLInputElement>(null);
  const uid = useId();
  const { state, setState, upload } = useStoreMedia({ postId, platform, uploadMedia, setMedia });
  const working = state.kind === "working";

  const picked = async (file: File) => {
    const kind = kindOf(file);
    if (!kind) {
      setState({ kind: "failed", message: "That file isn't a photo or a video. Choose a photo or a video.", retry: null, warnings: [] });
      return;
    }
    setState({ kind: "working", step: "reading", fraction: null, warnings: [] });
    let read: MediaShape | null = null;
    try {
      read = await measure(file);
    } catch {
      read = null;
    }
    await upload(file, read, read ? mediaWarnings(platform, read, rules) : []);
  };

  return (
    <div className="social-own-media">
      {/* Out of sight and out of the tab order: the button below opens it. */}
      <input
        ref={input}
        id={`${uid}-file`}
        type="file"
        accept="image/*,video/*"
        className="social-sr"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          // Cleared, so the same file can be picked again after a failure.
          e.currentTarget.value = "";
          if (file) void picked(file);
        }}
      />
      <button type="button" className="social-button" disabled={disabled || working} onClick={() => input.current?.click()}>
        {replacing ? "Use another photo or video" : "Use your own photo or video"}
      </button>
      <StepLines state={state} />
    </div>
  );
}

export interface KeepMadeVideoProps {
  /** The video made in this tab (Make a video's MP4). */
  readonly file: File;
  /** Its size and length as it was made, so the uploader has nothing left to say. */
  readonly width: number;
  readonly height: number;
  readonly seconds: number;
  /** The draft it goes on, and its platform. */
  readonly postId: string;
  readonly platform: Platform;
  /** The app's uploader (PostsAdmin's `uploadMedia`) and the handler's media route. */
  readonly uploadMedia: MediaUploader;
  readonly setMedia: (id: string, media: UploadedMedia) => Promise<ActionResult>;
  /** What it shows, for the platforms that take alt text (the post's hook, say), where the uploader gives none. */
  readonly alt?: string;
  /** Heard once it's on the post. */
  readonly onKept?: () => void;
}

/**
 * "KEEP THIS VIDEO ON THE POST" (social 0.9): a video made in the browser
 * lives only in its tab until it's stored. This uploads it through the app's
 * own uploader and records it on the draft (the 0.8 media route), so it's
 * there after a reload and can be sent from a phone, with "Use the drawn
 * cards again" to go back. Its progress and failures read as "Use your own
 * photo or video"'s do.
 */
export function KeepMadeVideo({ file, width, height, seconds, postId, platform, uploadMedia, setMedia, alt, onKept }: KeepMadeVideoProps) {
  const [kept, setKept] = useState(false);
  const { state, upload } = useStoreMedia({
    postId,
    platform,
    uploadMedia,
    setMedia,
    onStored: () => {
      setKept(true);
      onKept?.();
    },
  });
  const read: MediaShape = { width, height, isVideo: true, ...(seconds > 0 ? { durationSeconds: Math.round(seconds * 100) / 100 } : {}) };
  return (
    <div className="social-keep">
      {kept ? (
        <p className="social-note" role="status">
          Kept on the post: it&rsquo;s saved with the draft, so it&rsquo;s still here after a reload and can be sent from your phone.
        </p>
      ) : (
        <>
          <button type="button" className="social-button social-button-primary" disabled={state.kind === "working"} onClick={() => void upload(file, read, [], alt)}>
            Keep this video on the post
          </button>
          <StepLines state={state} />
        </>
      )}
    </div>
  );
}
