import { PLATFORMS, type PlatformRules } from "./platforms.js";
import { MAX_HASHTAGS } from "./sources.js";
import type { Platform } from "./types.js";
import type { AiWrites } from "./writer.js";

/**
 * THE POSTS SCREEN'S OWN WORDS THAT DEPEND ON THE APP (social 0.9): what the
 * compose form says the AI adds (only what the app's writer really has it
 * write), and the hashtag field's hint (only the platforms the app posts to).
 * Pure, so an app's own screen can say the same.
 */

/**
 * How a screen names a post's steps. "solo" (the default since 0.9): a person
 * who writes and posts alone, Draft → Ready → Posted, "Mark ready". "review":
 * a team where someone signs off, Draft → Approved → Posted, "Approve". The
 * statuses underneath are the same either way ("approved").
 */
export type Workflow = "solo" | "review";

/** "Instagram", "Instagram and TikTok", "X, Threads and Bluesky". */
export function listOf(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)!}`;
}

/**
 * The hashtag field's hint for the platforms an app posts to, by their rules:
 * "Hashtags (optional, up to five; Instagram and TikTok take all 5, Facebook
 * the first 2)". Null when none of them takes hashtags (no field, then).
 */
export function hashtagHint(platforms: readonly Platform[], rules: PlatformRules = PLATFORMS): string | null {
  const counts = new Map<number, string[]>();
  for (const p of new Set(platforms)) {
    const rule = rules[p];
    if (!rule) continue;
    const n = Math.min(MAX_HASHTAGS, Math.max(0, rule.hashtags));
    counts.set(n, [...(counts.get(n) ?? []), rule.name]);
  }
  const taking = [...counts.entries()].filter(([n]) => n > 0).sort((a, b) => b[0] - a[0]);
  if (!taking.length) return null;
  const parts = taking.map(([n, names], i) => {
    const how = n >= MAX_HASHTAGS ? `all ${MAX_HASHTAGS}` : `the first ${n}`;
    return i === 0 ? `${listOf(names)} ${names.length === 1 ? "takes" : "take"} ${how}` : `${listOf(names)} ${how}`;
  });
  const none = counts.get(0);
  if (none?.length) parts.push(`${listOf(none)} none`);
  return `Hashtags (optional, up to five; ${parts.join(", ")})`;
}

/**
 * The compose form's hint, saying only what's true of the app's writer
 * (`QueueWire.aiWrites`): no sign-off promised where the writer asks for
 * none (`candidates: 0`), no AI where there is none. Unknown (a handler from
 * before 0.9): what's true of every writer, the facts in the person's words.
 */
export function composeHint({ businessName, aiWrites, workflow = "solo" }: { readonly businessName?: string | null; readonly aiWrites?: AiWrites | null; readonly workflow?: Workflow }): string {
  const posts = businessName ? `${businessName}'s posts` : "Your posts";
  const what =
    aiWrites === "nothing"
      ? `${posts} go out in your own words, laid out for each platform.`
      : aiWrites === "hook"
        ? `${posts} keep your words for every fact; the AI writes only the line on the images, using only your numbers.`
        : aiWrites === "hook-and-sign-off"
          ? `${posts} keep your words for every fact; the AI adds only the line on the images and a short sign-off, using only your numbers.`
          : aiWrites === "words"
            ? `The AI writes ${businessName ? `${businessName}'s` : "your"} posts for each platform around your facts, using only your numbers.`
            : `${posts} keep your words for every fact.`;
  const then = workflow === "review" ? "Every draft waits here for you to approve." : "Every draft waits here until you mark it ready.";
  return `Type what's true in a sentence or two, numbers and all. ${what} ${then}`;
}
