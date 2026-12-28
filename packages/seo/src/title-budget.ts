import { Issues } from "./errors.js";
import type { Site } from "./site.js";
import { oneLine } from "./util.js";

/**
 * Fitting a page's own title inside the search-result cutoff, brand suffix
 * included — the problem `brandTitle` and `pageMetadata` leave to the
 * caller, because only the caller knows which words a title can give up.
 * A hiking site's `trailPageTitle` built this by hand (`TITLE_BUDGET = 60 -
 * " | <brand>".length`, then an ordered list of shortenings); a puzzle site's
 * blog titles call the same number `SEO_TITLE_LEAF_MAX_CHARS`. Both numbers
 * are `titleBudget()` here, and `fitTitle()` is the ordered-candidates part.
 */

/**
 * How many characters a page's own title may hold before the brand suffix
 * `brandTitle`/`pageMetadata` appends: `max` (default 60, about where a
 * search result cuts a title off) minus that suffix's length.
 *
 * Pass the `Site` so the number always matches what `brandTitle` actually
 * appends (`site.titleSeparator + site.name`), or pass the suffix text
 * itself for a title built outside `pageMetadata` (a blog layout's own `"
 * | <brand>"` title template).
 */
export function titleBudget(siteOrSuffix: Pick<Site, "name" | "titleSeparator"> | string, max = 60): number {
  const suffix = typeof siteOrSuffix === "string" ? siteOrSuffix : `${siteOrSuffix.titleSeparator}${siteOrSuffix.name}`;
  return max - suffix.length;
}

/**
 * The first of an ordered list of candidates — longest/most descriptive
 * first, shortest/safest last — whose length is within `budget` (the number
 * `titleBudget` returns). A hiking site's `trailPageTitle` built this by hand:
 * drop " Hike", then the state instead of the section, then drop " Trail",
 * then the bare name, keeping the first version that fit.
 *
 * Returns the LAST candidate when none fit — a title a little over budget
 * beats no title at all — so give the shortest, always-safe form last.
 */
export function fitTitle(candidates: readonly string[], budget: number): string {
  const issues = new Issues("fitTitle");
  issues.check(candidates.length > 0, "candidates must not be empty: give at least the shortest, always-safe form");
  issues.throwIfAny();
  for (const candidate of candidates) {
    if (candidate.length <= budget) return candidate;
  }
  return candidates[candidates.length - 1]!;
}

/**
 * Whether `title` is already in use by another item that will render
 * alongside it (case and whitespace insensitive) — the check to make before
 * keeping a shortened, ambiguous form of a name. A hiking site's rule: a bare
 * "Sunset Cliffs" stays bare only when a sibling card is already titled
 * "Sunset Cliffs Trail"; otherwise " Trail" is added so the two cards don't
 * share a title.
 */
export function isTitleTaken(title: string, taken: Iterable<string> | null | undefined): boolean {
  if (!taken) return false;
  const needle = oneLine(title).toLowerCase();
  for (const other of taken) {
    if (oneLine(other).toLowerCase() === needle) return true;
  }
  return false;
}
