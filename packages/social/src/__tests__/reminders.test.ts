import { describe, expect, it } from "vitest";
import { socialPreferencesOf } from "../preferences.js";
import { postingReminder, type ReminderRow } from "../reminders.js";
import type { PostLife } from "../types.js";

/**
 * "TIME TO POST" (social 0.12): what's due for one person — today's posts,
 * earlier ones still to do, and numbers to add — with their hidden platforms
 * left out, and nothing at all when nothing is due.
 */

const NOW = new Date("2026-12-16T15:00:00Z");
const TODAY = "2026-12-16";
const row = (over: Partial<ReminderRow> & { readonly key: string; readonly platform: ReminderRow["platform"] }): ReminderRow => ({
  kind: "launch",
  day: TODAY,
  status: "draft",
  hook: `Hook ${over.key}`,
  postedAt: null,
  metrics: null,
  ...over,
});
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

describe("postingReminder", () => {
  it("lists today's posts with their platforms still to do, and earlier ones still waiting, newest first", () => {
    const reminder = postingReminder(
      [
        row({ key: "today", platform: "facebook" }),
        row({ key: "today", platform: "instagram", status: "approved" }),
        row({ key: "today", platform: "tiktok", status: "posted", postedAt: hoursAgo(1) }),
        row({ key: "monday", platform: "facebook", day: "2026-12-14" }),
        row({ key: "sunday", platform: "facebook", day: "2026-12-13" }),
        row({ key: "next-week", platform: "facebook", day: "2026-12-22" }),
        row({ key: "skipped", platform: "facebook", status: "skipped" }),
      ],
      { today: TODAY, now: NOW },
    );
    expect(reminder?.toPost).toEqual([{ key: "today", hook: "Hook today", day: TODAY, platforms: ["facebook", "instagram"] }]);
    expect(reminder?.waiting.map((p) => p.key)).toEqual(["monday", "sunday"]);
    expect(reminder?.numbers).toEqual([]);
  });

  it("leaves out a platform the person hides, and a stale post", () => {
    const life: PostLife = ({ day }) => ({ until: new Date(`${day}T23:59:59Z`), label: "a day" });
    const reminder = postingReminder(
      [row({ key: "tiktok-only", platform: "tiktok" }), row({ key: "stale", platform: "facebook", day: "2026-12-10" }), row({ key: "mixed", platform: "facebook" }), row({ key: "mixed", platform: "tiktok" })],
      { today: TODAY, now: NOW, hidden: ["tiktok"], life },
    );
    expect(reminder?.toPost).toEqual([{ key: "mixed", hook: "Hook mixed", day: TODAY, platforms: ["facebook"] }]);
    expect(reminder?.waiting).toEqual([]);
  });

  it("asks for a day's numbers a day after posting and a week's a week after, for a few days only", () => {
    const reminder = postingReminder(
      [
        row({ key: "yesterday", platform: "facebook", status: "posted", postedAt: hoursAgo(26) }),
        row({ key: "last-week", platform: "instagram", status: "posted", postedAt: hoursAgo(24 * 7 + 3), metrics: { "24h": { reach: 9, savedAt: "" } } }),
        row({ key: "long-ago", platform: "facebook", status: "posted", postedAt: hoursAgo(24 * 5) }),
        row({ key: "typed", platform: "facebook", status: "posted", postedAt: hoursAgo(30), metrics: { "24h": { reach: 9, savedAt: "" } } }),
        row({ key: "just-now", platform: "facebook", status: "posted", postedAt: hoursAgo(2) }),
      ],
      { today: TODAY, now: NOW },
    );
    expect(reminder?.numbers).toEqual([
      { key: "yesterday", hook: "Hook yesterday", platform: "facebook", at: "24h" },
      { key: "last-week", hook: "Hook last-week", platform: "instagram", at: "7d" },
    ]);
  });

  it("is null when nothing is due, so no reminder goes", () => {
    expect(postingReminder([row({ key: "next-week", platform: "facebook", day: "2026-12-22" })], { today: TODAY, now: NOW })).toBeNull();
    expect(postingReminder([], { today: TODAY, now: NOW })).toBeNull();
  });
});

describe("the reminder choice", () => {
  it("is kept when it's a yes or a no, and dropped otherwise", () => {
    expect(socialPreferencesOf({ reminders: false })).toEqual({ reminders: false });
    expect(socialPreferencesOf({ reminders: true, hidden: ["tiktok"] })).toEqual({ hidden: ["tiktok"], reminders: true });
    expect(socialPreferencesOf({ reminders: "yes" })).toEqual({});
  });
});
