import { PLATFORMS, redditParts, textLength, measure, type PlatformRules } from "./platforms.js";
import type { Platform } from "./types.js";

/**
 * THE POST BUILDER'S EYE ON A CAPTION (social 0.9): where a platform's feed
 * folds it ("…more"), and a soft checklist a person reads beside the editor
 * (the hook inside the fold, a call to action, the hashtags, where the link
 * goes, the length). Advice, never a block: nothing here stops a post going
 * out, which is the queue's limit alone (./platforms.ts measure). Pure, so
 * the screens, an app's own editor and a test all read the same answers.
 */

/** What a feed shows of a text before "…more". */
export interface Fold {
  /** The part a feed shows: the whole text when it isn't cut. */
  readonly visible: string;
  /** Whether the feed cuts it. */
  readonly folded: boolean;
  /** How many characters are behind "…more". */
  readonly hidden: number;
}

/** How far back from the fold a cut may go to end on a whole word. */
const WORD_ROOM = 24;

/**
 * A text as a feed folds it at `foldAt` characters (`PlatformRule.foldAt`):
 * cut after the last whole word before the fold (or at the fold, for a word
 * longer than the room), trailing spaces dropped. No fold, or a text that
 * fits: the whole text.
 */
export function foldCaption(text: string, foldAt: number | null | undefined): Fold {
  const whole = text.trimEnd();
  const chars = [...whole];
  if (!foldAt || foldAt <= 0 || chars.length <= foldAt) return { visible: whole, folded: false, hidden: 0 };
  let at = foldAt;
  if (!/\s/u.test(chars[foldAt] ?? "")) {
    for (let i = foldAt - 1; i > 0 && i >= foldAt - WORD_ROOM; i--) {
      if (/\s/u.test(chars[i]!)) {
        at = i;
        break;
      }
    }
  }
  const visible = chars.slice(0, at).join("").trimEnd();
  return { visible, folded: true, hidden: chars.length - [...visible].length };
}

const URL_PATTERN = /\b(?:https?:\/\/|www\.)\S+/giu;
const LINK_IN_BIO = /\blink in (?:the |our |my )?bio\b\.?/giu;
/** The same, to ask whether a text says it (no global flag, so no state kept between calls). */
const SAYS_LINK_IN_BIO = /\blink in (?:the |our |my )?bio\b/iu;

/** The web addresses in a text, in order. */
export function linksIn(text: string): string[] {
  return text.match(URL_PATTERN) ?? [];
}

/**
 * The text with its web addresses moved to the first comment (social 0.9.1):
 * for a draft written before a platform's link moved there (an app's
 * `{ facebook: { linkIn: "comment" } }`), one tap instead of cutting a long
 * tagged link by hand. The text keeps everything else, with the blank lines
 * a removed link leaves closed up; each link joins the comment on its own
 * line, once.
 */
export function moveLinksToComment(text: string, comment: string): { readonly text: string; readonly comment: string } {
  const links = linksIn(text);
  if (!links.length) return { text, comment };
  const rest = text
    .replace(URL_PATTERN, "")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/u, ""))
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
  const lines = comment.trim() ? [comment.trim()] : [];
  for (const link of links) if (!lines.some((line) => line.includes(link))) lines.push(link);
  return { text: rest, comment: lines.join("\n") };
}

/** The hashtags in a text, each once (in any case), in order; a link's #fragment isn't one. */
export function hashtagsIn(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of text.replace(URL_PATTERN, " ").matchAll(/(^|[^\p{L}\p{N}_&#])#([\p{L}\p{N}_]+)/gu)) {
    const tag = `#${m[2]!}`;
    if (/^#\d+$/u.test(tag) || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(tag);
  }
  return out;
}

/** The text's opening: the first sentence of its first line with words, as a feed shows it first. */
export function openingLine(text: string): string {
  const line = text.split("\n").find((l) => l.trim())?.trim() ?? "";
  return /^.*?[.!?](?=\s|$)/u.exec(line)?.[0] ?? line;
}

/** The asks a post can make in a phrase, wherever they are (lower case). */
export const CTA_PHRASES: readonly string[] = [
  "learn more",
  "read more",
  "find out",
  "sign up",
  "check out",
  "check it out",
  "tap the link",
  "click the link",
  "book now",
  "shop now",
  "join us",
  "let us know",
  "tell us",
  "comment below",
  "in the comments",
  "dm us",
  "message us",
  "get started",
  "give it a try",
  "try it",
  "save this",
  "share this",
  "tag a friend",
  "tag someone",
  "come by",
  "stop by",
  "swing by",
  "don't miss",
  "rsvp",
];

/** The verbs a sentence that asks for something starts with ("Book your spot.", "Try the puzzle."). */
export const CTA_VERBS: readonly string[] = [
  "apply", "ask", "book", "bring", "call", "check", "claim", "click", "come", "comment", "contact", "discover", "download", "enter", "explore", "find", "follow",
  "get", "give", "grab", "host", "invite", "join", "learn", "make", "meet", "order", "pick", "plan", "play", "read", "register", "reply", "reserve", "rsvp", "save",
  "schedule", "see", "send", "share", "shop", "sign", "start", "subscribe", "swipe", "tag", "tap", "tell", "try", "visit", "vote", "watch",
];

/**
 * The words in a text that ask the reader to do something, or null: a phrase
 * (`CTA_PHRASES`), a sentence that starts with an asking verb (`CTA_VERBS`), or
 * a question for replies. The link itself and "Link in bio." don't count here
 * (the checklist says when they're the only ask).
 */
export function callToActionIn(text: string): string | null {
  const words = text.replace(URL_PATTERN, " ").replace(LINK_IN_BIO, " ");
  const lower = words.toLowerCase();
  const phrase = CTA_PHRASES.find((p) => new RegExp(`(^|[^\\p{L}])${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}])`, "u").test(lower));
  if (phrase) return phrase;
  for (const sentence of words.split(/(?<=[.!?])\s+|\n+/u)) {
    const s = sentence.trim();
    if (!s) continue;
    const first = /^[^\p{L}]*(\p{L}+)/u.exec(s)?.[1]?.toLowerCase();
    if (first && CTA_VERBS.includes(first)) return s.length > 40 ? `${[...s].slice(0, 38).join("").trimEnd()}…` : s;
    if (s.endsWith("?") && !/^#/u.test(s)) return s.length > 40 ? `${[...s].slice(0, 38).join("").trimEnd()}…` : s;
  }
  return null;
}

/** How strongly a check speaks: fine, a tip worth a look, or worth fixing. Never a block. */
export type CheckLevel = "ok" | "tip" | "warn";
export type CaptionCheckId = "hook" | "cta" | "hashtags" | "link" | "length";

export interface CaptionCheck {
  readonly id: CaptionCheckId;
  readonly level: CheckLevel;
  /** A few words: "Hook before the fold". */
  readonly label: string;
  /** A plain sentence or two: what it saw, and what to do if anything. */
  readonly detail: string;
}

/** One platform's draft as the checklist reads it. */
export interface CaptionInput {
  /** The text as typed. */
  readonly text: string;
  /** The first comment as typed (where the platform takes the link there). */
  readonly firstComment?: string | null;
  /** The page the post points to, if any. */
  readonly linkUrl?: string | null;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The text without its links, hashtags and "Link in bio.": the words a person reads. */
function wordsOnly(text: string): string {
  return text
    .replace(URL_PATTERN, " ")
    .replace(LINK_IN_BIO, " ")
    .replace(/(^|[^\p{L}\p{N}_&#])#[\p{L}\p{N}_]+/gu, "$1")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

/** The site a link goes to ("example.com"), for a sentence. */
function siteOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * THE CAPTION CHECKLIST (social 0.9): soft checks on one platform's text by
 * the app's rules, in the order a person reads them. Each is "ok", "tip" or
 * "warn"; none blocks anything.
 *
 *   hook      the opening line ends before the feed's "…more" (platforms with a fold)
 *   cta       the words ask for something: a phrase, an asking verb, a question
 *   hashtags  how many against the platform's guidance (`PlatformRule.hashtags`)
 *   link      where the link is against where the platform wants it (`linkIn`)
 *   length    the words against the platform's usual length (`target`), and its limit
 */
export function captionChecks(platform: Platform, input: CaptionInput, rules: PlatformRules = PLATFORMS): CaptionCheck[] {
  const rule = rules[platform];
  const name = rule.name;
  const text = input.text ?? "";
  if (!text.trim()) return [{ id: "length", level: "warn", label: "No text yet", detail: "Write the post first." }];
  const checks: CaptionCheck[] = [];

  // The hook inside the fold.
  if (rule.foldAt) {
    const n = [...openingLine(text)].length;
    checks.push(
      n <= rule.foldAt
        ? { id: "hook", level: "ok", label: "Hook before the fold", detail: `The opening line shows before "…more" (${n} of about ${rule.foldAt} characters).` }
        : { id: "hook", level: "warn", label: "Hook runs past the fold", detail: `${name} shows about ${rule.foldAt} characters before "…more", and the opening line is ${n}. Put the point first.` },
    );
  }

  // A call to action.
  const links = linksIn(text);
  const asks = callToActionIn(text);
  const linkAsks = links.length > 0 || SAYS_LINK_IN_BIO.test(text) || linksIn(input.firstComment ?? "").length > 0;
  checks.push(
    asks
      ? { id: "cta", level: "ok", label: "Call to action", detail: `It says what to do next ("${asks}").` }
      : linkAsks
        ? { id: "cta", level: "tip", label: "Only the link asks", detail: 'Add a line that says why to tap it, like "Book your spot" or "Tell us in the comments".' }
        : { id: "cta", level: "tip", label: "No call to action", detail: "Say what to do next: book, try it, comment, or tap the link." },
  );

  // The hashtags.
  const tags = hashtagsIn(text).length;
  const most = rule.hashtags;
  if (most === 0) {
    checks.push(
      tags === 0
        ? { id: "hashtags", level: "ok", label: "No hashtags", detail: `${name} posts don't use them.` }
        : { id: "hashtags", level: "warn", label: `${plural(tags, "hashtag")} on ${name}`, detail: `${name} posts don't use hashtags; here they read as clutter.` },
    );
  } else if (tags === 0) {
    checks.push({ id: "hashtags", level: "tip", label: "No hashtags", detail: `${name} takes up to ${most}: they help people who follow a topic find the post.` });
  } else if (tags <= most) {
    checks.push({ id: "hashtags", level: "ok", label: plural(tags, "hashtag"), detail: `Within ${name}'s ${most}.` });
  } else {
    checks.push({ id: "hashtags", level: "warn", label: plural(tags, "hashtag"), detail: `More than ${name}'s ${most}: keep the ${most} that fit best.` });
  }

  // Where the link goes.
  const link = input.linkUrl?.trim() || null;
  if (link || links.length) {
    if (rule.linkIn === "text") {
      checks.push(
        links.length
          ? { id: "link", level: "ok", label: "Link in the text", detail: `${name} shows it as a link people can tap.` }
          : { id: "link", level: "warn", label: "No link in the text", detail: `The post points to ${siteOf(link!)}, but the text doesn't have the link.` },
      );
    } else if (rule.linkIn === "comment") {
      checks.push(
        links.length
          ? { id: "link", level: "warn", label: "Link in the text", detail: `Here ${name}'s link goes in the first comment: a link in the text can show the post to fewer people. Move it there.` }
          : linksIn(input.firstComment ?? "").length
            ? { id: "link", level: "ok", label: "Link in the first comment", detail: "Post it as the first reply, right after the post." }
            : { id: "link", level: "warn", label: "No link in the first comment", detail: "Put the link in the first comment, so people can get to the page." },
      );
    } else if (rule.linkIn === "bio") {
      const saysBio = SAYS_LINK_IN_BIO.test(text);
      checks.push(
        links.length
          ? { id: "link", level: "warn", label: "Link can't be tapped", detail: `A link in a ${name} caption isn't clickable: say "Link in bio." and keep the link in your profile.` }
          : saysBio
            ? { id: "link", level: "ok", label: "Link in bio", detail: "Check that your profile's link goes to the page." }
            : { id: "link", level: "tip", label: "No word about the link", detail: 'Say "Link in bio." so people know where to find the page.' },
      );
    } else {
      checks.push(
        links.length
          ? { id: "link", level: "tip", label: "Link for the card", detail: `Paste it, wait for ${name}'s link card, then delete the address from the text.` }
          : { id: "link", level: "ok", label: "Link card", detail: `Paste the link in ${name}'s composer for its card, then delete the address.` },
      );
    }
  }

  // The length: the limit first, then the words against the usual length.
  const m = measure(platform, text, rules);
  if (m.title && m.title.length > m.title.max) {
    checks.push({ id: "length", level: "warn", label: "Title too long", detail: `The title line is ${m.title.length} of ${m.title.max}: shorten it before it can go out.` });
  } else if (m.length > m.max) {
    checks.push({ id: "length", level: "warn", label: `Over ${name}'s limit`, detail: `${m.length.toLocaleString("en-US")} of ${m.max.toLocaleString("en-US")}: shorten it before it can go out.` });
  } else {
    const words = wordsOnly(rule.titleMax !== undefined ? redditParts(text).body : text);
    const n = textLength(platform, words, rules);
    checks.push(
      n <= rule.target
        ? { id: "length", level: "ok", label: "Length", detail: `About ${n.toLocaleString("en-US")} characters of words, within ${name}'s usual ${rule.target.toLocaleString("en-US")}.` }
        : { id: "length", level: "tip", label: `Long for ${name}`, detail: `About ${n.toLocaleString("en-US")} characters of words against a usual ${rule.target.toLocaleString("en-US")}. Shorter posts are read to the end more often.` },
    );
  }
  return checks;
}
