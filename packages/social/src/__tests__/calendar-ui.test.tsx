// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSocialAdminHandlers } from "../handlers.js";
import { PLATFORMS } from "../platforms.js";
import { launchSource } from "../sources.js";
import { gridTiles, InstagramGrid } from "../ui/InstagramGrid.js";
import { PlatformFilter } from "../ui/PlatformFilter.js";
import { PostCalendar, postsByDay, rangeTitle } from "../ui/PostCalendar.js";
import { PostQueue } from "../ui/PostQueue.js";
import { PostsAdmin } from "../ui/PostsAdmin.js";
import { PostNumbers } from "../ui/PostNumbers.js";
import { orderResults, WhatWorked } from "../ui/WhatWorked.js";
import type { ResultRow } from "../wire.js";
import type { QueuePostView } from "../view.js";
import type { CalendarEntry, CalendarWire, SocialPreferences } from "../wire.js";
import { createTestDb, type TestDb } from "./pglite.js";

/**
 * THE PLANNING SCREENS (social 0.10): the platform filter hides a platform
 * everywhere and remembers it, a card offers Change day, the calendar lays
 * posts out by day, the Instagram grid orders what's planned, and the whole
 * posts screen does all of it over the real handler.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let test: TestDb;
beforeEach(async () => {
  test = await createTestDb();
  localStorage.clear();
});
afterEach(async () => {
  document.body.innerHTML = "";
  await test.close();
});

const view = (over: Partial<QueuePostView> = {}): QueuePostView => ({
  id: "p1",
  key: "launch:1",
  kind: "launch",
  platform: "facebook",
  author: "Maple & Rye",
  day: "2026-12-16",
  title: "Open on Saturdays",
  text: "We're open on Saturdays now, 9 to 1.",
  hook: "Saturdays, 9 to 1.",
  images: [{ url: "https://example.com/card.png?sig=x", alt: "The card", width: 1080, height: 1350 }],
  firstComment: null,
  templateText: "We're open on Saturdays now, 9 to 1.",
  writtenBy: "template",
  note: null,
  linkUrl: "https://example.com/hours",
  status: "draft",
  postedUrl: null,
  postedAt: null,
  expiresAt: null,
  expiresLabel: null,
  updatedAt: "2026-12-16T15:00:00.000Z",
  ...over,
});
const ok = async () => undefined;
const noActions = { save: ok, approve: ok, markPosted: ok, skip: ok, reschedule: ok };

async function mount(element: ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(element));
  return { container, unmount: () => act(async () => root.unmount()) };
}

async function settle(until: () => boolean, label: string) {
  for (let i = 0; i < 200 && !until(); i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  expect(until(), label).toBe(true);
}

function setValue(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!;
  setter.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

const buttonNamed = (container: ParentNode, name: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(name)) as HTMLButtonElement | undefined;

describe("the queue with platforms hidden", () => {
  const post = [view({ id: "fb", platform: "facebook" }), view({ id: "ig", platform: "instagram" }), view({ id: "tt", platform: "tiktok", images: [] })];

  it("keeps a hidden platform's tab, its count and Mark all ready out of the card", () => {
    const html = renderToStaticMarkup(<PostQueue posts={post} actions={noActions} shown={["facebook", "instagram"]} />);
    expect(html).toContain(">Facebook<");
    expect(html).toContain(">Instagram<");
    expect(html).not.toContain(">TikTok<");
    expect(html).toContain("Mark all ready (2)");
    expect(renderToStaticMarkup(<PostQueue posts={post} actions={noActions} />)).toContain("Mark all ready (3)");
  });

  it("says so when every post is on a platform that's hidden", () => {
    expect(renderToStaticMarkup(<PostQueue posts={[post[2]!]} actions={noActions} shown={["facebook"]} />)).toContain("Nothing here for the platforms you&#x27;re showing.");
    expect(renderToStaticMarkup(<PostQueue posts={[]} actions={noActions} shown={["facebook"]} empty="Nothing yet." />)).toContain("Nothing yet.");
  });

  it("offers Change day on a post still to do, from today on, and not on one that's done", () => {
    const html = renderToStaticMarkup(<PostQueue posts={post} actions={noActions} today="2026-12-16" />);
    expect(html).toContain("<summary>Change day</summary>");
    expect(html).toContain('min="2026-12-16"');
    expect(html).toContain('max="2027-12-16"');
    expect(renderToStaticMarkup(<PostQueue posts={[view({ status: "posted", postedUrl: "https://example.com/p" })]} actions={noActions} today="2026-12-16" />)).not.toContain("<summary>Change day</summary>");
    expect(renderToStaticMarkup(<PostQueue posts={post} actions={noActions} />)).not.toContain("<summary>Change day</summary>");
  });
});

describe("the platform filter", () => {
  it("checks the platforms shown, keeps the last one checked, and says where the checkmarks are kept", async () => {
    const changes: (readonly string[])[] = [];
    const m = await mount(<PlatformFilter platforms={["facebook", "instagram", "tiktok"]} shown={["facebook"]} rules={PLATFORMS} savedTo="account" onChange={(next) => changes.push(next)} />);
    const boxes = [...m.container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map((b) => [b.checked, b.disabled])).toEqual([
      [true, true],
      [false, false],
      [false, false],
    ]);
    expect(m.container.textContent).toContain("saved to your account");
    await act(async () => boxes[2]!.click());
    expect(changes).toEqual([["facebook", "tiktok"]]);
    await m.unmount();
  });
});

describe("the calendar", () => {
  const entry = (over: Partial<CalendarEntry>): CalendarEntry => ({
    id: "e1",
    key: "launch:1",
    kind: "launch",
    day: "2026-12-18",
    title: "Wreath class",
    hook: "Wreath class on the 18th",
    platform: "facebook",
    status: "draft",
    thumb: { url: "https://example.com/t.png", alt: "", width: 1080, height: 1350 },
    postedUrl: null,
    ...over,
  });
  const data: CalendarWire = {
    from: "2026-11-29",
    to: "2027-01-02",
    today: "2026-12-16",
    entries: [
      entry({ id: "a", platform: "facebook" }),
      entry({ id: "b", platform: "tiktok", status: "approved" }),
      entry({ id: "c", key: "launch:2", day: "2026-12-14", hook: "Last week's post", status: "posted", postedUrl: "https://example.com/p", thumb: null }),
    ],
  };
  const common = { today: "2026-12-16", onView: () => undefined, onAnchor: () => undefined, data, rules: PLATFORMS, canOpen: (key: string) => key === "launch:1", onOpen: () => undefined };

  it("groups each day's platforms into one post, leaving hidden platforms out", () => {
    const byDay = postsByDay(data.entries, ["facebook", "instagram"]);
    expect(byDay.get("2026-12-18")?.map((p) => [p.key, p.platforms.map((x) => x.platform)])).toEqual([["launch:1", ["facebook"]]]);
    expect(postsByDay(data.entries, null).get("2026-12-18")?.[0]?.platforms.map((x) => x.status)).toEqual(["draft", "approved"]);
  });

  it("titles a week and a month in plain words", () => {
    expect(rangeTitle("week", "2026-12-16")).toBe("Dec 13 – 19, 2026");
    expect(rangeTitle("week", "2026-12-30")).toBe("Dec 27, 2026 – Jan 2, 2027");
    expect(rangeTitle("week", "2026-11-30")).toBe("Nov 29 – Dec 5, 2026");
    expect(rangeTitle("month", "2026-12-16")).toBe("December 2026");
  });

  it("shows a week's days with their posts, opens a post's card, and plans a post on a day from today on", async () => {
    const opened: string[] = [];
    const planned: string[] = [];
    const m = await mount(<PostCalendar {...common} view="week" anchor="2026-12-16" shown={null} onOpen={(k) => opened.push(k)} onPlan={(d) => planned.push(d)} onMove={() => undefined} />);
    const days = [...m.container.querySelectorAll(".social-cal-day")];
    expect(days.map((d) => d.querySelector("h3")?.textContent)).toEqual(["Sun Dec 13", "Mon Dec 14", "Tue Dec 15", "Wed Dec 16Today", "Thu Dec 17", "Fri Dec 18", "Sat Dec 19"]);
    const friday = days[5]!;
    const chip = friday.querySelector("button.social-cal-post") as HTMLButtonElement;
    expect(chip.getAttribute("aria-label")).toBe("Wreath class on the 18th. Facebook: draft, TikTok: ready. Open its card.");
    expect(chip.getAttribute("draggable")).toBe("true");
    await act(async () => chip.click());
    expect(opened).toEqual(["launch:1"]);
    // A post whose card isn't on the page (it went out a while ago): read, with its link, not a button.
    expect(days[1]!.querySelector("button.social-cal-post")).toBeNull();
    expect(days[1]!.querySelector("a")?.getAttribute("href")).toBe("https://example.com/p");
    // Plan a post: from today on, never on a day gone by.
    expect(days[2]!.querySelector(".social-cal-plan")).toBeNull();
    await act(async () => (days[6]!.querySelector(".social-cal-plan") as HTMLButtonElement).click());
    expect(planned).toEqual(["2026-12-19"]);
    await m.unmount();
  });

  it("shows a month's dates with each day's count, and lists the day picked under it", async () => {
    const m = await mount(<PostCalendar {...common} view="month" anchor="2026-12-16" shown={null} />);
    expect(m.container.querySelectorAll("td.social-cal-cell")).toHaveLength(35);
    const dates = [...m.container.querySelectorAll<HTMLButtonElement>("button.social-cal-date")];
    const eighteenth = dates.find((b) => b.getAttribute("aria-label")?.startsWith("Fri Dec 18"))!;
    expect(eighteenth.getAttribute("aria-label")).toBe("Fri Dec 18: 1 post");
    // Today is picked first.
    expect(m.container.querySelector(".social-cal-picked h3")?.textContent).toBe("Wed Dec 16");
    await act(async () => eighteenth.click());
    expect(eighteenth.getAttribute("aria-pressed")).toBe("true");
    expect(m.container.querySelector(".social-cal-picked")?.textContent).toContain("Wreath class on the 18th");
    await m.unmount();
  });
});

describe("the Instagram grid", () => {
  it("puts the last post planned top left, back to the soonest, then what's posted, newest first", () => {
    const rows = [
      view({ id: "1", key: "soon", platform: "instagram", day: "2026-12-17" }),
      view({ id: "2", key: "later", platform: "instagram", day: "2026-12-24" }),
      view({ id: "3", key: "up", platform: "instagram", day: "2026-12-10", status: "posted", postedAt: "2026-12-10T18:00:00.000Z" }),
      view({ id: "4", key: "fb-only", platform: "facebook", day: "2026-12-20" }),
      view({ id: "5", key: "old", platform: "instagram", day: "2026-12-12" }),
    ];
    expect(gridTiles(rows, "2026-12-16").map((t) => [t.key, t.planned])).toEqual([
      ["later", true],
      ["soon", true],
      ["up", false],
    ]);
    expect(renderToStaticMarkup(<InstagramGrid rows={rows} today="2026-12-16" />)).toContain("Planned · Thu Dec 24");
    // Nothing planned: no grid.
    expect(renderToStaticMarkup(<InstagramGrid rows={[rows[2]!]} today="2026-12-16" />)).toBe("");
  });
});

describe("the posts screen with planning, over the real handler", () => {
  it("plans a post for a later day, shows it under Upcoming and on the calendar, moves it, and keeps the platform filter to the person", async () => {
    const saved = new Map<string, SocialPreferences>();
    const { handle } = createSocialAdminHandlers({
      db: test.db,
      tenantId: "alpha",
      authorize: () => ({ userId: "rachel" }),
      compose: (input) =>
        launchSource({
          key: input.key,
          facts: input.facts,
          author: "Alpha",
          voice: null,
          day: input.day,
          link: "https://example.com",
          hashtags: [],
          platforms: ["facebook", "instagram", "tiktok"],
          images: (platform, hook) => [{ url: `https://example.com/card.png?p=${platform}`, alt: hook, width: 1080, height: 1350 }],
        }),
      writer: () => ({ complete: null }),
      platforms: ["facebook", "instagram", "tiktok"],
      today: () => "2026-12-16",
      preferences: { read: ({ userId }) => saved.get(userId) ?? null, write: ({ userId }, chosen) => void saved.set(userId, chosen) },
    });
    const fetcher = ((input: RequestInfo | URL, init?: RequestInit) => handle(new Request(new URL(String(input), "http://localhost"), init))) as typeof fetch;
    const m = await mount(<PostsAdmin baseUrl="/api/admin/posts" canManage fetcher={fetcher} />);
    await settle(() => m.container.querySelectorAll(".social-cal-day").length === 7, "the queue and the week loaded");

    // A post planned for Friday the 18th.
    const form = m.container.querySelector("form.social-compose") as HTMLFormElement;
    setValue(form.querySelector("textarea")!, "Wreath class on Friday, 6 pm.");
    setValue(form.querySelector('input[type="date"]') as HTMLInputElement, "2026-12-18");
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle(() => m.container.querySelector('[aria-labelledby="social-upcoming"]')?.querySelectorAll("article.social-post").length === 1, "the post is under Upcoming");
    expect(m.container.textContent).toContain("Written for Fri Dec 18. The drafts are under Upcoming.");
    await settle(() => m.container.querySelectorAll(".social-cal-day")[5]?.querySelector("button.social-cal-post") !== null, "the post is on Friday");
    // Its Instagram draft is planned in the grid.
    expect(m.container.querySelector(".social-grid")?.textContent).toContain("Planned · Fri Dec 18");

    // Hide TikTok: gone from the card and the calendar, and kept to Rachel's account.
    const tiktok = [...m.container.querySelectorAll<HTMLLabelElement>(".social-filter label")].find((l) => l.textContent?.includes("TikTok"))!;
    await act(async () => tiktok.querySelector("input")!.click());
    await settle(() => saved.get("rachel")?.hidden?.includes("tiktok") === true, "saved to the account");
    const upcoming = m.container.querySelector('[aria-labelledby="social-upcoming"]')!;
    expect([...upcoming.querySelectorAll('[role="tab"]')].map((t) => t.textContent?.replace(/,.*/, ""))).toEqual(["Facebook", "Instagram"]);
    expect(buttonNamed(upcoming, "Mark all ready")?.textContent).toBe("Mark all ready (2)");
    expect(m.container.querySelectorAll(".social-cal-day")[5]!.querySelector(".social-cal-marks")?.textContent).toBe("FbIg");

    // Change day on its card: to Monday the 21st, next week.
    const move = upcoming.querySelector("details.social-move") as HTMLDetailsElement;
    setValue(move.querySelector('input[type="date"]') as HTMLInputElement, "2026-12-21");
    await act(async () => buttonNamed(move, "Move to Mon Dec 21")!.click());
    await settle(() => m.container.querySelector('[aria-labelledby="social-upcoming"]')?.textContent?.includes("Mon Dec 21") ?? false, "moved to the 21st");
    expect(m.container.querySelectorAll(".social-cal-day")[5]!.querySelector("button.social-cal-post")).toBeNull();
    await m.unmount();

    // Opened again (her phone, say): TikTok is still hidden.
    const again = await mount(<PostsAdmin baseUrl="/api/admin/posts" canManage fetcher={fetcher} />);
    await settle(() => again.container.querySelectorAll(".social-filter input").length === 3, "the filter loaded");
    expect([...again.container.querySelectorAll<HTMLInputElement>(".social-filter input")].map((i) => i.checked)).toEqual([true, true, false]);
    await again.unmount();
  });
});

describe("the app's own panel on the posts screen (social 0.10)", () => {
  it("sits between the plan and today's posts, outside the package's styles, and gets the day from Plan a post", async () => {
    const { handle } = createSocialAdminHandlers({
      db: test.db,
      tenantId: "alpha",
      authorize: () => ({ userId: "rachel" }),
      compose: () => {
        throw new Error("never");
      },
      writer: () => ({ complete: null }),
      platforms: ["facebook", "instagram"],
      today: () => "2026-12-16",
    });
    const fetcher = ((input: RequestInfo | URL, init?: RequestInit) => handle(new Request(new URL(String(input), "http://localhost"), init))) as typeof fetch;
    const planned: string[] = [];
    const m = await mount(<PostsAdmin baseUrl="/api/admin/posts" canManage fetcher={fetcher} between={<section id="app-library">The app's library</section>} onPlanDay={(day) => planned.push(day)} />);
    await settle(() => m.container.querySelectorAll(".social-cal-day").length === 7, "the week loaded");

    const library = m.container.querySelector("#app-library")!;
    expect(library.closest(".social")).toBeNull();
    const plan = m.container.querySelector('[aria-labelledby="social-plan"]')!;
    const today = m.container.querySelector('[aria-labelledby="social-today"]')!;
    expect(plan.compareDocumentPosition(library) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(library.compareDocumentPosition(today) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await act(async () => (m.container.querySelectorAll(".social-cal-day")[5]!.querySelector(".social-cal-plan") as HTMLButtonElement).click());
    expect(planned).toEqual(["2026-12-18"]);
    // The write-a-post form's day is set too.
    expect((m.container.querySelector('form.social-compose input[type="date"]') as HTMLInputElement).value).toBe("2026-12-18");
    await m.unmount();
  });
});

describe("how a post did (social 0.11)", () => {
  it("shows the site's numbers on a posted post's card, and none on one still to post", () => {
    const results = { [view().key]: { measures: [{ label: "Visits", value: 12, hint: "Facebook 8 · Instagram 4" }, { label: "Saved a hunt", value: 1 }], note: "Within 30 days of a visitor's first click." } };
    const posted = renderToStaticMarkup(<PostQueue posts={[view({ status: "posted", postedUrl: "https://example.com/p", postedAt: "2026-12-15T12:00:00.000Z" })]} actions={noActions} results={results} />);
    expect(posted).toContain("From this post, on the site");
    expect(posted).toContain("<dt>Visits</dt><dd>12<span class=\"social-note\"> Facebook 8 · Instagram 4</span></dd>");
    expect(posted).toContain("Within 30 days of a visitor&#x27;s first click.");
    expect(renderToStaticMarkup(<PostQueue posts={[view()]} actions={noActions} results={results} />)).not.toContain("From this post, on the site");
  });

  it("opens the number boxes when a reading is due, and saves what's typed for that reading", async () => {
    const saved: unknown[] = [];
    const m = await mount(
      <PostNumbers postId="fb" platformName="Facebook" postedAt="2026-12-15T12:00:00.000Z" metrics={null} now={new Date("2026-12-16T15:00:00Z")} onSave={async (id, at, numbers) => void saved.push({ id, at, numbers })} />,
    );
    const details = m.container.querySelector("details")!;
    expect(details.open).toBe(true);
    expect(m.container.textContent).toContain("It's been a day: add what Facebook shows for it now.");
    expect(m.container.querySelector('button[aria-pressed="true"]')?.textContent).toBe("At 24 hours");
    const inputs = [...m.container.querySelectorAll<HTMLInputElement>("input")];
    setValue(inputs[0]!, "1,240");
    setValue(inputs[1]!, "86");
    await act(async () => {
      m.container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(saved).toEqual([{ id: "fb", at: "24h", numbers: { reach: 1240, likes: 86 } }]);
    expect(m.container.textContent).toContain("Saved: 1,240 reach · 86 likes.");
    await m.unmount();
  });

  it("folds to the last reading when none is due, and says what's wrong with a number", async () => {
    const m = await mount(
      <PostNumbers
        postId="fb"
        platformName="Facebook"
        postedAt="2026-12-15T12:00:00.000Z"
        metrics={{ "24h": { reach: 1240, likes: 86, savedAt: "2026-12-16T15:00:00.000Z" } }}
        now={new Date("2026-12-17T15:00:00Z")}
        onSave={async () => undefined}
      />,
    );
    expect(m.container.querySelector("details")!.open).toBe(false);
    expect(m.container.querySelector("summary")?.textContent).toBe("At 24 hours: 1,240 reach · 86 likes");
    expect(m.container.querySelector('button[aria-pressed="true"]')?.textContent).toBe("At 7 days");
    setValue(m.container.querySelectorAll<HTMLInputElement>("input")[1]!, "lots");
    await act(async () => {
      m.container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(m.container.querySelector('[role="alert"]')?.textContent).toBe("Likes has to be a whole number from 0 up.");
    await m.unmount();
  });

  it("orders what worked by visits, reach or date, and keeps hidden platforms out", () => {
    const row = (key: string, visits: number, reach: number, platform: "facebook" | "tiktok" = "facebook"): ResultRow => ({
      key,
      kind: "launch",
      day: "2026-12-10",
      title: key,
      hook: `Hook ${key}`,
      platforms: [{ id: key, platform, postedUrl: null, postedAt: null, metrics: { "7d": { reach, savedAt: "" } } }],
      results: { measures: [{ label: "Visits", value: visits }] },
    });
    const rows = [row("newest", 1, 50), row("visits", 9, 10), row("reach", 2, 900)];
    expect(orderResults(rows, "site").map((r) => r.key)).toEqual(["visits", "reach", "newest"]);
    expect(orderResults(rows, "reach").map((r) => r.key)).toEqual(["reach", "newest", "visits"]);
    expect(orderResults(rows, "newest").map((r) => r.key)).toEqual(["newest", "visits", "reach"]);
    const html = renderToStaticMarkup(<WhatWorked data={{ days: 90, rows: [...rows, row("tiktok-only", 99, 99, "tiktok")] }} shown={["facebook"]} rules={PLATFORMS} />);
    expect(html).toContain("Hook visits");
    expect(html).not.toContain("Hook tiktok-only");
    expect(html).toContain("Visits: 9");
    expect(renderToStaticMarkup(<WhatWorked data={{ days: 90, rows: [] }} shown={null} rules={PLATFORMS} />)).toContain("Nothing went out in the last 90 days yet.");
  });
});

describe("the reminder email choice (social 0.12)", () => {
  it("offers it where choices are kept to the account, on by the app's default, and saves a change", async () => {
    const saved = new Map<string, SocialPreferences>();
    const { handle } = createSocialAdminHandlers({
      db: test.db,
      tenantId: "alpha",
      authorize: () => ({ userId: "rachel" }),
      compose: () => {
        throw new Error("never");
      },
      writer: () => ({ complete: null }),
      platforms: ["facebook", "instagram"],
      today: () => "2026-12-16",
      preferences: { read: ({ userId }) => saved.get(userId) ?? null, write: ({ userId }, chosen) => void saved.set(userId, chosen) },
    });
    const fetcher = ((input: RequestInfo | URL, init?: RequestInit) => handle(new Request(new URL(String(input), "http://localhost"), init))) as typeof fetch;
    const m = await mount(<PostsAdmin baseUrl="/api/admin/posts" canManage fetcher={fetcher} reminders={{ defaultOn: true, when: "at 8 AM Mountain" }} />);
    await settle(() => m.container.querySelector(".social-check-wide") !== null, "the reminder choice showed");
    const box = m.container.querySelector<HTMLInputElement>(".social-check-wide input")!;
    expect(m.container.querySelector(".social-check-wide")?.textContent).toBe("Email me on days there’s something to post or numbers to add, at 8 AM Mountain");
    expect(box.checked).toBe(true);
    await act(async () => box.click());
    await settle(() => saved.get("rachel")?.reminders === false, "saved off");
    await m.unmount();

    // Without the app sending reminders, or with choices kept only in the browser: no box.
    const none = await mount(<PostsAdmin baseUrl="/api/admin/posts" canManage fetcher={fetcher} />);
    await settle(() => none.container.querySelector(".social-filter") !== null, "the filter showed");
    expect(none.container.querySelector(".social-check-wide")).toBeNull();
    await none.unmount();
  });
});

