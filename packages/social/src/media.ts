import { PLATFORMS, type ImageAspect, type PlatformRules } from "./platforms.js";
import type { DraftImage, Platform, UploadedMedia } from "./types.js";

/**
 * A PERSON'S OWN PHOTO OR VIDEO AS A POST'S MEDIA (social 0.8; Riddler Go's
 * owner, 2026-12-14: let her upload her own video or photos and use them in
 * the post builder, "give her other options" beyond the drawn cards and
 * their Make a video). Pure: the handler and the screens both read it.
 *
 * The app stores the file (this package never touches its bytes) and hands
 * the handler what it stored (`UploadedMedia`). The draft's media becomes
 * that one file: a DraftImage with `source: "upload"`, which keeps the drawn
 * cards it took the place of in `drawn`. "Use the drawn cards again" puts
 * those back, so nothing has to redraw them, and a look or a saved hook
 * still reaches them while they wait (the handler restyles and redraws the
 * kept cards, ./handlers.ts). No migration: the images column is jsonb, and
 * a row from before reads as drawn cards.
 */

/** The longest description (alt text) an upload may carry. */
export const MEDIA_ALT_MAX = 500;

/** An https address with a host, no spaces and no user name or password in it: what an upload's `url` may be. */
export function isHttpsAddress(url: string): boolean {
  if (typeof url !== "string" || url.length > 2000 || !/^https:\/\/\S+$/i.test(url)) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname !== "" && parsed.username === "" && parsed.password === "";
  } catch {
    return false;
  }
}

const isSize = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;

export type MediaCheck = { readonly ok: true; readonly media: UploadedMedia } | { readonly ok: false; readonly error: string };

/**
 * An upload as the handler takes it, checked strictly: an https `url`,
 * positive whole-number `width` and `height`, a boolean `isVideo`, an `alt`
 * of 500 characters at most, and a `durationSeconds` (a video's only) above
 * 0. Anything else in it is dropped. A refusal is a sentence for the person.
 */
export function readUploadedMedia(value: unknown): MediaCheck {
  const no = (error: string): MediaCheck => ({ ok: false, error });
  if (!value || typeof value !== "object" || Array.isArray(value)) return no("Send the photo or video as { media: { url, width, height, isVideo } }.");
  const v = value as Record<string, unknown>;
  const url = typeof v.url === "string" ? v.url.trim() : "";
  if (!isHttpsAddress(url)) return no("The file's address has to be an https:// web address.");
  if (!isSize(v.width) || !isSize(v.height)) return no("The file's width and height have to be whole numbers of pixels, above 0.");
  if (typeof v.isVideo !== "boolean") return no("Say whether the file is a video (isVideo: true or false).");
  if (v.alt !== undefined && v.alt !== null && typeof v.alt !== "string") return no("The description (alt) has to be text.");
  const alt = typeof v.alt === "string" ? v.alt.trim() : "";
  if ([...alt].length > MEDIA_ALT_MAX) return no(`Keep the description to ${MEDIA_ALT_MAX} characters or fewer.`);
  let durationSeconds: number | undefined;
  if (v.durationSeconds !== undefined && v.durationSeconds !== null) {
    if (typeof v.durationSeconds !== "number" || !Number.isFinite(v.durationSeconds) || v.durationSeconds <= 0) return no("A video's length has to be a number of seconds, above 0.");
    if (!v.isVideo) return no("Only a video has a length: leave durationSeconds out for a photo.");
    durationSeconds = v.durationSeconds;
  }
  return {
    ok: true,
    media: { url, width: v.width, height: v.height, isVideo: v.isVideo, ...(alt ? { alt } : {}), ...(durationSeconds !== undefined ? { durationSeconds } : {}) },
  };
}

/** The person's own photo or video a draft carries, or null when its pictures are the drawn cards. */
export function uploadOf(images: readonly DraftImage[]): DraftImage | null {
  const first = images[0];
  return first?.source === "upload" ? first : null;
}

/** A draft's drawn cards: the ones it shows, or, under an upload, the ones it keeps for "Use the drawn cards again". */
export function drawnCardsOf(images: readonly DraftImage[]): readonly DraftImage[] {
  const upload = uploadOf(images);
  return upload ? (upload.drawn ?? []) : images;
}

/** A draft's images with the upload as its media, keeping the drawn cards it takes the place of (a second upload keeps the first's). */
export function withUpload(images: readonly DraftImage[], media: UploadedMedia): DraftImage[] {
  return [
    {
      url: media.url,
      alt: media.alt ?? "",
      width: media.width,
      height: media.height,
      source: "upload",
      isVideo: media.isVideo,
      ...(media.durationSeconds !== undefined ? { durationSeconds: media.durationSeconds } : {}),
      drawn: [...drawnCardsOf(images)],
    },
  ];
}

/** A draft's images with its drawn cards replaced (a new look, a saved hook): shown as they are, or kept under the upload. */
export function withDrawnCards(images: readonly DraftImage[], cards: readonly DraftImage[]): DraftImage[] {
  const upload = uploadOf(images);
  return upload ? [{ ...upload, drawn: [...cards] }] : [...cards];
}

/** The images to attach, as a posting session is handed them: an upload without the drawn cards it keeps. */
export function imagesToPost(images: readonly DraftImage[]): DraftImage[] {
  return images.map(({ drawn: _kept, ...image }) => image);
}

/**
 * AN IMAGE'S ADDRESS WHERE IT'S SERVED (social 0.13). A card is best kept as
 * a path ("/api/social/card?…", `cardImage` with a path for `base`), so a
 * draft written on one of the app's servers shows on whichever one serves
 * the screen, instead of pointing for good at the server that drew it (a
 * draft written on a laptop pointed at localhost). A screen's <img> takes a
 * path as it is; whatever leaves the site (the posting session's list) gets
 * `origin` put in front. An address that's already absolute (every draft
 * written before 0.13, a person's own upload) is kept as it is. `origin`:
 * "https://example.com", or any absolute address on it (a request's).
 */
export function absoluteImageUrl(url: string, origin: string): string {
  if (!url.startsWith("/") || url.startsWith("//")) return url;
  try {
    return new URL(url, origin).href;
  } catch {
    return url;
  }
}

/** The usual shapes, by name: a file's size reads as the nearest within 2%, or as its pixels. */
const COMMON_RATIOS: readonly (readonly [string, number])[] = [
  ["9:16", 9 / 16],
  ["2:3", 2 / 3],
  ["3:4", 3 / 4],
  ["4:5", 4 / 5],
  ["1:1", 1],
  ["5:4", 5 / 4],
  ["4:3", 4 / 3],
  ["3:2", 3 / 2],
  ["16:9", 16 / 9],
  ["1.91:1", 1.91],
  ["21:9", 21 / 9],
];

const near = (a: number, b: number) => Math.abs(a / b - 1) <= 0.02;

/** A size's shape as people say it: "16:9", "9:16", "1:1", or "1234×567" when it's none of the usual ones. */
export function aspectName(width: number, height: number): string {
  if (!(width > 0) || !(height > 0)) return `${width}×${height}`;
  const ratio = width / height;
  return COMMON_RATIOS.find(([, r]) => near(ratio, r))?.[0] ?? `${width}×${height}`;
}

const SHAPE_WORD: Readonly<Record<ImageAspect, string>> = { "1:1": "square", "4:5": "portrait", "9:16": "tall" };
const ASPECT_RATIO: Readonly<Record<ImageAspect, number>> = { "1:1": 1, "4:5": 4 / 5, "9:16": 9 / 16 };

/** What the screen reads of a file before it's uploaded, or of an upload a draft carries. */
export interface MediaShape {
  readonly width: number;
  readonly height: number;
  readonly isVideo: boolean;
  readonly durationSeconds?: number;
}

/**
 * Plain warnings about a person's photo or video on one platform, never a
 * block: its shape against the platform's (PLATFORMS[platform].image.aspect),
 * within 2%. ("TikTok shows 9:16 (tall). This one is 16:9, so it may be
 * cropped or shown with bars.") There's no length warning: ./platforms.ts
 * holds no video length for any platform, and none is made up here. `rules`:
 * the app's (social 0.9).
 */
export function mediaWarnings(platform: Platform, media: MediaShape, rules: PlatformRules = PLATFORMS): string[] {
  const rule = rules[platform];
  if (!rule?.image || !(media.width > 0) || !(media.height > 0)) return [];
  const { aspect } = rule.image;
  if (near(media.width / media.height, ASPECT_RATIO[aspect])) return [];
  return [`${rule.name} shows ${aspect} (${SHAPE_WORD[aspect]}). This one is ${aspectName(media.width, media.height)}, so it may be cropped or shown with bars.`];
}
