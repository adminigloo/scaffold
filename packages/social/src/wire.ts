import type { PlatformRuleOverrides } from "./platforms.js";
import type { PostMetrics, PostResults } from "./results.js";
import type { DraftImage, Platform, PostStatus } from "./types.js";
import type { QueuePostView } from "./view.js";
import type { AiWrites } from "./writer.js";

/**
 * WHAT THE POSTS HANDLER ANSWERS (social 0.1), as plain JSON shapes: the
 * screens (./ui) read these, and so can anything else that drives the queue
 * (a posting session in a browser, a script). No Dates, no class instances.
 */

/** GET v1/admin/posts: the queue as the page shows it. */
/** One of the app's looks a post's pictures can wear (social 0.6): its key in the card assets, and what to call it. */
export interface LookOption {
  readonly key: string;
  readonly name: string;
}

/**
 * THE LOOKS A POST CAN WEAR, AS THE APP OFFERS THEM (social 0.7): a list to
 * pick from (the backgrounds, say) and, if the app has one, a switch that
 * adds something over any of them (confetti, say). A look's key is its
 * option's, with the switch's suffix when it's on (../look-choices.ts).
 */
export interface LookChoices {
  /** What the list is called: "Background". */
  readonly label: string;
  readonly options: readonly LookOption[];
  /** The switch, if any: the suffix it adds to a look's key, and its button's words each way. */
  readonly toggle?: { readonly suffix: string; readonly turnOn: string; readonly turnOff: string };
}

export interface QueueWire {
  /** Today in the business's own time zone (YYYY-MM-DD): what "Today" means on the page. */
  readonly today: string;
  /** The looks a post can be switched to (social 0.6; as two choices since 0.7). Left out: no switching. */
  readonly looks?: LookChoices;
  /** A saved hook reaches the post's cards (social 0.7.6: the handler has `redraw`). Left out: the cards keep the hook they were drawn with. */
  readonly hookOnImages?: boolean;
  /**
   * The app's own platform rules over PLATFORMS (social 0.9: the handler's
   * `platformRules`, then its writer's), so the screen previews, counts and
   * checks a draft as the app writes it (Facebook's link in the first comment).
   * Left out: PLATFORMS as they are.
   */
  readonly platformRules?: PlatformRuleOverrides;
  /**
   * What the app's AI writes on a post (social 0.9, from its writer): the
   * compose form promises no more than this (no sign-off where the writer
   * asks for none). Left out: unknown, and the form says only what's always true.
   */
  readonly aiWrites?: AiWrites;
  /** The platforms the app posts to (social 0.9: the handler's `platforms`), for the hashtag field's hint. Left out: the ones its posts have. */
  readonly platforms?: readonly Platform[];
  /**
   * What this person chose for the screen (social 0.10: the platforms they
   * see, the calendar's view), as the app keeps it for them. Left out: none
   * saved yet, or the app keeps none.
   */
  readonly preferences?: SocialPreferences;
  /** Can this person's choices be saved to their account (social 0.10: the handler has `preferences` and knows who they are)? Left out: the screen keeps them in this browser. */
  readonly canSavePreferences?: boolean;
  /**
   * What the app measured for its posts that went out (social 0.11: the
   * handler's `results`), by post key: visits through the post's link and what
   * those visitors did. Left out: the app measures none, or none went out.
   */
  readonly results?: Readonly<Record<string, PostResults>>;
  readonly sections: {
    readonly today: readonly QueuePostView[];
    /** Posts planned for a later day than today with something still to do, soonest first (social 0.10). */
    readonly upcoming: readonly QueuePostView[];
    readonly earlier: readonly QueuePostView[];
    readonly ready: readonly QueuePostView[];
    readonly history: readonly QueuePostView[];
    /** Earlier days' posts that went stale with nothing posted (social 0.2). */
    readonly expired: readonly QueuePostView[];
  };
}

/** POST v1/admin/compose: what a person typed for a post of their own. */
export interface ComposeBody {
  /** The facts, in a sentence or two, numbers and all: the only numbers the AI may use. */
  readonly facts: string;
  /** The page it points to; empty for the app's default. */
  readonly link?: string;
  /** Hashtags as typed ("#bakery new-menu"): five at most, code's, never the AI's. */
  readonly hashtags?: string;
  /** The day it's planned for (social 0.10): today up to a year ahead, YYYY-MM-DD. Left out: today. */
  readonly day?: string;
}

/**
 * WHAT A PERSON CHOSE FOR THE POSTS SCREEN (social 0.10), kept per person by
 * the app (`createSocialAdminHandlers({ preferences })`). `hidden` are the
 * platforms they don't post to: still drafted, only kept out of sight, so
 * checking one again shows its drafts. Left out: every platform shows.
 */
export interface SocialPreferences {
  readonly hidden?: readonly Platform[];
  /** The calendar's view. Left out: "week". */
  readonly calendar?: "week" | "month";
  /**
   * Email this person on a day there's something to post or numbers to add
   * (social 0.12), when the app sends reminders (`<PostsAdmin reminders>`).
   * Left out: the app's default.
   */
  readonly reminders?: boolean;
}

/** One platform of one post on the calendar (social 0.10): enough to show and move it, no words but its hook. */
export interface CalendarEntry {
  readonly id: string;
  readonly key: string;
  readonly kind: string;
  readonly day: string;
  readonly title: string;
  readonly hook: string;
  readonly platform: Platform;
  /** As of now: a draft past its life reads expired. */
  readonly status: PostStatus;
  /** Its first picture (a person's own photo or video included), for a small preview; null: words only. */
  readonly thumb: DraftImage | null;
  readonly postedUrl: string | null;
}

/** One platform of a post that went out, for "What worked" (social 0.11). */
export interface ResultPlatform {
  readonly id: string;
  readonly platform: Platform;
  readonly postedUrl: string | null;
  readonly postedAt: string | null;
  readonly metrics: PostMetrics | null;
}

/** One post that went out, its platforms' numbers and the app's own (social 0.11). */
export interface ResultRow {
  readonly key: string;
  readonly kind: string;
  readonly day: string;
  readonly title: string;
  readonly hook: string;
  readonly platforms: readonly ResultPlatform[];
  readonly results: PostResults | null;
}

/** GET v1/admin/results?days=90: the posts that went out in the last `days` days (365 at most), newest first. */
export interface ResultsWire {
  readonly days: number;
  readonly rows: readonly ResultRow[];
}

/** GET v1/admin/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD: every post on those days (six weeks at most). */
export interface CalendarWire {
  readonly from: string;
  readonly to: string;
  readonly today: string;
  readonly entries: readonly CalendarEntry[];
}

/** What composing did: drafts written, and drafts that stayed as a person left them (a repeat of the same key). */
export interface ComposeWire {
  readonly key: string;
  readonly written: number;
  readonly kept: number;
  /** Why the AI's words weren't used, when they weren't (the first draft's note). */
  readonly note: string | null;
}

/** One approved post, with everything a person (or an agent in their browser) needs to post it by hand. */
export interface PostingSessionPost {
  readonly id: string;
  readonly key: string;
  readonly kind: string;
  readonly author: string;
  readonly day: string;
  readonly platform: Platform;
  readonly platformName: string;
  /** Exactly what to paste. */
  readonly text: string;
  readonly hook: string;
  /** The images to attach, in order, with their alt text. */
  readonly images: readonly DraftImage[];
  /** What to post as the first reply (X's and LinkedIn's link goes there). */
  readonly firstComment: string | null;
  readonly linkUrl: string | null;
  /** The platform's composer with the text filled in, where there is one to trust; null: paste by hand. */
  readonly composeUrl: string | null;
}

/** GET v1/admin/approved: the posting session's list, and how to mark each one posted. */
export interface PostingSessionWire {
  readonly posts: readonly PostingSessionPost[];
  readonly markPosted: {
    readonly method: "POST";
    /** With the post's id in place of {id}. */
    readonly url: string;
    readonly body: { readonly url: string };
  };
}

/** One sample card as the formats screen shows it: the image and a label under it. */
export interface CardFormatImage extends DraftImage {
  /** "2 of 3 · cover · 4:5 · 1080×1350". */
  readonly label: string;
}

/** GET v1/admin/card-formats: every card format, as samples in the business's own brand. */
export interface CardFormatSet {
  readonly key: string;
  readonly title: string;
  readonly about: string;
  readonly images: readonly CardFormatImage[];
}

/** Every refusal: a code and a sentence for the person. */
export interface ErrorWire {
  readonly error: { readonly code: string; readonly message: string };
}
