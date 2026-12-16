import { PLATFORM_IDS, type Platform } from "./types.js";
import type { SocialPreferences } from "./wire.js";

/**
 * A PERSON'S CHOICES FOR THE POSTS SCREEN (social 0.10), read from anything:
 * what a request sent, what the app stored. Only what's known survives —
 * platforms that are platforms, each once and in the module's order, and a
 * calendar view that is one — so a stale or hand-edited value never breaks
 * the screen. Nothing left: an empty object (every platform shows).
 *
 * WHAT'S KEPT IS WHAT'S HIDDEN, not what's shown: a platform the app starts
 * posting to later shows up for everyone until they uncheck it, rather than
 * staying out of sight because nobody had a chance to check it.
 */
export function socialPreferencesOf(value: unknown): SocialPreferences {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const raw = value as { readonly hidden?: unknown; readonly calendar?: unknown; readonly reminders?: unknown };
  const out: { hidden?: Platform[]; calendar?: "week" | "month"; reminders?: boolean } = {};
  if (Array.isArray(raw.hidden)) {
    const asked = new Set(raw.hidden.filter((p): p is string => typeof p === "string"));
    out.hidden = PLATFORM_IDS.filter((p) => asked.has(p));
  }
  if (raw.calendar === "week" || raw.calendar === "month") out.calendar = raw.calendar;
  if (typeof raw.reminders === "boolean") out.reminders = raw.reminders;
  return out;
}

/**
 * The platforms a person sees, of the ones the app posts to, in its order:
 * every one they haven't hidden. Hiding every one of them (a saved choice
 * from before the app changed its platforms) shows them all rather than an
 * empty screen.
 */
export function shownPlatforms(preferences: SocialPreferences | null | undefined, appPlatforms: readonly Platform[]): readonly Platform[] {
  const hidden = preferences?.hidden ?? [];
  const kept = appPlatforms.filter((p) => !hidden.includes(p));
  return kept.length ? kept : appPlatforms;
}
