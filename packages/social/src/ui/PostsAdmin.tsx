"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { composeHint, hashtagHint, type Workflow } from "../hints.js";
import { firstLook } from "../look-choices.js";
import { PLATFORMS, resolvePlatformRules, type PlatformRules } from "../platforms.js";
import { PLATFORM_IDS, type Platform } from "../types.js";
import type { CardFormatSet, QueueWire } from "../wire.js";
import { CardFormats } from "./CardFormats.js";
import { createSocialClient } from "./client.js";
import { ComposeForm } from "./ComposeForm.js";
import { PostQueue } from "./PostQueue.js";
import { SocialStyles } from "./styles.js";
import type { MediaUploader } from "./upload.js";

export interface PostsAdminProps {
  /** Where the app mounted @adminigloo/social/server's handler: "/api/app/{company id}/posts", "/api/admin/posts". */
  readonly baseUrl: string;
  /** May this person write, edit, mark ready, skip and mark posted (social.manage)? Without it the queue is read-only. */
  readonly canManage: boolean;
  /** The business's name, for the hint under the compose form. */
  readonly businessName?: string;
  /** A fetch to use (tests). */
  readonly fetcher?: typeof fetch;
  /**
   * The app's uploader (social 0.8): it stores a person's own photo or video
   * where the app keeps files and answers where it is. With it, each open
   * platform with pictures offers "Use your own photo or video", and the post's
   * media becomes that file; since 0.9 a video made here can be kept on the
   * post the same way. None: no upload control (as before 0.8).
   */
  readonly uploadMedia?: MediaUploader;
  /**
   * The words for a post's steps (social 0.9): "solo", the default, for a
   * person who writes and posts alone (Draft → Ready → Posted, "Mark ready"),
   * or "review" for a team with a sign-off (0.8's "Approve"). Only the words
   * change: the statuses and the routes are the same.
   */
  readonly workflow?: Workflow;
}

function dayWords(day: string): string {
  const at = new Date(`${day}T12:00:00Z`);
  return Number.isNaN(at.getTime()) ? day : at.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
}

/** The app's rules for the screen: a slip in them never takes the page down. */
function screenRules(queue: QueueWire | null): PlatformRules {
  try {
    return resolvePlatformRules(queue?.platformRules);
  } catch {
    return PLATFORMS;
  }
}

/** The platforms the app posts to: the handler's list, else the ones its posts have, else every one. */
function platformsOf(queue: QueueWire | null): readonly Platform[] {
  if (queue?.platforms?.length) return queue.platforms;
  const seen = new Set<Platform>();
  for (const rows of Object.values(queue?.sections ?? {})) for (const row of rows) seen.add(row.platform);
  return seen.size ? PLATFORM_IDS.filter((p) => seen.has(p)) : PLATFORM_IDS;
}

/**
 * THE POSTS SCREEN, WHOLE (social 0.1): today's posts with "Mark all ready",
 * drafts still waiting from earlier days, what's ready to post (with the
 * posting session's list as JSON, for developers), a post from your own
 * facts, the history, and "See every card format". Every button goes to the
 * handler at `baseUrl`, which checks the person's permission on every call;
 * the queue reloads after each. Since 0.9 each platform's draft has a phone
 * preview and a caption checklist, the steps read Draft → Ready → Posted, and
 * a post just written can be jumped to.
 *
 * NOTHING ON THIS SCREEN POSTS ANYTHING. Posts marked ready are posted by
 * hand (Copy text, Open X, the images) and marked posted with their link.
 */
export function PostsAdmin({ baseUrl, canManage, businessName, fetcher, uploadMedia, workflow = "solo" }: PostsAdminProps) {
  const client = useMemo(() => createSocialClient(baseUrl, fetcher), [baseUrl, fetcher]);
  const [queue, setQueue] = useState<QueueWire | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [formats, setFormats] = useState<readonly CardFormatSet[] | null>(null);
  const [formatsError, setFormatsError] = useState<string | null>(null);
  /* The look the card formats show in (social 0.7), and whether another's are loading. */
  const [formatsLook, setFormatsLook] = useState<string | null>(null);
  const [formatsLoading, setFormatsLoading] = useState(false);
  /* The post just written here (social 0.9): marked New, for "Jump to it". */
  const [fresh, setFresh] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setQueue(await client.queue());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The posts couldn't be read. Try again.");
    }
  }, [client]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const actions = useMemo(
    () => ({
      save: async (id: string, edit: Parameters<typeof client.actions.save>[1]) => {
        const result = await client.actions.save(id, edit);
        await reload();
        return result;
      },
      approve: async (ids: string[]) => {
        const result = await client.actions.approve(ids);
        await reload();
        return result;
      },
      markPosted: async (id: string, url: string) => {
        const result = await client.actions.markPosted(id, url);
        await reload();
        return result;
      },
      skip: async (id: string) => {
        const result = await client.actions.skip(id);
        await reload();
        return result;
      },
      restyle: async (id: string, look: string) => {
        const result = await client.actions.restyle(id, look);
        await reload();
        return result;
      },
      setMedia: async (id: string, media: Parameters<typeof client.actions.setMedia>[1]) => {
        const result = await client.actions.setMedia(id, media);
        await reload();
        return result;
      },
      restoreCards: async (id: string) => {
        const result = await client.actions.restoreCards(id);
        await reload();
        return result;
      },
    }),
    [client, reload],
  );

  const loadFormats = async (look?: string | null) => {
    if (formats && look === undefined) return;
    // First open: the app's first look (its first background, its switch on), when it has looks.
    const wanted = look === undefined ? (queue?.looks ? firstLook(queue.looks) : null) : look;
    setFormatsLoading(true);
    try {
      setFormats(await client.cardFormats(wanted));
      setFormatsLook(wanted);
      setFormatsError(null);
    } catch (e) {
      setFormatsError(e instanceof Error ? e.message : "The card formats couldn't be read.");
    } finally {
      setFormatsLoading(false);
    }
  };

  const readOnly = !canManage;
  const rules = useMemo(() => screenRules(queue), [queue]);
  const tagsHint = useMemo(() => hashtagHint(platformsOf(queue), rules), [queue, rules]);
  const review = workflow === "review";
  const shared = queue ? { looks: queue.looks, hookOnImages: queue.hookOnImages === true, uploadMedia, platformRules: queue.platformRules ?? null, workflow, freshKey: fresh, actions, readOnly } : null;
  return (
    <div className="social social-admin">
      <SocialStyles />
      {error ? (
        <p className="social-error" role="alert">
          {error}{" "}
          <button type="button" className="social-button" onClick={() => void reload()}>
            Try again
          </button>
        </p>
      ) : null}
      {!queue && !error ? <p className="social-empty">Loading the posts…</p> : null}
      {queue && shared ? (
        <>
          <section className="social-section" aria-labelledby="social-today">
            <div className="social-section-head">
              <h2 id="social-today" className="social-section-title">
                Today, {dayWords(queue.today)}
              </h2>
            </div>
            <PostQueue
              {...shared}
              posts={queue.sections.today}
              empty={canManage ? "Nothing for today yet. Write a post from your own facts below, and a draft for each platform lands here." : "Nothing for today yet."}
            />
          </section>

          {queue.sections.earlier.length ? (
            <section className="social-section" aria-labelledby="social-earlier">
              <h2 id="social-earlier" className="social-section-title">
                Still waiting from earlier days
              </h2>
              <PostQueue {...shared} posts={queue.sections.earlier} />
            </section>
          ) : null}

          <section className="social-section" aria-labelledby="social-ready">
            <div className="social-section-head">
              <h2 id="social-ready" className="social-section-title">
                Ready to post
              </h2>
              <p className="social-section-hint">
                {queue.sections.ready.length
                  ? review
                    ? `${queue.sections.ready.length} approved, not posted yet (marked Approved on their cards above). Post each by hand, then paste its link.`
                    : `${queue.sections.ready.length} ready, not posted yet (marked Ready on their cards above). Post each by hand, then paste its link.`
                  : review
                    ? "Nothing approved and waiting."
                    : "Nothing marked ready and waiting."}
              </p>
            </div>
            {/* The posting session's list, for whoever (or whatever) posts from a browser: tucked away from a person who only posts (social 0.9). */}
            <details className="social-dev">
              <summary>For developers</summary>
              <p className="social-section-hint">
                The same list as JSON, for a posting session in a browser:{" "}
                <a href={client.approvedUrl} target="_blank" rel="noopener noreferrer">
                  {review ? "the approved posts" : "the posts marked ready"}
                </a>
                .
              </p>
            </details>
          </section>

          {canManage ? (
            <section className="social-section" aria-label="A post from your own facts">
              <ComposeForm
                heading="A launch or announcement, from your own facts"
                hint={composeHint({ businessName: businessName ?? null, aiWrites: queue.aiWrites ?? null, workflow })}
                hashtags={tagsHint !== null}
                {...(tagsHint ? { hashtagsLabel: tagsHint } : {})}
                onCompose={async (input) => {
                  const result = await client.compose(input);
                  await reload();
                  if (result && "error" in result) return { error: result.error };
                  if (result && "written" in result) {
                    setFresh(result.written.key);
                    return { key: result.written.key };
                  }
                  return undefined;
                }}
              />
            </section>
          ) : null}

          <section className="social-section" aria-labelledby="social-history">
            <h2 id="social-history" className="social-section-title">
              History
            </h2>
            <PostQueue {...shared} posts={queue.sections.history} empty="Nothing posted yet." />
          </section>

          {queue.sections.expired.length ? (
            <section className="social-section" aria-labelledby="social-expired">
              <h2 id="social-expired" className="social-section-title">
                Expired
              </h2>
              <p className="social-section-hint">Too old to be worth posting, and nothing went out. One that did go out after all can still be marked posted.</p>
              <PostQueue {...shared} posts={queue.sections.expired} />
            </section>
          ) : null}
        </>
      ) : null}

      <details
        className="social-section social-formats"
        onToggle={(e) => {
          if ((e.currentTarget as HTMLDetailsElement).open) void loadFormats();
        }}
      >
        <summary>See every card format</summary>
        {formatsError ? (
          <p className="social-error" role="alert">
            {formatsError}
          </p>
        ) : formats ? (
          <CardFormats sets={formats} {...(queue?.looks ? { looks: queue.looks, look: formatsLook, onLook: (look: string) => void loadFormats(look), loading: formatsLoading } : {})} />
        ) : (
          <p className="social-empty">Loading the card formats…</p>
        )}
      </details>
    </div>
  );
}
