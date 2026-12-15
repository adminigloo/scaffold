"use client";

import type { ReactNode } from "react";
import { foldCaption } from "../caption.js";
import { redditParts, type PlatformRule } from "../platforms.js";
import type { DraftImage, Platform } from "../types.js";

/**
 * THE PHONE PREVIEW (social 0.9): a small, plain mock of how one platform's
 * draft shows in a phone's feed, from the draft's own pictures (or a
 * person's own video) and its text as typed, cut where that feed folds it
 * (`PlatformRule.foldAt`) with the platform's own "…more". Four shapes:
 *
 *   Instagram   the account, the picture (a carousel's count and dots), the
 *               icons, then the caption under it, the account's name first
 *   TikTok      9:16, the caption over the bottom of the video, the icons
 *               down the right (any 9:16 platform reads this way)
 *   Facebook,   the account, the text over the picture, the post's buttons,
 *   LinkedIn    and the first comment where the link goes there
 *   the rest    the account, the whole text, the picture
 *
 * A mock, never the platform's own page: its chrome is drawn, hidden from
 * screen readers, and only the words a reader sees are read out. Nothing in
 * it is a link or a button.
 */

/** What each feed's fold says. */
const MORE: Partial<Record<Platform, string>> = { instagram: "… more", tiktok: "… more", facebook: "… See more", linkedin: "…see more" };

/** An account's handle from its name, as the mock shows it: "Maple & Rye" is "maplerye". */
export function handleOf(author: string): string {
  return (
    author
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9._]+/g, "")
      .slice(0, 30) || "yourbusiness"
  );
}

/** The feed's shape for a platform. */
export function previewLayout(platform: Platform, rule: PlatformRule): "photo" | "full" | "card" | "plain" {
  if (platform === "instagram") return "photo";
  if (platform === "tiktok" || rule.image?.aspect === "9:16") return "full";
  if (platform === "facebook" || platform === "linkedin") return "card";
  return "plain";
}

/** A text with its hashtags, @-mentions and links drawn as a feed draws them. */
function Rich({ text }: { readonly text: string }) {
  const parts = text.split(/((?:https?:\/\/|www\.)\S+|#[\p{L}\p{N}_]+|@[\p{L}\p{N}_.]+)/u);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <span key={i} className="social-phone-tag">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** The text as the feed shows it: up to the fold, then its "…more". */
function Folded({ text, platform, rule, lead }: { readonly text: string; readonly platform: Platform; readonly rule: PlatformRule; readonly lead?: ReactNode }) {
  const fold = foldCaption(text, rule.foldAt);
  return (
    <p className="social-phone-caption">
      {lead}
      <Rich text={fold.visible} />
      {/* After a full stop a space, so "bio." and "…" don't run together as four dots. */}
      {fold.folded ? <span className="social-phone-more">{`${/[.!?,;:]$/u.test(fold.visible) ? " " : ""}${MORE[platform] ?? "… more"}`}</span> : null}
    </p>
  );
}

const ICON_PATHS = {
  heart: "M12 20.5s-7.5-4.6-9.3-9.2A5 5 0 0 1 12 6.6a5 5 0 0 1 9.3 4.7c-1.8 4.6-9.3 9.2-9.3 9.2z",
  comment: "M4.5 5.5h15v10.5H9l-4.5 3.5z",
  send: "M3.5 11.5 20.5 4l-7.5 17-2-7.5z",
  save: "M6.5 3.5h11v17l-5.5-4-5.5 4z",
  share: "M13.5 5.5 20 12l-6.5 6.5v-3.8C8.4 14.7 5.6 16.3 4 19c.8-5.4 3.8-9.2 9.5-9.8z",
} as const;

function Icon({ name }: { readonly name: keyof typeof ICON_PATHS }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

/** The post's first picture (or the person's own video) at its own shape, with a carousel's count. */
function Media({ images, rule, full = false }: { readonly images: readonly DraftImage[]; readonly rule: PlatformRule; readonly full?: boolean }) {
  const first = images[0];
  const shape = full ? "9 / 16" : first && first.width > 0 && first.height > 0 ? `${first.width} / ${first.height}` : rule.image ? rule.image.aspect.replace(":", " / ") : "1 / 1";
  if (!first && !full) return null;
  return (
    <div className="social-phone-media" style={{ aspectRatio: shape }} aria-hidden="true">
      {first?.isVideo ? (
        <video src={first.url} muted playsInline preload="metadata" tabIndex={-1} />
      ) : first ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={first.url} alt="" loading="lazy" />
      ) : null}
      {images.length > 1 ? <span className="social-phone-count">{`1/${images.length}`}</span> : null}
    </div>
  );
}

/** A carousel's dots under its picture (Instagram's). */
function Dots({ count }: { readonly count: number }) {
  if (count < 2) return null;
  return (
    <span className="social-phone-dots" aria-hidden="true">
      {Array.from({ length: Math.min(count, 10) }, (_, i) => (
        <span key={i} data-on={i === 0 || undefined} />
      ))}
    </span>
  );
}

function Head({ author, sub }: { readonly author: string; readonly sub?: string }) {
  return (
    <div className="social-phone-head">
      <span className="social-phone-avatar" aria-hidden="true">
        {[...author.trim()][0]?.toUpperCase() ?? "?"}
      </span>
      <span className="social-phone-who">
        <span className="social-phone-name">{author}</span>
        {sub ? <span className="social-phone-sub">{sub}</span> : null}
      </span>
    </div>
  );
}

export interface PhonePreviewProps {
  readonly platform: Platform;
  /** The platform's rule as the app has it (its name, fold, where the link goes, the pictures' shape). */
  readonly rule: PlatformRule;
  /** Who posts it: the account's name (its handle is made from it). */
  readonly author: string;
  /** The text as typed. */
  readonly text: string;
  /** The draft's pictures, or the person's own photo or video. */
  readonly images: readonly DraftImage[];
  /** The first comment as typed: shown under the post where the platform takes the link there. */
  readonly firstComment?: string | null;
  /** Open at first (a `<details>`): true unless said otherwise. */
  readonly open?: boolean;
}

/** One platform's draft in a phone, as its feed shows it (see the top of this file). */
export function PhonePreview({ platform, rule, author, text, images, firstComment, open = true }: PhonePreviewProps) {
  const layout = previewLayout(platform, rule);
  const handle = handleOf(author);
  const fold = foldCaption(text, rule.foldAt);
  const comment = rule.linkIn === "comment" && firstComment?.trim() ? firstComment.trim() : null;
  const reddit = rule.titleMax !== undefined ? redditParts(text) : null;
  const caption =
    rule.foldAt === undefined
      ? `${rule.name} shows the whole post.`
      : fold.folded
        ? `${rule.name} shows about ${rule.foldAt} characters before "${(MORE[platform] ?? "… more").replace(/^…\s*/, "")}", and ${fold.hidden.toLocaleString("en-US")} more ${fold.hidden === 1 ? "character is" : "characters are"} behind it.`
        : `All of it shows before ${rule.name}'s "${(MORE[platform] ?? "… more").replace(/^…\s*/, "")}" (${[...text.trimEnd()].length} of about ${rule.foldAt}).`;

  return (
    <details className="social-preview" open={open}>
      <summary>Phone preview</summary>
      <figure className="social-phone" data-layout={layout} data-platform={platform} aria-label={`How it looks on ${rule.name}, as a preview`}>
        <span className="social-phone-notch" aria-hidden="true" />
        <div className="social-phone-screen">
          {layout === "photo" ? (
            <>
              <Head author={handle} />
              <Media images={images} rule={rule} />
              <div className="social-phone-icons" aria-hidden="true">
                <Icon name="heart" />
                <Icon name="comment" />
                <Icon name="send" />
                <Dots count={images.length} />
                <span className="social-phone-spacer" />
                <Icon name="save" />
              </div>
              <Folded text={text} platform={platform} rule={rule} lead={<b className="social-phone-name">{`${handle} `}</b>} />
            </>
          ) : layout === "full" ? (
            <div className="social-phone-full">
              <Media images={images} rule={rule} full />
              <div className="social-phone-rail" aria-hidden="true">
                <span className="social-phone-avatar">{[...author.trim()][0]?.toUpperCase() ?? "?"}</span>
                <Icon name="heart" />
                <Icon name="comment" />
                <Icon name="save" />
                <Icon name="share" />
              </div>
              <div className="social-phone-overlay">
                <b className="social-phone-name">{`@${handle}`}</b>
                <Folded text={text} platform={platform} rule={rule} />
              </div>
            </div>
          ) : layout === "card" ? (
            <>
              <Head author={author} sub="Just now" />
              <Folded text={text} platform={platform} rule={rule} />
              <Media images={images} rule={rule} />
              <div className="social-phone-buttons" aria-hidden="true">
                {(platform === "linkedin" ? ["Like", "Comment", "Repost", "Send"] : ["Like", "Comment", "Share"]).map((word) => (
                  <span key={word}>{word}</span>
                ))}
              </div>
            </>
          ) : (
            <>
              <Head author={author} sub={`@${handle}`} />
              {reddit ? (
                <>
                  <p className="social-phone-title">{reddit.title}</p>
                  <p className="social-phone-caption">
                    <Rich text={reddit.body} />
                  </p>
                </>
              ) : (
                <Folded text={text} platform={platform} rule={rule} />
              )}
              <Media images={images} rule={rule} />
            </>
          )}
          {comment ? (
            <p className="social-phone-comment">
              <b className="social-phone-name">{author}</b> <Rich text={comment} />
            </p>
          ) : null}
        </div>
        <figcaption className="social-note">{caption}</figcaption>
      </figure>
    </details>
  );
}
