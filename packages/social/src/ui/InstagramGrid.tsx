"use client";

import { uploadOf } from "../media.js";
import { dayText, type QueuePostView } from "../view.js";

/** How many posts the grid shows: three rows of three, the first screen of a profile. */
export const GRID_POSTS = 9;

/** One square of the grid: a planned post or one already up. */
export interface GridTile {
  readonly key: string;
  readonly hook: string;
  readonly day: string;
  readonly planned: boolean;
  readonly image: QueuePostView["images"][number] | null;
  readonly isVideo: boolean;
}

/**
 * The grid as the profile will show it once the planned posts go up: the
 * last one planned at the top left, back to the soonest, then what's
 * already posted, newest first. Instagram drafts only; a post shows once.
 */
export function gridTiles(rows: readonly QueuePostView[], today: string): GridTile[] {
  const seen = new Set<string>();
  const instagram = rows.filter((r) => r.platform === "instagram" && !seen.has(r.id) && seen.add(r.id));
  const tile = (r: QueuePostView, planned: boolean): GridTile => {
    const own = uploadOf(r.images);
    return { key: r.key, hook: r.hook, day: r.day, planned, image: own ?? r.images[0] ?? null, isVideo: own?.isVideo === true };
  };
  const planned = instagram
    .filter((r) => (r.status === "draft" || r.status === "approved") && r.day >= today)
    .sort((a, b) => b.day.localeCompare(a.day))
    .map((r) => tile(r, true));
  const posted = instagram
    .filter((r) => r.status === "posted")
    .sort((a, b) => (b.postedAt ?? b.day).localeCompare(a.postedAt ?? a.day))
    .map((r) => tile(r, false));
  return [...planned, ...posted].slice(0, GRID_POSTS);
}

/**
 * HOW THE INSTAGRAM PROFILE WILL LOOK (social 0.10): the next posts planned
 * for Instagram set in the grid with what's already up, so a run of posts can
 * be checked side by side before they go out (Later's and Planoly's best-known
 * screen). The grid crops each one to a tall rectangle; the post itself shows
 * whole in the feed.
 */
export function InstagramGrid({ rows, today, onOpen }: { readonly rows: readonly QueuePostView[]; readonly today: string; readonly onOpen?: (key: string) => void }) {
  const tiles = gridTiles(rows, today);
  if (!tiles.some((t) => t.planned)) return null;
  return (
    <section className="social social-grid-wrap" aria-labelledby="social-grid-title">
      <h3 id="social-grid-title" className="social-group-title">
        Your Instagram grid, once these go up
      </h3>
      <p className="social-note">The newest sits top left, as on the profile. The grid crops each post; the feed shows it whole.</p>
      <ol className="social-grid">
        {tiles.map((t) => {
          const caption = t.planned ? `Planned · ${dayText(t.day)}` : "Posted";
          const picture = t.image ? (
            t.isVideo ? (
              <video src={t.image.url} muted playsInline preload="metadata" aria-hidden="true" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={t.image.url} alt="" loading="lazy" width={t.image.width} height={t.image.height} />
            )
          ) : (
            <span className="social-grid-words">{t.hook}</span>
          );
          return (
            <li key={t.key} className="social-grid-tile" data-planned={t.planned || undefined}>
              {onOpen && t.planned ? (
                <button type="button" onClick={() => onOpen(t.key)} aria-label={`${t.hook}. ${caption}. Open its card.`}>
                  {picture}
                  <span className="social-grid-tag" aria-hidden="true">
                    {caption}
                  </span>
                </button>
              ) : (
                <div aria-label={`${t.hook}. ${caption}.`} role="img">
                  {picture}
                  <span className="social-grid-tag" aria-hidden="true">
                    {caption}
                  </span>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
