"use client";

import { useMemo } from "react";
import type { DayRule } from "../days.js";
import type { Workflow } from "../hints.js";
import { PLATFORMS, resolvePlatformRules, type PlatformRuleOverrides, type PlatformRules } from "../platforms.js";
import { groupPosts, type QueuePostView } from "../view.js";
import type { LookChoices } from "../wire.js";
import type { Platform } from "../types.js";
import type { PostResults } from "../results.js";
import { PostCard, type QueueActions } from "./PostCard.js";
import { SocialStyles } from "./styles.js";
import type { MediaUploader } from "./upload.js";

export type { ActionResult, QueueActions } from "./PostCard.js";

export interface PostQueueProps {
  /** The rows to show (../view.ts postView), any order: they're grouped into posts here. */
  readonly posts: readonly QueuePostView[];
  /** What its buttons do. None: read-only, for someone who may see the posts but not change them. */
  readonly actions?: QueueActions;
  /** Read-only even with actions: the same as passing none (social 0.1's prop, kept). */
  readonly readOnly?: boolean;
  /** The app's words for its kinds of post ({ launch: "Launch" }); the kind, capitalized, otherwise. */
  readonly kinds?: Readonly<Record<string, string>>;
  /** What to say when there's nothing to show. */
  readonly empty?: string;
  /** The looks a post's pictures can be switched to (social 0.6; two choices since 0.7), with `actions.restyle`. */
  readonly looks?: LookChoices;
  /** A saved hook reaches the cards (social 0.7.6, the wire's `hookOnImages`). */
  readonly hookOnImages?: boolean;
  /**
   * The app's uploader (social 0.8): with it and `actions.setMedia`, each open
   * platform with pictures offers "Use your own photo or video", and a made
   * video can be kept on the post (0.9). None: no upload control.
   */
  readonly uploadMedia?: MediaUploader;
  /**
   * The app's platform rules over PLATFORMS (social 0.9, the wire's
   * `platformRules`): the preview, the count, the checklist and where the
   * link goes follow them. Rules that aren't rules are read past (PLATFORMS).
   */
  readonly platformRules?: PlatformRuleOverrides | null;
  /** The words for a post's steps (social 0.9): "solo" (Draft → Ready → Posted, "Mark ready"; the default) or "review" ("Approve"). */
  readonly workflow?: Workflow;
  /** The post just written (social 0.9): its card is marked New, for "Jump to it". */
  readonly freshKey?: string | null;
  /**
   * The platforms this person sees (social 0.10: the screen's platform
   * filter). A platform left out is hidden from every card, its tab, its
   * count and Mark all ready; a post with none of them left isn't shown.
   * None: every platform.
   */
  readonly shown?: readonly Platform[] | null;
  /** The business's today (social 0.10): with `actions.reschedule`, each open post offers "Change day". */
  readonly today?: string;
  /** What to say when posts are here but every one is on a hidden platform. */
  readonly allHidden?: string;
  /** What the app measured for its posts that went out, by key (social 0.11, the wire's `results`). */
  readonly results?: Readonly<Record<string, PostResults>> | null;
  /** The app's own rule for a post's days (social 0.13, the handler's `dayRule`): Change day leaves a day it refuses off, and says why. */
  readonly dayRule?: DayRule;
}

const capitalized = (kind: string) => kind.charAt(0).toUpperCase() + kind.slice(1);

/** The app's rules for the screen: a slip in them never takes the queue down. */
function screenRules(overrides: PlatformRuleOverrides | null | undefined): PlatformRules {
  try {
    return resolvePlatformRules(overrides);
  } catch {
    return PLATFORMS;
  }
}

/**
 * THE QUEUE: one card per post (./PostCard.tsx), its platforms as tabs inside
 * it, with "Mark all ready" on each post. The app passes the rows and the
 * actions; nothing here fetches, so it works over a server action, tRPC or
 * plain fetch alike. Mobile first: the tabs and the images scroll sideways
 * inside their card, every button is a 44 px target, and nothing makes the
 * page scroll sideways.
 */
export function PostQueue({
  posts,
  actions,
  readOnly = false,
  kinds,
  empty = "Nothing here.",
  looks,
  hookOnImages = false,
  uploadMedia,
  platformRules,
  workflow = "solo",
  freshKey = null,
  shown = null,
  today,
  allHidden = "Nothing here for the platforms you're showing.",
  results = null,
  dayRule,
}: PostQueueProps) {
  const visible = shown ? posts.filter((p) => shown.includes(p.platform)) : posts;
  const groups = groupPosts(visible);
  const allowed = readOnly ? undefined : actions;
  const rules = useMemo(() => screenRules(platformRules), [platformRules]);
  return (
    <div className="social social-queue">
      <SocialStyles />
      {groups.length === 0 ? <p className="social-empty">{posts.length > 0 && visible.length === 0 ? allHidden : empty}</p> : null}
      {groups.map((g) => (
        <PostCard
          key={g.key}
          post={g}
          actions={allowed}
          kindLabel={kinds?.[g.kind] ?? capitalized(g.kind)}
          {...(looks?.options.length ? { looks } : {})}
          hookOnImages={hookOnImages}
          {...(allowed && uploadMedia ? { uploadMedia } : {})}
          rules={rules}
          workflow={workflow}
          fresh={freshKey !== null && g.key === freshKey}
          {...(today ? { today } : {})}
          results={results?.[g.key] ?? null}
          {...(dayRule ? { dayRule } : {})}
        />
      ))}
    </div>
  );
}
