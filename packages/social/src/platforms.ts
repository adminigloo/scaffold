import type { Platform } from "./types.js";

/**
 * EACH PLATFORM'S FORMAT (Oct 27, 2026: the founder's on-trend list): how
 * long a post may be, counted the way that platform counts; where its link
 * goes; whether it opens with the hook, ends with hashtags, and takes one
 * image, a carousel or none; and how the AI is asked to write for it. Pure.
 *
 * The AI's target is well under the limit on purpose: code adds the hook,
 * the link and the hashtags around the AI's words (./writer.ts),
 * and a person editing a draft should have room for a word or two.
 */

/** The longest hook: one line that reads at a glance, on the image. */
export const HOOK_MAX = 90;
/** The longest aside (./writer.ts, "aside" mode), and the short one for the platforms with little room. */
export const ASIDE_MAX = 140;
export const SHORT_ASIDE_MAX = 70;

export type ImageAspect = "1:1" | "4:5" | "9:16";

/** Each shape's size in pixels, for whatever draws the images. */
export const ASPECT_SIZE: Readonly<Record<ImageAspect, { readonly width: number; readonly height: number }>> = {
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
  "9:16": { width: 1080, height: 1920 },
};

export interface PlatformRule {
  readonly id: Platform;
  readonly name: string;
  /** The most a post may hold, counted the platform's way (Reddit: the body). */
  readonly max: number;
  /** How much the AI is asked for: its words only, before code adds the rest. */
  readonly target: number;
  /**
   * How the platform counts: "x" (X's weights: every link is 23, an emoji 2),
   * "graphemes" (what a reader sees as one character: Bluesky), "chars"
   * (code points, near enough for the rest).
   */
  readonly counting: "x" | "graphemes" | "chars";
  /** Reddit: the text's first line is the title, at most this long, and the AI is asked for `titleTarget`. */
  readonly titleMax?: number;
  readonly titleTarget?: number;
  /**
   * Where the link goes: in the text; in the first comment (X and LinkedIn
   * show posts with a link to fewer people); as a link card under the text
   * (Bluesky, social 0.2: its 300 count the whole address, so a link in the
   * text crowded out the facts; whoever posts pastes the draft's link, waits
   * for the card, then deletes the address); or nowhere clickable, the
   * caption saying "Link in bio." (Instagram, TikTok).
   */
  readonly linkIn: "text" | "comment" | "card" | "bio";
  /**
   * A caption under images that carry the facts (TikTok's photo carousel):
   * the hook, the facts in one line (the source's captionFacts), the aside
   * and the hashtags; the slides show the rest.
   */
  readonly captionOnly?: boolean;
  /** Does the text open with the hook, on a line of its own? */
  readonly hookFirst: boolean;
  /**
   * The most of the post's hashtags its text ends with, 0 for none (social
   * 0.2: X 2, Bluesky 3, LinkedIn 5; hashtags are how a small account reaches
   * the people who follow a topic). Where the text runs long they go one at
   * a time, after the aside and the banter and before any fact.
   */
  readonly hashtags: number;
  /** The images it takes: one card, a carousel, or none. */
  readonly image: { readonly aspect: ImageAspect; readonly carousel: boolean } | null;
  /** How the AI is asked to write for it. */
  readonly style: string;
  /** In "aside" mode: the author's aside, the short one where room is tight, or none where a joke doesn't belong. */
  readonly aside: "full" | "short" | "none";
  /**
   * About how many characters the platform's feed shows before it cuts the
   * text with "…more" (social 0.9): what the phone preview cuts at, and where
   * the caption checklist wants the hook. Left out: the feed shows it whole.
   * Approximate by nature (a feed also cuts at a line break, and a phone's
   * width moves it a little), so it's data an app can change
   * (`platformRules`), never a limit.
   */
  readonly foldAt?: number;
}

/**
 * Where each feed folds a post (social 0.9, `PlatformRule.foldAt`), as the
 * caption guides of Dec 2026 agree on them: Instagram shows about 125
 * characters of a caption before "…more"; TikTok about the first 80 to 100
 * over the video (90 here); LinkedIn about 210 before "…see more" (about 140
 * on a phone: an app that wants the phone's can pass `foldAt: 140`); Facebook
 * about 477 before "See more". Sources: blotato.com/tools/post-preview,
 * striphtml.com/text-tools/character-limits, postpane.com/tools/caption-length-checker
 * (Instagram 125, TikTok ~100, LinkedIn ~210 desktop / ~140 mobile, Facebook
 * 477); charcount.tools/platforms/tiktok-caption-limit and
 * counterword.eu/guides/tiktok-character-limits.html (TikTok 80 to 100).
 * X, Threads, Bluesky, Telegram, Discord and Reddit show a post whole.
 */
export const FOLD_AT: Readonly<Partial<Record<Platform, number>>> = { instagram: 125, tiktok: 90, linkedin: 210, facebook: 477 };

export const PLATFORMS: Readonly<Record<Platform, PlatformRule>> = {
  x: { id: "x", name: "X", max: 280, target: 240, counting: "x", linkIn: "comment", hookFirst: false, hashtags: 2, image: { aspect: "1:1", carousel: false }, style: "Punchy: one or two short sentences.", aside: "short" },
  threads: { id: "threads", name: "Threads", max: 500, target: 400, counting: "chars", linkIn: "text", hookFirst: false, hashtags: 1, image: { aspect: "1:1", carousel: false }, style: "Conversational: a few short sentences.", aside: "full" },
  bluesky: { id: "bluesky", name: "Bluesky", max: 300, target: 240, counting: "graphemes", linkIn: "card", hookFirst: false, hashtags: 3, image: { aspect: "1:1", carousel: false }, style: "A few short sentences.", aside: "short" },
  telegram: { id: "telegram", name: "Telegram", max: 4096, target: 600, counting: "chars", linkIn: "text", hookFirst: false, hashtags: 0, image: { aspect: "1:1", carousel: false }, style: "A short update, in a few short lines.", aside: "full" },
  discord: { id: "discord", name: "Discord", max: 2000, target: 600, counting: "chars", linkIn: "text", hookFirst: false, hashtags: 0, image: { aspect: "1:1", carousel: false }, style: "A short update, in a few short lines.", aside: "full" },
  linkedin: { id: "linkedin", name: "LinkedIn", max: 3000, target: 900, counting: "chars", linkIn: "comment", hookFirst: true, hashtags: 5, image: { aspect: "4:5", carousel: false }, style: "Short paragraphs of one or two sentences each.", aside: "full", foldAt: FOLD_AT.linkedin },
  facebook: { id: "facebook", name: "Facebook", max: 63_206, target: 500, counting: "chars", linkIn: "text", hookFirst: true, hashtags: 2, image: { aspect: "4:5", carousel: true }, style: "A few short lines.", aside: "full", foldAt: FOLD_AT.facebook },
  instagram: { id: "instagram", name: "Instagram", max: 2200, target: 400, counting: "chars", linkIn: "bio", hookFirst: true, hashtags: 5, image: { aspect: "4:5", carousel: true }, style: "A few short lines: a caption under a carousel.", aside: "full", foldAt: FOLD_AT.instagram },
  tiktok: { id: "tiktok", name: "TikTok", max: 2200, target: 150, counting: "chars", linkIn: "bio", hookFirst: true, captionOnly: true, hashtags: 5, image: { aspect: "9:16", carousel: true }, style: "One short line: a caption under a photo carousel.", aside: "short", foldAt: FOLD_AT.tiktok },
  reddit: {
    id: "reddit",
    name: "Reddit",
    max: 40_000,
    target: 1200,
    titleMax: 300,
    titleTarget: 120,
    counting: "chars",
    linkIn: "text",
    hookFirst: false,
    hashtags: 0,
    image: null,
    style: "A plain, factual title line, a blank line, then a plain body. No hype.",
    // A data post on Reddit reads as a joke's setup if it ends in one: none there.
    aside: "none",
  },
};

/** Every platform's rule, as an app has them (social 0.9): PLATFORMS, with the app's own changes over it. */
export type PlatformRules = Readonly<Record<Platform, PlatformRule>>;

/** An app's own change to one platform's rule (social 0.9): any of its fields but its id. */
export type PlatformRuleOverride = Partial<Omit<PlatformRule, "id">>;

/**
 * AN APP'S OWN PLATFORM RULES (social 0.9): its changes over PLATFORMS, field
 * by field, such as Facebook's link in the first comment
 * (`{ facebook: { linkIn: "comment" } }`). Plain JSON, so the handler hands
 * them to the screen as they are (`QueueWire.platformRules`).
 */
export type PlatformRuleOverrides = Partial<Readonly<Record<Platform, PlatformRuleOverride>>>;

const LINK_PLACES: readonly PlatformRule["linkIn"][] = ["text", "comment", "card", "bio"];
const COUNTINGS: readonly PlatformRule["counting"][] = ["x", "graphemes", "chars"];
const ASIDES: readonly PlatformRule["aside"][] = ["full", "short", "none"];
const ASPECTS: readonly ImageAspect[] = ["1:1", "4:5", "9:16"];
const wholeAbove0 = (v: unknown): boolean => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const wholeFrom0 = (v: unknown): boolean => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const text1 = (v: unknown): boolean => typeof v === "string" && v.trim().length > 0;

/** Each field an override may set, and what it must be. */
const FIELD_CHECKS: Readonly<Record<keyof PlatformRuleOverride, readonly [(v: unknown) => boolean, string]>> = {
  name: [text1, "some text"],
  max: [wholeAbove0, "a whole number above 0"],
  target: [wholeAbove0, "a whole number above 0"],
  counting: [(v) => COUNTINGS.includes(v as PlatformRule["counting"]), `one of ${COUNTINGS.join(", ")}`],
  titleMax: [wholeAbove0, "a whole number above 0"],
  titleTarget: [wholeAbove0, "a whole number above 0"],
  linkIn: [(v) => LINK_PLACES.includes(v as PlatformRule["linkIn"]), `one of ${LINK_PLACES.join(", ")}`],
  captionOnly: [(v) => typeof v === "boolean", "true or false"],
  hookFirst: [(v) => typeof v === "boolean", "true or false"],
  hashtags: [wholeFrom0, "a whole number, 0 or more"],
  image: [
    (v) => v === null || (typeof v === "object" && ASPECTS.includes((v as { aspect?: ImageAspect }).aspect as ImageAspect) && typeof (v as { carousel?: unknown }).carousel === "boolean"),
    `null, or { aspect: ${ASPECTS.join(" | ")}, carousel: true or false }`,
  ],
  style: [text1, "some text"],
  aside: [(v) => ASIDES.includes(v as PlatformRule["aside"]), `one of ${ASIDES.join(", ")}`],
  foldAt: [wholeAbove0, "a whole number above 0"],
};

/**
 * The rules an app works with (social 0.9): PLATFORMS with its overrides on
 * top, field by field. Throws (a TypeError naming the platform and the field)
 * on an override that isn't a rule: an unknown platform or field, or a value
 * of the wrong kind, so a slip fails where the app starts, not in a post. No
 * overrides: PLATFORMS itself.
 */
export function resolvePlatformRules(overrides?: PlatformRuleOverrides | null, base: PlatformRules = PLATFORMS): PlatformRules {
  if (overrides === undefined || overrides === null) return base;
  if (typeof overrides !== "object" || Array.isArray(overrides)) throw new TypeError("platformRules: expected { [platform]: { field: value } }");
  const out: Record<string, PlatformRule> = { ...base };
  for (const [platform, change] of Object.entries(overrides)) {
    if (change === undefined) continue;
    const rule = base[platform as Platform];
    if (!rule) throw new TypeError(`platformRules: "${platform}" isn't a platform (${Object.keys(base).join(", ")})`);
    if (!change || typeof change !== "object" || Array.isArray(change)) throw new TypeError(`platformRules.${platform}: expected { field: value }`);
    for (const [field, value] of Object.entries(change)) {
      if (value === undefined) continue;
      const check = FIELD_CHECKS[field as keyof PlatformRuleOverride];
      if (!check) throw new TypeError(`platformRules.${platform}.${field}: not a field an app can change`);
      if (!check[0](value)) throw new TypeError(`platformRules.${platform}.${field}: expected ${check[1]}`);
    }
    out[platform] = { ...rule, ...(change as PlatformRuleOverride), id: rule.id };
  }
  return out as PlatformRules;
}

/** Several layers of overrides as one, a later layer's field over an earlier's (the handler's, then the writer's). Null when there are none. */
export function mergePlatformRuleOverrides(...layers: readonly (PlatformRuleOverrides | null | undefined)[]): PlatformRuleOverrides | null {
  const out: Partial<Record<Platform, PlatformRuleOverride>> = {};
  for (const layer of layers) {
    if (!layer) continue;
    for (const [platform, change] of Object.entries(layer) as [Platform, PlatformRuleOverride | undefined][]) {
      if (change) out[platform] = { ...out[platform], ...change };
    }
  }
  return Object.keys(out).length ? out : null;
}

/** X counts every link as this many characters, however long it is. */
export const X_LINK_LENGTH = 23;

const LINK = /https?:\/\/\S+/g;
const EMOJI = /\p{Extended_Pictographic}/u;

let segmenter: Intl.Segmenter | null = null;
function graphemes(text: string): string[] {
  segmenter ??= new Intl.Segmenter("en", { granularity: "grapheme" });
  return Array.from(segmenter.segment(text), (s) => s.segment);
}

/** X's light characters (weight 1): Latin and the common punctuation. Everything else weighs 2. */
function xLight(codePoint: number): boolean {
  return codePoint <= 0x10ff || (codePoint >= 0x2000 && codePoint <= 0x200d) || (codePoint >= 0x2010 && codePoint <= 0x201f) || (codePoint >= 0x2032 && codePoint <= 0x2037);
}

/** A text's length the way X counts it: NFC first, every link 23, an emoji 2, CJK and the like 2. */
function xCount(text: string): number {
  const normal = text.normalize("NFC");
  let n = (normal.match(LINK) ?? []).length * X_LINK_LENGTH;
  for (const g of graphemes(normal.replace(LINK, ""))) {
    if (EMOJI.test(g)) n += 2;
    else for (const ch of g) n += xLight(ch.codePointAt(0)!) ? 1 : 2;
  }
  return n;
}

/** A text's length as a platform counts it (Reddit: the whole text; `measure` splits title and body). `rules`: the app's (social 0.9, `resolvePlatformRules`). */
export function textLength(platform: Platform, text: string, rules: PlatformRules = PLATFORMS): number {
  const rule = rules[platform];
  if (rule.counting === "x") return xCount(text);
  if (rule.counting === "graphemes") return graphemes(text).length;
  return [...text].length;
}

/** Reddit's text is its title line, then the body. */
export function redditParts(text: string): { readonly title: string; readonly body: string } {
  const at = text.indexOf("\n");
  return at < 0 ? { title: text.trim(), body: "" } : { title: text.slice(0, at).trim(), body: text.slice(at + 1).replace(/^\s*\n/, "").trimEnd() };
}

export interface Measure {
  /** As the platform counts it (Reddit: the body). */
  readonly length: number;
  readonly max: number;
  readonly fits: boolean;
  /** Reddit's title line. */
  readonly title?: { readonly length: number; readonly max: number };
}

/** How long a text is for a platform, and whether it fits: what the queue's live count shows. `rules`: the app's (social 0.9). */
export function measure(platform: Platform, text: string, rules: PlatformRules = PLATFORMS): Measure {
  const rule = rules[platform];
  if (rule.titleMax !== undefined) {
    const { title, body } = redditParts(text);
    const t = [...title].length;
    const b = [...body].length;
    return { length: b, max: rule.max, fits: t > 0 && t <= rule.titleMax && b <= rule.max, title: { length: t, max: rule.titleMax } };
  }
  const length = textLength(platform, text, rules);
  return { length, max: rule.max, fits: text.trim().length > 0 && length <= rule.max };
}

export function fits(platform: Platform, text: string, rules: PlatformRules = PLATFORMS): boolean {
  return measure(platform, text, rules).fits;
}

/**
 * The longest start of a text that `ok` accepts: cut after a whole sentence
 * or line if one fits (a post that stops at a full stop reads finished),
 * else after a whole word, with an ellipsis. Empty when nothing fits. For
 * the app's own words; the AI's are never cut, they're refused
 * (./writer.ts).
 */
export function cutToFit(text: string, ok: (cut: string) => boolean): string {
  const whole = text.trimEnd();
  if (ok(whole)) return whole;
  const stops = [...whole.matchAll(/[.!?](?=\s)|\n/g)].map((m) => m.index! + (m[0] === "\n" ? 0 : 1)).reverse();
  for (const at of stops) {
    const cut = whole.slice(0, at).trimEnd();
    if (cut && ok(cut)) return cut;
  }
  const words = whole.split(/(?<=\s)/);
  let lo = 0;
  let hi = words.length;
  // The most words that fit: fitting only gets harder with every word kept.
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ok(`${words.slice(0, mid).join("").trimEnd()}…`)) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? `${words.slice(0, lo).join("").trimEnd()}…` : "";
}

/**
 * The address that opens a platform's composer with the text filled in,
 * for the person (or the agent in their browser) doing the posting. Null
 * where there is none to trust: paste by hand.
 */
export function composeUrl(platform: Platform, text: string): string | null {
  const q = encodeURIComponent(text);
  if (platform === "x") return `https://x.com/intent/post?text=${q}`;
  if (platform === "threads") return `https://www.threads.net/intent/post?text=${q}`;
  if (platform === "bluesky") return `https://bsky.app/intent/compose?text=${q}`;
  if (platform === "linkedin") return `https://www.linkedin.com/feed/?shareActive=true&text=${q}`;
  return null;
}
