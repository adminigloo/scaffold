import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addDays, addMonths, calendarRange, daysBetween, daysFrom, isDay, PLAN_AHEAD_DAYS, plannable, weekStart } from "../days.js";
import { createSocialAdminHandlers } from "../handlers.js";
import { genericHonesty } from "../honesty.js";
import { shownPlatforms, socialPreferencesOf } from "../preferences.js";
import { queueSectionsOf } from "../sections.js";
import { launchSource } from "../sources.js";
import { postStore } from "../store.js";
import type { CalendarWire, ComposeWire, QueueWire, SocialPreferences } from "../wire.js";
import { row } from "./fixtures.js";
import { createTestDb, type TestDb } from "./pglite.js";

/**
 * PLANNING POSTS BY DAY (social 0.10): the date sums, the Upcoming section,
 * a post moved to another day with every platform of it, the calendar's
 * read, a planned day on compose, and each person's choices for the screen
 * kept per company and person.
 */

describe("calendar days", () => {
  it("knows a real date, and sums days and months across a month and a year's end", () => {
    expect(isDay("2026-12-21")).toBe(true);
    expect(isDay("2026-02-30")).toBe(false);
    expect(isDay("2026-12-1")).toBe(false);
    expect(isDay(20261221)).toBe(false);
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetween("2026-12-30", "2027-01-02")).toBe(3);
    expect(addMonths("2026-12-16", 1)).toBe("2027-01-01");
    expect(addMonths("2026-01-31", -1)).toBe("2025-12-01");
  });

  it("starts a week on Sunday and lays a month out in whole weeks", () => {
    expect(weekStart("2026-12-16")).toBe("2026-12-13");
    expect(weekStart("2026-12-13")).toBe("2026-12-13");
    expect(calendarRange("week", "2026-12-16")).toEqual({ from: "2026-12-13", to: "2026-12-19" });
    // December 2026 starts on a Tuesday and ends on a Thursday: Nov 29 to Jan 2, five weeks.
    expect(calendarRange("month", "2026-12-16")).toEqual({ from: "2026-11-29", to: "2027-01-02" });
    expect(daysFrom("2026-11-29", "2027-01-02")).toHaveLength(35);
  });

  it("plans a post for today up to a year ahead, never the past, never further", () => {
    expect(plannable("2026-12-16", "2026-12-16")).toBe(true);
    expect(plannable(addDays("2026-12-16", PLAN_AHEAD_DAYS), "2026-12-16")).toBe(true);
    expect(plannable(addDays("2026-12-16", PLAN_AHEAD_DAYS + 1), "2026-12-16")).toBe(false);
    expect(plannable("2026-12-15", "2026-12-16")).toBe(false);
    expect(plannable("not a day", "2026-12-16")).toBe(false);
  });
});

describe("a person's choices for the screen", () => {
  it("keeps only real platforms, once each and in the module's order, and a view that is one", () => {
    expect(socialPreferencesOf({ hidden: ["tiktok", "nope", "x", "tiktok", 3], calendar: "month", extra: true })).toEqual({ hidden: ["x", "tiktok"], calendar: "month" });
    expect(socialPreferencesOf({ calendar: "year" })).toEqual({});
    expect(socialPreferencesOf(null)).toEqual({});
    expect(socialPreferencesOf("hidden")).toEqual({});
  });

  it("shows every platform not hidden, in the app's order, and all of them rather than none", () => {
    const app = ["facebook", "instagram", "tiktok", "linkedin"] as const;
    expect(shownPlatforms({ hidden: ["tiktok", "linkedin"] }, app)).toEqual(["facebook", "instagram"]);
    expect(shownPlatforms(null, app)).toEqual(app);
    // A platform the app starts posting to later shows, because only what was hidden is kept.
    expect(shownPlatforms({ hidden: ["tiktok"] }, [...app, "threads"])).toEqual(["facebook", "instagram", "linkedin", "threads"]);
    expect(shownPlatforms({ hidden: [...app] }, app)).toEqual(app);
  });
});

describe("the Upcoming section", () => {
  const NOW = new Date("2026-12-16T15:00:00Z");
  it("holds posts planned for a later day, soonest first, and never calls them earlier days'", () => {
    const rows = [
      row({ key: "later", platform: "facebook", day: "2026-12-24" }),
      row({ key: "later", platform: "instagram", day: "2026-12-24", status: "approved" }),
      row({ key: "soon", platform: "facebook", day: "2026-12-18" }),
      row({ key: "today", platform: "facebook", day: "2026-12-16" }),
      row({ key: "stale", platform: "facebook", day: "2026-12-10" }),
      // Posted early, on a day still ahead: nothing left to do, so it's history.
      row({ key: "early", platform: "facebook", day: "2026-12-20", status: "posted", postedUrl: "https://example.com/p" }),
    ];
    const s = queueSectionsOf(rows, { today: "2026-12-16", now: NOW });
    expect([...new Set(s.upcoming.map((r) => r.key))]).toEqual(["soon", "later"]);
    expect(s.upcoming.filter((r) => r.key === "later")).toHaveLength(2);
    expect(s.today.map((r) => r.key)).toEqual(["today"]);
    expect(s.earlier.map((r) => r.key)).toEqual(["stale"]);
    expect(s.history.map((r) => r.key)).toEqual(["early"]);
    expect(s.ready.map((r) => r.key)).toEqual(["later"]);
  });
});

describe("planning over a real Postgres", () => {
  let test: TestDb;
  const SAVED = new Map<string, unknown>();
  beforeEach(async () => {
    test = await createTestDb();
    SAVED.clear();
  });
  afterEach(async () => {
    await test.close();
  });

  const handlerFor = (options: { readonly userId?: string | null; readonly keep?: boolean } = {}) =>
    createSocialAdminHandlers({
      db: test.db,
      resolveTenant: (req) => /\/api\/app\/([^/]+)\//.exec(new URL(req.url).pathname)?.[1] ?? null,
      authorize: () => (options.userId === null ? true : { userId: options.userId ?? "rachel" }),
      compose: (input) =>
        launchSource({
          key: input.key,
          facts: input.facts,
          author: "Alpha",
          voice: "Plain.",
          day: input.day,
          link: "https://example.com",
          hashtags: [],
          platforms: ["facebook", "instagram", "tiktok"],
          images: (platform, hook) => [{ url: `https://example.com/card?p=${platform}`, alt: hook, width: 1080, height: 1350 }],
        }),
      writer: () => ({ complete: null, honesty: genericHonesty, mode: "aside" }),
      platforms: ["facebook", "instagram", "tiktok"],
      today: () => "2026-12-16",
      now: () => new Date("2026-12-16T15:00:00Z"),
      ...(options.keep === false
        ? {}
        : {
            preferences: {
              read: ({ tenantId, userId }) => SAVED.get(`${tenantId}:${userId}`) ?? null,
              write: ({ tenantId, userId }, chosen: SocialPreferences) => void SAVED.set(`${tenantId}:${userId}`, chosen),
            },
          }),
    });
  const url = (tenant: string, path: string) => `http://localhost/api/app/${tenant}/posts/${path}`;
  const get = (tenant: string, path: string) => new Request(url(tenant, path), { headers: { "sec-fetch-site": "same-origin" } });
  const post = (tenant: string, path: string, body: unknown) =>
    new Request(url(tenant, path), { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) });

  it("writes a post for a planned day, lists it under Upcoming, and refuses a day in the past or past a year", async () => {
    const { handle } = handlerFor();
    const res = await handle(post("alpha", "v1/admin/compose", { facts: "Holiday hours: open Dec 24, 9 to noon.", day: "2026-12-22" }));
    expect(res.status).toBe(201);
    const key = ((await res.json()) as ComposeWire).key;
    const queue = (await (await handle(get("alpha", "v1/admin/posts"))).json()) as QueueWire;
    expect(queue.sections.upcoming.map((r) => [r.key, r.day, r.platform])).toEqual([
      [key, "2026-12-22", "facebook"],
      [key, "2026-12-22", "instagram"],
      [key, "2026-12-22", "tiktok"],
    ]);
    expect(queue.sections.today).toEqual([]);
    for (const day of ["2026-12-15", addDays("2026-12-16", PLAN_AHEAD_DAYS + 1), "Dec 22"]) {
      const refused = await handle(post("alpha", "v1/admin/compose", { facts: "New hours.", day }));
      expect([refused.status, ((await refused.json()) as { error: { message: string } }).error.message], day).toEqual([400, "Pick a day from today to a year ahead (365 days)."]);
    }
    // No day: today, as before.
    expect((await handle(post("alpha", "v1/admin/compose", { facts: "Open today." }))).status).toBe(201);
    expect(((await (await handle(get("alpha", "v1/admin/posts"))).json()) as QueueWire).sections.today).toHaveLength(3);
  });

  it("moves every platform of a post still to do, leaves what's posted, and refuses a past day or another company's post", async () => {
    const { handle } = handlerFor();
    const key = ((await (await handle(post("alpha", "v1/admin/compose", { facts: "Gift cards are in." }))).json()) as ComposeWire).key;
    const store = postStore(test.db, { tenantId: "alpha" });
    const [facebook, instagram, tiktok] = await store.list({ keys: [key] }).then((rows) => ["facebook", "instagram", "tiktok"].map((p) => rows.find((r) => r.platform === p)!));
    await store.markPosted(tiktok!.id, "https://example.com/tiktok");

    const moved = await handle(post("alpha", `v1/admin/posts/${instagram!.id}/day`, { day: "2026-12-20" }));
    expect(moved.status).toBe(200);
    const after = await store.list({ keys: [key] });
    expect(Object.fromEntries(after.map((r) => [r.platform, r.day]))).toEqual({ facebook: "2026-12-20", instagram: "2026-12-20", tiktok: "2026-12-16" });

    expect((await handle(post("alpha", `v1/admin/posts/${facebook!.id}/day`, { day: "2026-12-15" }))).status).toBe(400);
    expect((await handle(post("bravo", `v1/admin/posts/${facebook!.id}/day`, { day: "2026-12-21" }))).status).toBe(404);
    // Every platform posted or skipped: nothing left to move.
    await store.markPosted(facebook!.id, "https://example.com/fb");
    await store.skip(instagram!.id);
    expect((await handle(post("alpha", `v1/admin/posts/${facebook!.id}/day`, { day: "2026-12-21" }))).status).toBe(409);
  });

  it("reads the calendar's days, with each platform's status and first picture, inside the company only", async () => {
    const { handle } = handlerFor();
    await handle(post("alpha", "v1/admin/compose", { facts: "Wreath class on the 18th.", day: "2026-12-18" }));
    await handle(post("alpha", "v1/admin/compose", { facts: "Next month's hunt.", day: "2027-01-05" }));
    await handle(post("bravo", "v1/admin/compose", { facts: "Bravo's own post.", day: "2026-12-18" }));

    const week = (await (await handle(get("alpha", "v1/admin/calendar"))).json()) as CalendarWire;
    expect([week.from, week.to, week.today]).toEqual(["2026-12-13", "2026-12-19", "2026-12-16"]);
    expect(week.entries.map((e) => [e.day, e.platform, e.status])).toEqual([
      ["2026-12-18", "facebook", "draft"],
      ["2026-12-18", "instagram", "draft"],
      ["2026-12-18", "tiktok", "draft"],
    ]);
    expect(week.entries[0]!.thumb?.url).toBe("https://example.com/card?p=facebook");
    expect(JSON.stringify(week)).not.toContain("Bravo");

    const month = (await (await handle(get("alpha", "v1/admin/calendar?from=2026-11-29&to=2027-01-09"))).json()) as CalendarWire;
    expect(new Set(month.entries.map((e) => e.day))).toEqual(new Set(["2026-12-18", "2027-01-05"]));
    expect((await handle(get("alpha", "v1/admin/calendar?from=2026-12-01&to=2027-02-01"))).status).toBe(400);
    expect((await handle(get("alpha", "v1/admin/calendar?from=2026-12-19&to=2026-12-13"))).status).toBe(400);
  });

  it("keeps each person's choices to them, in their company, and says when they can't be kept", async () => {
    const rachel = handlerFor({ userId: "rachel" });
    expect(((await (await rachel.handle(get("alpha", "v1/admin/posts"))).json()) as QueueWire).canSavePreferences).toBe(true);
    const saved = await rachel.handle(post("alpha", "v1/admin/preferences", { hidden: ["tiktok", "made-up"], calendar: "month" }));
    expect(await saved.json()).toEqual({ preferences: { hidden: ["tiktok"], calendar: "month" } });
    expect(((await (await rachel.handle(get("alpha", "v1/admin/posts"))).json()) as QueueWire).preferences).toEqual({ hidden: ["tiktok"], calendar: "month" });
    // Another person, and Rachel in another company, start with nothing hidden.
    expect(((await (await handlerFor({ userId: "wes" }).handle(get("alpha", "v1/admin/posts"))).json()) as QueueWire).preferences).toBeUndefined();
    expect(((await (await rachel.handle(get("bravo", "v1/admin/posts"))).json()) as QueueWire).preferences).toBeUndefined();
    // No one signed in to keep them for, or an app that keeps none: the screen keeps them in the browser.
    const nobody = handlerFor({ userId: null });
    expect(((await (await nobody.handle(get("alpha", "v1/admin/posts"))).json()) as QueueWire).canSavePreferences).toBeUndefined();
    expect((await nobody.handle(post("alpha", "v1/admin/preferences", { hidden: [] }))).status).toBe(400);
    expect((await handlerFor({ keep: false }).handle(post("alpha", "v1/admin/preferences", { hidden: [] }))).status).toBe(404);
  });

  it("never takes the queue down when the app's preferences can't be read", async () => {
    const broken = createSocialAdminHandlers({
      db: test.db,
      tenantId: "alpha",
      authorize: () => ({ userId: "rachel" }),
      compose: () => {
        throw new Error("never");
      },
      writer: () => ({ complete: null }),
      preferences: {
        read: () => {
          throw new Error("storage down");
        },
        write: () => undefined,
      },
    });
    const res = await broken.handle(new Request("http://localhost/api/admin/posts/v1/admin/posts"));
    expect(res.status).toBe(200);
    expect(((await res.json()) as QueueWire).preferences).toBeUndefined();
  });
});
