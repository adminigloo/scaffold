import { effectiveStatus, isOpen } from "./expiry.js";
import { postMetricsOf, readingDue, type MetricTime } from "./results.js";
import type { Platform, PostLife, PostStatus } from "./types.js";

/**
 * "TIME TO POST" (social 0.12): what one person has to do on the posts
 * screen today, for a reminder the app sends them (an email, a push; the
 * package sends nothing). Pure: the app reads the rows and the person's
 * hidden platforms, this sorts out what's due.
 *
 *   toPost   posts planned for today with a platform still to do
 *   waiting  posts from earlier days still to do (and not gone stale)
 *   numbers  posted platforms whose 24-hour or 7-day numbers are due
 *
 * A platform the person hides is left out everywhere, as on the screen.
 * Nothing due: null, and no reminder goes.
 */

/** How long after posting a reminder asks for each reading: the 24-hour numbers until day 3, the 7-day ones until day 10. */
export const ASK_UNTIL_DAYS: Readonly<Record<MetricTime, number>> = { "24h": 3, "7d": 10 };

/** What the reminder needs of a queue row. */
export interface ReminderRow {
  readonly key: string;
  readonly kind: string;
  readonly platform: Platform;
  readonly day: string;
  readonly status: PostStatus;
  readonly hook: string;
  readonly postedAt: Date | null;
  readonly metrics: unknown;
}

/** One post to do something with: its hook, its day, and the platforms concerned. */
export interface ReminderPost {
  readonly key: string;
  readonly hook: string;
  readonly day: string;
  readonly platforms: readonly Platform[];
}

/** One posted platform whose numbers are due. */
export interface ReminderNumbers {
  readonly key: string;
  readonly hook: string;
  readonly platform: Platform;
  readonly at: MetricTime;
}

export interface PostingReminder {
  readonly toPost: readonly ReminderPost[];
  readonly waiting: readonly ReminderPost[];
  readonly numbers: readonly ReminderNumbers[];
}

export interface PostingReminderOptions {
  /** The business's today (YYYY-MM-DD). */
  readonly today: string;
  readonly now: Date;
  /** The platforms this person hides (their `SocialPreferences.hidden`). */
  readonly hidden?: readonly Platform[];
  /** The app's PostLife: an earlier day's post past it has gone stale and isn't asked for. */
  readonly life?: PostLife;
  /** Most posts in each list (the rest are on the screen). Default 10. */
  readonly most?: number;
}

/** What's due for one person, or null when nothing is. */
export function postingReminder(rows: readonly ReminderRow[], options: PostingReminderOptions): PostingReminder | null {
  const hidden = new Set(options.hidden ?? []);
  const most = options.most ?? 10;
  const shown = rows.filter((r) => !hidden.has(r.platform));

  const open = new Map<string, { hook: string; day: string; platforms: Platform[] }>();
  for (const r of shown) {
    if (r.day > options.today) continue;
    if (!isOpen(effectiveStatus(r, options.life, options.now))) continue;
    const post = open.get(r.key) ?? { hook: r.hook, day: r.day, platforms: [] };
    if (!post.platforms.includes(r.platform)) post.platforms.push(r.platform);
    open.set(r.key, post);
  }
  const posts = [...open.entries()].map(([key, p]) => ({ key, hook: p.hook, day: p.day, platforms: p.platforms }));
  const toPost = posts.filter((p) => p.day === options.today).slice(0, most);
  const waiting = posts
    .filter((p) => p.day < options.today)
    .sort((a, b) => b.day.localeCompare(a.day))
    .slice(0, most);

  const numbers: ReminderNumbers[] = [];
  for (const r of shown) {
    if (r.status !== "posted") continue;
    const at = readingDue(r.postedAt ? r.postedAt.toISOString() : null, postMetricsOf(r.metrics), options.now);
    // Asked for a few days only, so a reading never typed doesn't ride in every reminder after; the card still has the boxes.
    const age = r.postedAt ? (options.now.getTime() - r.postedAt.getTime()) / 86_400_000 : Number.POSITIVE_INFINITY;
    if (at && age < ASK_UNTIL_DAYS[at]) numbers.push({ key: r.key, hook: r.hook, platform: r.platform, at });
  }

  if (!toPost.length && !waiting.length && !numbers.length) return null;
  return { toPost, waiting, numbers: numbers.slice(0, most) };
}
