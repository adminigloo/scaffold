"use client";

import { useEffect, useState } from "react";
import { PLATFORMS } from "../platforms.js";
import type { DraftImage, Platform } from "../types.js";

/**
 * A DRAFT'S IMAGES, OUT OF THE QUEUE AND INTO THE APP (social 0.3).
 *
 * On a phone, "Send to TikTok" (or "Share to X", "Send to Instagram"…) hands
 * the draft's images to the share sheet, in posting order, with the text: the
 * app opens with the pictures, a TikTok or Instagram carousel already laid
 * out. The text goes on the clipboard too, because some apps take the
 * pictures and drop the words. Nothing is posted by this package: a person
 * finishes the post in the app (TikTok asks for a sound) and taps Post.
 *
 * On a computer, "Download images" saves them, named in order, for the
 * platform's own upload page.
 *
 * A phone shares only from inside the tap, so the images are fetched as files
 * ahead of it, when the button shows.
 */

/**
 * A draft's image as a file name, in posting order: "launch-saturdays-tiktok-2-of-4.png".
 * `extension` (0.8) names a person's own file by its kind: "jpg", "mov".
 */
export function imageFileName(key: string, platform: Platform, index: number, count: number, extension = "png"): string {
  const slug =
    key
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "post";
  return count > 1 ? `${slug}-${platform}-${index + 1}-of-${count}.${extension}` : `${slug}-${platform}.${extension}`;
}

const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "image/heic": "heic",
  "image/heif": "heif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

/**
 * A file's extension from its type ("image/jpeg" is "jpg"), or else from the
 * end of its address ("…/clip.MOV" is "mov"); null when neither says (0.8).
 */
export function fileExtension(type: string, url = ""): string | null {
  const known = EXTENSIONS[type.split(";")[0]!.trim().toLowerCase()];
  if (known) return known;
  let path = url;
  try {
    path = new URL(url, "https://file.invalid").pathname;
  } catch {
    /* the address as it is */
  }
  return /\.([a-z0-9]{2,5})$/i.exec(path)?.[1]?.toLowerCase() ?? null;
}

/** Click a link that saves `href` as `name`. */
function clickToSave(href: string, name: string): void {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * Save a file as `name` (0.8). One from this site (a card) is saved by its
 * address. One from elsewhere (a person's own file, in the app's storage) is
 * read first, because a browser ignores a download name across sites and
 * would open it in place of the page: false when its server won't let this
 * page read it, so the screen can say to open it and save it from there.
 */
export async function saveFile(url: string, name: string, fetcher: typeof fetch = (input, init) => fetch(input, init)): Promise<boolean> {
  let here = false;
  try {
    const at = new URL(url, location.href);
    here = at.origin === location.origin || at.protocol === "blob:" || at.protocol === "data:";
  } catch {
    here = false;
  }
  if (here) {
    clickToSave(url, name);
    return true;
  }
  try {
    const res = await fetcher(url);
    if (!res.ok) return false;
    const blob = await res.blob();
    const extension = fileExtension(blob.type, url);
    const href = URL.createObjectURL(blob);
    clickToSave(href, extension ? name.replace(/\.[a-z0-9]+$/i, `.${extension}`) : name);
    // Long enough for the browser to start the save.
    setTimeout(() => URL.revokeObjectURL(href), 60_000);
    return true;
  } catch {
    return false;
  }
}

/** The share button's words: "Send to TikTok" where the app is the only way in (a photo post, the link in the bio), "Share to X" elsewhere. */
export function shareLabel(platform: Platform): string {
  const rule = PLATFORMS[platform];
  return rule.linkIn === "bio" ? `Send to ${rule.name}` : `Share to ${rule.name}`;
}

/** Can this browser hand image files to a share sheet? A phone, mostly; false wherever it can't say. */
export function canShareFiles(nav: Pick<Navigator, "share" | "canShare"> | undefined = typeof navigator === "undefined" ? undefined : navigator): boolean {
  if (!nav || typeof nav.share !== "function" || typeof nav.canShare !== "function" || typeof File === "undefined") return false;
  try {
    return nav.canShare({ files: [new File([new Uint8Array([0])], "probe.png", { type: "image/png" })] });
  } catch {
    return false;
  }
}

/** Each image as a file, in posting order, named for its kind (a person's own photo may be a JPEG). Throws with the number of the one that didn't load. */
export async function imageFiles(images: readonly DraftImage[], key: string, platform: Platform, fetcher: typeof fetch = fetch): Promise<File[]> {
  return Promise.all(
    images.map(async (image, i) => {
      const res = await fetcher(image.url);
      if (!res.ok) throw new Error(`image ${i + 1} didn't load (${res.status})`);
      const blob = await res.blob();
      return new File([blob], imageFileName(key, platform, i, images.length, fileExtension(blob.type) ?? "png"), { type: blob.type || "image/png" });
    }),
  );
}

/** A person's own file (0.8: their video) as one file, named for the post and its kind. */
export async function mediaFile(media: DraftImage, key: string, platform: Platform, fetcher: typeof fetch = fetch): Promise<File> {
  const res = await fetcher(media.url);
  if (!res.ok) throw new Error(`the file didn't load (${res.status})`);
  const blob = await res.blob();
  const fallback = media.isVideo ? "video/mp4" : "image/png";
  const type = blob.type || fallback;
  return new File([blob], imageFileName(key, platform, 0, 1, fileExtension(blob.type, media.url) ?? fileExtension(fallback)!), { type });
}

/** Save each image, one after another (a browser asks once before it saves several): the numbers of any it couldn't. */
async function downloadAll(images: readonly DraftImage[], key: string, platform: Platform): Promise<number[]> {
  const missed: number[] = [];
  for (const [i, image] of images.entries()) {
    if (!(await saveFile(image.url, imageFileName(key, platform, i, images.length, fileExtension("", image.url) ?? "png")))) missed.push(i + 1);
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return missed;
}

export interface ShareImagesProps {
  /** The post's key, for the file names. */
  readonly postKey: string;
  readonly platform: Platform;
  readonly images: readonly DraftImage[];
  /** What goes with the pictures: the platform's text (TikTok's caption) as typed. */
  readonly text: string;
}

/** "Send to TikTok" on a phone, "Download images" everywhere: nothing when the draft has no images. */
export function ShareImages({ postKey, platform, images, text }: ShareImagesProps) {
  // Decided in the browser, after the first paint, so the server's HTML and the phone's agree.
  const [canShare, setCanShare] = useState(false);
  const [files, setFiles] = useState<File[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const urls = images.map((i) => i.url).join("\n");

  useEffect(() => {
    setCanShare(canShareFiles());
  }, []);

  useEffect(() => {
    if (!canShare || !images.length) return;
    let live = true;
    setFiles(null);
    imageFiles(images, postKey, platform)
      .then((f) => {
        if (!live) return;
        // A phone takes so many files, so big (Android: 10, 50 MB each): where these can't go, only Download shows.
        if (typeof navigator.canShare === "function" && !navigator.canShare({ files: f })) return setCanShare(false);
        setFiles(f);
      })
      .catch(() => live && setNote("The images didn't load here: use Download images, then add them in the app."));
    return () => {
      live = false;
    };
    // The images by address: a new set of images is a new set of files.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canShare, postKey, platform, urls]);

  if (!images.length) return null;

  const share = () => {
    if (!files) return;
    setNote(null);
    // The words on the clipboard as well: some apps keep the pictures and drop the text.
    void navigator.clipboard?.writeText(text).catch(() => undefined);
    navigator
      .share({ files, text })
      .then(() => setNote(`The text is on the clipboard: paste it in ${PLATFORMS[platform].name} if it isn't there already.`))
      .catch((error: unknown) => {
        if ((error as { name?: string } | null)?.name === "AbortError") return;
        setNote("This phone wouldn't share the images: use Download images, then add them in the app.");
      });
  };

  return (
    <>
      {canShare ? (
        <button type="button" className="social-button social-button-primary" disabled={!files} onClick={share}>
          {files ? shareLabel(platform) : "Getting the images…"}
        </button>
      ) : null}
      <button
        type="button"
        className="social-button"
        onClick={() => {
          setNote(null);
          void downloadAll(images, postKey, platform).then((missed) => {
            if (missed.length) {
              setNote(
                images.length > 1
                  ? `Image ${missed.join(" and ")} couldn't be saved from here: open it from the pictures above and save it from there.`
                  : "The image couldn't be saved from here: open it from the picture above and save it from there.",
              );
            }
          });
        }}
      >
        {images.length > 1 ? `Download ${images.length} images` : "Download image"}
      </button>
      {note ? (
        <p className="social-note" role="status">
          {note}
        </p>
      ) : null}
    </>
  );
}

export interface ShareVideoFileProps {
  /** The post's key, for the file's name. */
  readonly postKey: string;
  readonly platform: Platform;
  /** The person's own video, as the draft carries it (source "upload", isVideo). */
  readonly video: DraftImage;
  /** The caption, for the share sheet and the clipboard. */
  readonly text: string;
}

/**
 * A PERSON'S OWN VIDEO, OUT OF THE QUEUE AND INTO THE APP (social 0.8), as a
 * made video goes (./video.tsx): "Send video to TikTok" on a phone hands the
 * file to the share sheet with the caption (on the clipboard too), and
 * "Download video" saves it anywhere. The file lives in the app's storage, so
 * the phone's copy is read ahead of the tap; where that storage won't let the
 * page read it, the screen says to open the video and save it from there.
 */
export function ShareVideoFile({ postKey, platform, video, text }: ShareVideoFileProps) {
  const [canShare, setCanShare] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [saving, setSaving] = useState(false);
  const name = PLATFORMS[platform].name;

  useEffect(() => {
    setCanShare(canShareFiles());
  }, []);

  useEffect(() => {
    if (!canShare) return;
    let live = true;
    setFile(null);
    mediaFile(video, postKey, platform)
      .then((f) => {
        if (!live) return;
        // A phone takes files only so big (Android: 50 MB each): where this one can't go, Download stays.
        if (typeof navigator.canShare === "function" && !navigator.canShare({ files: [f] })) return setCanShare(false);
        setFile(f);
      })
      .catch(() => {
        if (!live) return;
        setCanShare(false);
        setBlocked(true);
      });
    return () => {
      live = false;
    };
    // The video by address: a queue reload hands a new object for the same file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canShare, postKey, platform, video.url]);

  const send = (f: File) => {
    setNote(null);
    if (text) void navigator.clipboard?.writeText(text).catch(() => undefined);
    navigator
      .share({ files: [f], ...(text ? { text } : {}) })
      .then(() => setNote(text ? `The caption is on the clipboard: paste it in ${name}.` : null))
      .catch((error: unknown) => {
        if ((error as { name?: string } | null)?.name !== "AbortError") setNote("This phone wouldn't share the video: use Download video, then add it in the app.");
      });
  };

  const download = async () => {
    setNote(null);
    setSaving(true);
    let saved: boolean;
    if (file) {
      const href = URL.createObjectURL(file);
      saved = await saveFile(href, file.name);
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
    } else {
      saved = await saveFile(video.url, imageFileName(postKey, platform, 0, 1, fileExtension("", video.url) ?? "mp4"));
    }
    setSaving(false);
    if (!saved) setBlocked(true);
  };

  return (
    <>
      {canShare ? (
        <button type="button" className="social-button social-button-primary" disabled={!file} onClick={() => file && send(file)}>
          {file ? `Send video to ${name}` : "Getting the video…"}
        </button>
      ) : null}
      <button type="button" className="social-button" disabled={saving} onClick={() => void download()}>
        {saving ? "Saving the video…" : "Download video"}
      </button>
      {blocked ? (
        <p className="social-note" role="status">
          The video couldn&rsquo;t be read from here.{" "}
          <a href={video.url} target="_blank" rel="noreferrer">
            Open the video
          </a>{" "}
          and save it from there, then add it in {name}.
        </p>
      ) : null}
      {note ? (
        <p className="social-note" role="status">
          {note}
        </p>
      ) : null}
    </>
  );
}
