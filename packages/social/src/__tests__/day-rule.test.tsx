// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cardImage } from "../cards/images.js";
import { quoteCard } from "../cards/carousels.js";
import { dayRefusal, PLAN_AHEAD_WORDS, type DayRule } from "../days.js";
import { createSocialAdminHandlers } from "../handlers.js";
import { absoluteImageUrl } from "../media.js";
import { PLATFORMS } from "../platforms.js";
import { launchSource } from "../sources.js";
import { postStore } from "../store.js";
import { PostCalendar } from "../ui/PostCalendar.js";
import { PostQueue } from "../ui/PostQueue.js";
import { PostsAdmin } from "../ui/PostsAdmin.js";
import { socialCss } from "../ui/styles.js";
import type { QueuePostView } from "../view.js";
import type { CalendarEntry, CalendarWire, ComposeWire, PostingSessionWire } from "../wire.js";
import { createTestDb, type TestDb } from "./pglite.js";

/**
 * SOCIAL 0.13: the app's own rule for a post's day (a seasonal post kept to
 * its season), asked the same way by the move route, Change day and a drop on
 * the calendar; card addresses kept as paths, handed out absolute; and a
 * month's dates wide enough to tap on a 390 px phone.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CHRISTMAS = "Wreath class is for Christmas, which ends Fri Dec 25. Pick a day by then.";
/** The app's rule, as an app writes it: a post about Christmas stays on or before the 25th. */
const seasonRule: DayRule = (post, day) => (post.key.startsWith("xmas:") && day > "2026-12-25" ? CHRISTMAS : null);

let test: TestDb;
beforeEach(async () => {
  test = await createTestDb();
});
afterEach(async () => {
  document.body.innerHTML = "";
  await test.close();
});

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

function setValue(element: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!;
  setter.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

/** A drag event as a browser fires one, carrying the dragged post's key. */
function drag(target: Element, type: "dragstart" | "dragover" | "drop" | "dragend", key: string) {
  const store = new Map<string, string>([["text/plain", key]]);
  const dataTransfer = {
    types: ["text/plain"],
    dropEffect: "none",
    effectAllowed: "all",
    getData: (format: string) => store.get(format) ?? "",
    setData: (format: string, value: string) => void store.set(format, value),
  };
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  target.dispatchEvent(event);
}

const buttonNamed = (container: ParentNode, name: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(name)) as HTMLButtonElement | undefined;

describe("the app's day rule, by itself", () => {
  const post = { key: "xmas:wreaths", kind: "launch", day: "2026-12-18" };

  it("says the year-ahead words for a day out of range, the rule's own sentence for a day it refuses, and nothing otherwise", () => {
    expect(dayRefusal(post, "2026-12-15", "2026-12-16", seasonRule)).toBe(PLAN_AHEAD_WORDS);
    expect(dayRefusal(post, "2028-01-01", "2026-12-16", seasonRule)).toBe(PLAN_AHEAD_WORDS);
    expect(dayRefusal(post, "2026-12-28", "2026-12-16", seasonRule)).toBe(CHRISTMAS);
    expect(dayRefusal(post, "2026-12-24", "2026-12-16", seasonRule)).toBeNull();
    expect(dayRefusal({ ...post, key: "launch:1" }, "2026-12-28", "2026-12-16", seasonRule)).toBeNull();
    expect(dayRefusal(post, "2026-12-28", "2026-12-16")).toBeNull();
  });

  it("reads past a rule that throws or says nothing, on a screen (the server asks it again)", () => {
    expect(dayRefusal(post, "2026-12-28", "2026-12-16", () => { throw new Error("broken"); })).toBeNull();
    expect(dayRefusal(post, "2026-12-28", "2026-12-16", () => "   ")).toBeNull();
    expect(dayRefusal(post, "2026-12-28", "2026-12-16", () => "  Not then.  ")).toBe("Not then.");
  });
});

describe("the move route with the app's day rule", () => {
  const handlerFor = (dayRule?: DayRule) =>
    createSocialAdminHandlers({
      db: test.db,
      tenantId: "alpha",
      authorize: () => ({ userId: "rachel" }),
      compose: (input) =>
        launchSource({
          key: input.facts.startsWith("Wreath") ? `xmas:${input.key}` : input.key,
          facts: input.facts,
          author: "Alpha",
          voice: null,
          day: input.day,
          link: "https://example.com",
          hashtags: [],
          platforms: ["facebook", "instagram"],
          images: (platform, hook) => [{ url: `/api/social/card?p=${platform}&sig=x`, alt: hook, width: 1080, height: 1350 }],
        }),
      writer: () => ({ complete: null }),
      platforms: ["facebook", "instagram"],
      today: () => "2026-12-16",
      now: () => new Date("2026-12-16T15:00:00Z"),
      ...(dayRule ? { dayRule } : {}),
    });
  const post = (path: string, body: unknown) =>
    new Request(`https://example.com/api/admin/posts/${path}`, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) });

  it("refuses a day the rule refuses with its sentence, moving nothing, and moves on a day it allows", async () => {
    const asked: unknown[] = [];
    const { handle } = handlerFor((p, day) => {
      asked.push([p.key.replace(/:launch:.*/, ""), p.kind, p.day, day]);
      return seasonRule(p, day);
    });
    const key = ((await (await handle(post("v1/admin/compose", { facts: "Wreath class on Friday, 6 pm.", day: "2026-12-18" }))).json()) as ComposeWire).key;
    const store = postStore(test.db, { tenantId: "alpha" });
    const [facebook] = await store.list({ keys: [key] });

    const refused = await handle(post(`v1/admin/posts/${facebook!.id}/day`, { day: "2026-12-28" }));
    expect([refused.status, ((await refused.json()) as { error: { message: string } }).error.message]).toEqual([400, CHRISTMAS]);
    expect((await store.list({ keys: [key] })).map((r) => r.day)).toEqual(["2026-12-18", "2026-12-18"]);
    expect(asked).toEqual([["xmas", "launch", "2026-12-18", "2026-12-28"]]);

    expect((await handle(post(`v1/admin/posts/${facebook!.id}/day`, { day: "2026-12-23" }))).status).toBe(200);
    expect((await store.list({ keys: [key] })).map((r) => r.day)).toEqual(["2026-12-23", "2026-12-23"]);
    // A day out of range is the year-ahead rule's to refuse: the app's isn't asked.
    expect((await handle(post(`v1/admin/posts/${facebook!.id}/day`, { day: "2026-12-10" }))).status).toBe(400);
    expect(asked).toHaveLength(2);
  });

  it("moves to any day from today to a year ahead without a rule, as before", async () => {
    const { handle } = handlerFor();
    const key = ((await (await handle(post("v1/admin/compose", { facts: "Wreath class on Friday, 6 pm.", day: "2026-12-18" }))).json()) as ComposeWire).key;
    const [facebook] = await postStore(test.db, { tenantId: "alpha" }).list({ keys: [key] });
    expect((await handle(post(`v1/admin/posts/${facebook!.id}/day`, { day: "2026-12-28" }))).status).toBe(200);
  });

  it("hands the posting session a card kept as a path with this site's address in front", async () => {
    const { handle } = handlerFor();
    const key = ((await (await handle(post("v1/admin/compose", { facts: "Gift cards are in." }))).json()) as ComposeWire).key;
    const store = postStore(test.db, { tenantId: "alpha" });
    const rows = await store.list({ keys: [key] });
    // Stored as the path it was drawn with: no server in it.
    expect(rows[0]!.images[0]!.url).toBe("/api/social/card?p=facebook&sig=x");
    await store.approve(rows.map((r) => r.id), "rachel");
    const session = (await (await handle(new Request("https://staging.example.com/api/admin/posts/v1/admin/approved"))).json()) as PostingSessionWire;
    expect(session.posts.map((p) => p.images[0]!.url).sort()).toEqual(["https://staging.example.com/api/social/card?p=facebook&sig=x", "https://staging.example.com/api/social/card?p=instagram&sig=x"]);
  });
});

describe("a card's address kept as a path (social 0.13)", () => {
  it("is signed as a path when the base is one, and an absolute base still gives an absolute address", () => {
    const byline = { name: "Alpha", handle: "Alpha", site: "example.com" };
    const spec = quoteCard("Open on Saturdays.", "square");
    expect(cardImage(spec, { base: "/api/social/card", secret: "s".repeat(32), byline }).url).toMatch(/^\/api\/social\/card\?kind=quote&.*sig=/);
    expect(cardImage(spec, { base: "https://example.com/api/social/card", secret: "s".repeat(32), byline }).url).toMatch(/^https:\/\/example\.com\/api\/social\/card\?/);
  });

  it("gets the serving site's address in front, and an absolute address (a draft from before, an upload) is kept as it is", () => {
    expect(absoluteImageUrl("/api/social/card?kind=quote&sig=x", "https://riddlergo.com")).toBe("https://riddlergo.com/api/social/card?kind=quote&sig=x");
    expect(absoluteImageUrl("/api/social/card?sig=x", "https://staging.example.com/api/admin/posts/v1/admin/approved")).toBe("https://staging.example.com/api/social/card?sig=x");
    expect(absoluteImageUrl("https://localhost:3100/api/social/card?sig=x", "https://staging.example.com")).toBe("https://localhost:3100/api/social/card?sig=x");
    expect(absoluteImageUrl("//cdn.example.com/a.png", "https://example.com")).toBe("//cdn.example.com/a.png");
    expect(absoluteImageUrl("/a.png", "not an address")).toBe("/a.png");
  });
});

const view = (over: Partial<QueuePostView> = {}): QueuePostView => ({
  id: "p1",
  key: "xmas:wreaths",
  kind: "launch",
  platform: "facebook",
  author: "Maple & Rye",
  day: "2026-12-18",
  title: "Wreath class",
  text: "Wreath class on Friday, 6 pm.",
  hook: "Wreath class on the 18th",
  images: [{ url: "/api/social/card?sig=x", alt: "The card", width: 1080, height: 1350 }],
  firstComment: null,
  templateText: "Wreath class on Friday, 6 pm.",
  writtenBy: "template",
  note: null,
  linkUrl: "https://example.com/wreaths",
  status: "draft",
  postedUrl: null,
  postedAt: null,
  expiresAt: null,
  expiresLabel: null,
  updatedAt: "2026-12-16T15:00:00.000Z",
  ...over,
});
const ok = async () => undefined;

describe("Change day with the app's day rule", () => {
  it("leaves a refused day's button off with the rule's sentence under it, and moves on a day it allows", async () => {
    const moved: string[] = [];
    const actions = { save: ok, approve: ok, markPosted: ok, skip: ok, reschedule: async (_id: string, day: string) => void moved.push(day) };
    const m = await mount(<PostQueue posts={[view()]} actions={actions} today="2026-12-16" dayRule={seasonRule} />);
    const move = m.container.querySelector("details.social-move") as HTMLDetailsElement;
    const input = move.querySelector('input[type="date"]') as HTMLInputElement;

    await act(async () => setValue(input, "2026-12-28"));
    expect(buttonNamed(move, "Move")!.disabled).toBe(true);
    expect(buttonNamed(move, "Move")!.textContent).toBe("Move");
    expect(move.querySelector(".social-note")?.textContent).toBe(CHRISTMAS);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(input.getAttribute("aria-describedby")!)?.textContent).toBe(CHRISTMAS);

    await act(async () => setValue(input, "2026-12-22"));
    expect(move.querySelector(".social-note")).toBeNull();
    await act(async () => buttonNamed(move, "Move to Tue Dec 22")!.click());
    expect(moved).toEqual(["2026-12-22"]);
    await m.unmount();
  });

  it("offers every day from today to a year ahead without a rule, as before", async () => {
    const m = await mount(<PostQueue posts={[view()]} actions={{ save: ok, approve: ok, markPosted: ok, skip: ok, reschedule: ok }} today="2026-12-16" />);
    const move = m.container.querySelector("details.social-move") as HTMLDetailsElement;
    await act(async () => setValue(move.querySelector('input[type="date"]') as HTMLInputElement, "2026-12-28"));
    expect(buttonNamed(move, "Move to Mon Dec 28")!.disabled).toBe(false);
    await m.unmount();
  });
});

describe("a drop on the calendar with the app's day rule", () => {
  const entry = (over: Partial<CalendarEntry>): CalendarEntry => ({
    id: "e1",
    key: "xmas:wreaths",
    kind: "launch",
    day: "2026-12-18",
    title: "Wreath class",
    hook: "Wreath class on the 18th",
    platform: "facebook",
    status: "draft",
    thumb: null,
    postedUrl: null,
    ...over,
  });
  const data: CalendarWire = { from: "2026-11-29", to: "2027-01-02", today: "2026-12-16", entries: [entry({})] };
  const common = { today: "2026-12-16", view: "month" as const, anchor: "2026-12-16", onView: () => undefined, onAnchor: () => undefined, data, rules: PLATFORMS, shown: null, canOpen: () => true, onOpen: () => undefined };
  const cellOn = (container: ParentNode, label: string) => [...container.querySelectorAll("td.social-cal-cell")].find((td) => td.querySelector("button.social-cal-date")?.getAttribute("aria-label")?.startsWith(label))!;

  it("marks a refused day while the post is over it, moves nothing there and says why, and moves on a day it allows", async () => {
    const moves: (readonly [string, string])[] = [];
    const m = await mount(<PostCalendar {...common} dayRule={seasonRule} onMove={(key, day) => moves.push([key, day])} />);
    const chip = cellOn(m.container, "Fri Dec 18").querySelector("button.social-cal-post")!;
    const late = cellOn(m.container, "Mon Dec 28");
    const fine = cellOn(m.container, "Tue Dec 22");

    await act(async () => drag(chip, "dragstart", "xmas:wreaths"));
    await act(async () => drag(late, "dragover", "xmas:wreaths"));
    expect(late.getAttribute("data-over")).toBe("true");
    expect(late.getAttribute("data-refused")).toBe("true");
    await act(async () => drag(late, "drop", "xmas:wreaths"));
    expect(moves).toEqual([]);
    expect(m.container.querySelector('.social-cal-notice[role="alert"]')?.textContent).toBe(`Not moved: ${CHRISTMAS}`);

    await act(async () => drag(chip, "dragstart", "xmas:wreaths"));
    expect(m.container.querySelector(".social-cal-notice")).toBeNull();
    await act(async () => drag(fine, "dragover", "xmas:wreaths"));
    expect(fine.getAttribute("data-refused")).toBeNull();
    await act(async () => drag(fine, "drop", "xmas:wreaths"));
    expect(moves).toEqual([["xmas:wreaths", "2026-12-22"]]);
    await m.unmount();
  });

  it("moves to any day ahead without a rule, as before", async () => {
    const moves: (readonly [string, string])[] = [];
    const m = await mount(<PostCalendar {...common} onMove={(key, day) => moves.push([key, day])} />);
    const late = cellOn(m.container, "Mon Dec 28");
    await act(async () => drag(cellOn(m.container, "Fri Dec 18").querySelector("button.social-cal-post")!, "dragstart", "xmas:wreaths"));
    await act(async () => drag(late, "drop", "xmas:wreaths"));
    expect(moves).toEqual([["xmas:wreaths", "2026-12-28"]]);
    await m.unmount();
  });
});

describe("the posts screen with the app's day rule, over the real handler", () => {
  it("says the rule's sentence on Change day and on a calendar drop, sends nothing it refuses, and the server refuses the same day", async () => {
    // A rule a visible week can show: nothing goes out on Saturday the 19th.
    const noSaturday: DayRule = (_post, day) => (day === "2026-12-19" ? "Not on the 19th: the shop is closed." : null);
    const sent: string[] = [];
    const { handle } = createSocialAdminHandlers({
      db: test.db,
      tenantId: "alpha",
      authorize: () => ({ userId: "rachel" }),
      compose: (input) => launchSource({ key: input.key, facts: input.facts, author: "Alpha", voice: null, day: input.day, link: "https://example.com", hashtags: [], platforms: ["facebook"], images: () => [] }),
      writer: () => ({ complete: null }),
      platforms: ["facebook"],
      today: () => "2026-12-16",
      dayRule: noSaturday,
    });
    const fetcher = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/day")) sent.push(String(init?.body ?? ""));
      return handle(new Request(new URL(url, "http://localhost"), init));
    }) as typeof fetch;
    const composed = await handle(new Request("http://localhost/api/admin/posts/v1/admin/compose", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ facts: "Wreath class on Friday, 6 pm.", day: "2026-12-18" }) }));
    const key = ((await composed.json()) as ComposeWire).key;
    const [row] = await postStore(test.db, { tenantId: "alpha" }).list({ keys: [key] });

    const m = await mount(<PostsAdmin baseUrl="/api/admin/posts" canManage fetcher={fetcher} dayRule={noSaturday} />);
    await settle(() => m.container.querySelector('[aria-labelledby="social-upcoming"] details.social-move') !== null, "the post is under Upcoming");
    const move = m.container.querySelector('[aria-labelledby="social-upcoming"] details.social-move') as HTMLDetailsElement;
    await act(async () => setValue(move.querySelector('input[type="date"]') as HTMLInputElement, "2026-12-19"));
    expect(move.querySelector(".social-note")?.textContent).toBe("Not on the 19th: the shop is closed.");
    expect(buttonNamed(move, "Move")!.disabled).toBe(true);

    // On the calendar: a drop on Saturday moves nothing, says why, and sends nothing.
    await settle(() => m.container.querySelectorAll(".social-cal-day")[5]?.querySelector("button.social-cal-post") !== null, "the post is on Friday");
    const days = () => m.container.querySelectorAll(".social-cal-day");
    await act(async () => drag(days()[5]!.querySelector("button.social-cal-post")!, "dragstart", key));
    await act(async () => drag(days()[6]!, "drop", key));
    expect(m.container.querySelector('.social-cal-notice[role="alert"]')?.textContent).toBe("Not moved: Not on the 19th: the shop is closed.");
    expect(sent).toEqual([]);

    // The server says the same to anything that asks it anyway.
    const refused = await handle(new Request(`http://localhost/api/admin/posts/v1/admin/posts/${row!.id}/day`, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ day: "2026-12-19" }) }));
    expect([refused.status, ((await refused.json()) as { error: { message: string } }).error.message]).toEqual([400, "Not on the 19th: the shop is closed."]);

    // A day it allows: Thursday the 17th.
    await act(async () => drag(days()[5]!.querySelector("button.social-cal-post")!, "dragstart", key));
    await act(async () => drag(days()[4]!, "drop", key));
    await settle(() => days()[4]?.querySelector("button.social-cal-post") !== null, "moved to Thursday the 17th");
    expect(sent).toEqual([JSON.stringify({ day: "2026-12-17" })]);
    expect(m.container.querySelector(".social-cal-notice")).toBeNull();
    await m.unmount();
  });
});

describe("a month on a phone (social 0.13)", () => {
  it("gives each date 40 px or more below 480 px: the cells drop their border and padding and sit 2 px apart", () => {
    const narrow = /@container \(max-width: 479px\) \{([^}]*\}[^}]*\}[^}]*\})\s*\}/.exec(socialCss)?.[1] ?? "";
    expect(narrow).toContain(".social-cal-month { border-spacing: 2px; }");
    expect(narrow).toContain(".social-cal-cell { padding: 0; border: 0; box-shadow: inset 0 0 0 1px var(--_line); }");
    expect(narrow).toContain(".social-cal-cell[data-today] { box-shadow: inset 0 0 0 1px var(--_accent); }");
    // The sum the rule is for: seven dates and eight 2 px gaps in the calendar's width.
    const dateWidth = (calendar: number) => (calendar - 8 * 2) / 7;
    expect(dateWidth(326)).toBeGreaterThanOrEqual(44); // iPhone 14 (390 px)
    expect(dateWidth(296)).toBeGreaterThanOrEqual(40); // a 360 px phone
  });
});
