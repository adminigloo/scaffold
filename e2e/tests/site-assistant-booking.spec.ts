import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type BrowserContext, type Page, type Request, type Route } from "@playwright/test";
import { TYPE_KEY, startSiteAssistantBooking, type SiteAssistantBookingScenario } from "../fixtures/site-assistant-booking-server.js";

/**
 * IN-CHAT BOOKING, IN A BROWSER (create-app 0.51): the launcher a
 * `--site-assistant --booking` project generates, its chat on the real
 * site-assistant route with a fake model (never a real call), and its card's
 * <QuickBook> against a fake booking API answered here with page.route
 * (fixtures/site-assistant-booking-server.ts). Driven like a visitor, on a
 * phone (390) and a desktop (1280):
 *
 *   - ask for a call, get the card with three times, pick one (held, with the
 *     form), give a name and email, confirm, and see the booking page's own
 *     confirmation; ask again and the next card shows the booking instead of
 *     new times;
 *   - the same with the keyboard alone, focus going where the work is;
 *   - axe (WCAG 2.x AA) finds nothing in the chat at the card, the form and
 *     the confirmation;
 *   - with prefers-reduced-motion, nothing in the chat or the card moves;
 *   - the card looks the same whichever stylesheet (the panel's or the
 *     booking widget's) the page loaded first: 16px fields, a bold Confirm;
 *   - NO CHAT REQUEST CARRIES THE NAME OR EMAIL, and the only API calls the
 *     page makes are the chat route and the booking API.
 *
 * Run it: cd e2e && pnpm install && pnpm browsers && pnpm exec playwright test site-assistant-booking
 */

let scenario: SiteAssistantBookingScenario;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  scenario = await startSiteAssistantBooking();
});
test.afterAll(async () => {
  await scenario?.close();
});
test.beforeEach(() => {
  scenario.reset();
});

const DESK = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const NAME = "Avery Example";
const EMAIL = "avery@example.com";
const QUESTION = "Can we set up a call?";

interface BookingCall {
  readonly method: string;
  readonly path: string;
  readonly body: Record<string, unknown> | null;
}

/** The booking API, faked: config, a hold, a booking, a release, a slots read. Every call recorded. */
async function fakeBooking(page: Page, origin: string): Promise<BookingCall[]> {
  const calls: BookingCall[] = [];
  const json = (route: Route, status: number, body: unknown) =>
    route.fulfill({ status, contentType: "application/json", headers: { "cache-control": "no-store" }, body: JSON.stringify(body) });
  await page.route(`${origin}/api/calls/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const raw = request.postData();
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    const path = url.pathname.replace(/^\/api\/calls/, "");
    calls.push({ method: request.method(), path, body });
    if (path === "/v1/config") {
      return json(route, 200, {
        sandbox: false,
        hostDisplayName: "Robin",
        hostTimezone: "America/Denver",
        types: [{ key: TYPE_KEY, name: "First call", description: "", durationMinutes: 30, media: ["video", "phone"], minNoticeMinutes: 120, horizonDays: 21 }],
        emailsEnabled: true,
        contactEmail: null,
      });
    }
    if (path === "/v1/slots") return json(route, 200, { slots: scenario.times, busySync: "ok" });
    if (path === "/v1/hold") {
      const start = String(body?.start ?? "");
      const slot = scenario.times.find((time) => time.start === start);
      return json(route, 200, { holdToken: "hold_e2e_1", expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(), start, end: slot?.end ?? start });
    }
    if (path === "/v1/hold/release") return json(route, 200, { ok: true });
    if (path === "/v1/book") {
      const start = String(body?.start ?? "");
      const slot = scenario.times.find((time) => time.start === start)!;
      return json(route, 200, {
        booking: {
          status: "confirmed",
          start,
          end: slot.end,
          typeName: "First call",
          typeKey: TYPE_KEY,
          durationMinutes: 30,
          hostDisplayName: "Robin",
          hostTimezone: "America/Denver",
          inviteeName: String(body?.name ?? ""),
          inviteeTimezone: String(body?.timezone ?? "UTC"),
          medium: "video",
          meetingLink: "https://meet.example.com/abc-defg-hij",
          hostPhone: null,
          inviteMailbox: null,
          googleCalendarUrl: "",
          canCancel: true,
          canReschedule: true,
        },
        manageToken: "mt_e2e_secret",
        manageUrl: `${origin}/book/manage/mt_e2e_secret`,
      });
    }
    return json(route, 404, { error: { code: "not_found", message: "Not found." } });
  });
  return calls;
}

interface Visitor {
  readonly context: BrowserContext;
  readonly page: Page;
  readonly booking: BookingCall[];
  /** Every request the page made, by method and URL. */
  readonly requests: Request[];
}

async function visitor(browser: Browser, viewport: { width: number; height: number }, options: { reducedMotion?: "reduce" | "no-preference" } = {}): Promise<Visitor> {
  const context = await browser.newContext({
    viewport,
    timezoneId: "America/New_York",
    locale: "en-US",
    reducedMotion: options.reducedMotion ?? "no-preference",
    ...(viewport.width < 640 ? { isMobile: true, hasTouch: true } : {}),
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => {
    throw error;
  });
  const requests: Request[] = [];
  page.on("request", (request) => requests.push(request));
  const booking = await fakeBooking(page, scenario.origin);
  await page.goto(`${scenario.origin}/`);
  return { context, page, booking, requests };
}

/** The chat open and the question sent; resolves when the card's times are on screen. */
async function askForCall(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Ask a question" }).click();
  const box = page.getByRole("dialog").getByRole("textbox");
  await box.fill(QUESTION);
  await box.press("Enter");
  await expect(page.locator("[data-aia-booking] button.aibk-time")).toHaveCount(3);
}

async function axeViolations(page: Page, include: string) {
  // After every fade-in has finished: mid-fade, text is lighter than it will
  // be, and axe would measure a contrast nobody reads.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).include(include).analyze();
  return results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.slice(0, 6).map((n) => `${n.target.join(" ")} :: ${n.failureSummary?.replace(/\s+/g, " ")}`),
  }));
}

/** What every test ends on: no chat request carries what was typed into the card; the page called the chat route and the booking API, and nothing else. */
function expectNothingPersonalInTheChat(v: Visitor): void {
  expect(scenario.chats.length, "the chat was asked").toBeGreaterThan(0);
  for (const chat of scenario.chats) {
    expect(chat.body, "a chat request").not.toContain(NAME);
    expect(chat.body, "a chat request").not.toContain(EMAIL);
    expect(chat.body.toLowerCase(), "a chat request").not.toMatch(/hold_e2e|mt_e2e|avery/);
    // Only the chat wire: a chat id and the messages (text, and the answers' signatures).
    const parsed = JSON.parse(chat.body) as { messages: Array<Record<string, unknown>> } & Record<string, unknown>;
    expect(Object.keys(parsed).sort().filter((key) => key !== "chatId")).toEqual(["messages"]);
    for (const message of parsed.messages) for (const key of Object.keys(message)) expect(["role", "content", "sig"]).toContain(key);
  }
  const api = v.requests.filter((request) => ["fetch", "xhr", "eventsource", "websocket", "beacon", "ping", "other"].includes(request.resourceType()));
  for (const request of api) {
    const url = new URL(request.url());
    expect(url.origin, request.url()).toBe(scenario.origin);
    expect(url.pathname === "/api/assistant" || url.pathname.startsWith("/api/calls/v1/"), request.url()).toBe(true);
  }
  // The documents and the script are the page's own, and nothing else was fetched from anywhere.
  for (const request of v.requests) expect(new URL(request.url()).origin, request.url()).toBe(scenario.origin);
  // The visitor's details went to the booking API, once, attributed to the assistant.
  const books = v.booking.filter((call) => call.path === "/v1/book");
  expect(books).toHaveLength(1);
  expect(books[0]!.body).toMatchObject({ type: TYPE_KEY, name: NAME, email: EMAIL, source: "assistant", holdToken: "hold_e2e_1", timezone: "America/New_York" });
  expect(books[0]!.body).not.toHaveProperty("website");
}

for (const [label, viewport] of [
  ["phone 390", PHONE],
  ["desktop 1280", DESK],
] as const) {
  test.describe(`in-chat booking on a ${label}`, () => {
    test("chat, card, held, booked; the next card shows the booking; axe finds nothing", async ({ browser }) => {
      const v = await visitor(browser, viewport);
      const { page } = v;
      await askForCall(page);
      const card = page.locator("[data-aia-booking]");
      // The card names the type, says what a pick does, and shows the visitor's own zone.
      await expect(card.locator(".aia-card-type")).toHaveText("First call, 30 minutes");
      await expect(card.locator(".aia-card-note")).toContainText("held for 10 minutes");
      await expect(card.locator(".aibk-quick-zone").first()).toContainText("Times in");
      await expect(card.locator(".aibk-quick")).toHaveAttribute("data-theme", "light");
      // The chat column is narrow at either width: the times stack in one column (container queries, not the window's width).
      const xs = await card.locator("button.aibk-time").evaluateAll((buttons) => buttons.map((b) => Math.round(b.getBoundingClientRect().left)));
      expect(new Set(xs).size, "one column of times").toBe(1);
      expect(await axeViolations(page, "[data-aia-site-launcher]"), "the card with its times").toEqual([]);

      await card.locator(`button[data-start="${scenario.times[0]!.start}"]`).click();
      await expect(card.locator(".aibk-quick-form")).toBeVisible();
      await expect(page.locator("[data-aia-live]")).toContainText("is held for you for 10 minutes");
      // Inputs at 16px or more, so a phone never zooms into the field.
      for (const size of await card.locator("input:not([type=radio]):not([tabindex='-1']), textarea").evaluateAll((els) => els.map((el) => parseFloat(getComputedStyle(el).fontSize)))) {
        expect(size).toBeGreaterThanOrEqual(16);
      }
      expect(await axeViolations(page, "[data-aia-site-launcher]"), "the form, with the time held").toEqual([]);

      await card.getByLabel("Name").fill(NAME);
      await card.getByLabel("Email").fill(EMAIL);
      await card.getByRole("radio", { name: /video/i }).check();
      await card.getByRole("button", { name: "Confirm call" }).click();
      await expect(card.locator("[data-aibk-confirmation]")).toBeVisible();
      await expect(card.getByRole("heading", { name: "You're booked" })).toBeVisible();
      expect(await axeViolations(page, "[data-aia-site-launcher]"), "the confirmation").toEqual([]);

      // No sideways scrolling on the page at any point.
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

      // Asked again: the new card shows the call booked, with its manage link, not new times.
      const box = page.getByRole("dialog").getByRole("textbox");
      await box.fill("Show me more times");
      await box.press("Enter");
      const booked = page.locator("[data-aibk-booked]");
      await expect(booked).toHaveCount(1);
      await expect(booked).toContainText("You're booked for");
      await expect(booked.getByRole("link", { name: "manage or move it" })).toHaveAttribute("href", `${scenario.origin}/book/manage/mt_e2e_secret`);
      await expect(page.locator("[data-aia-booking]").last().locator("button.aibk-time")).toHaveCount(0);

      expect(scenario.modelCalls()).toBe(2);
      expectNothingPersonalInTheChat(v);
      // One hold, never released by a later card: the time was booked on it.
      expect(v.booking.filter((call) => call.path === "/v1/hold")).toHaveLength(1);
      await v.context.close();
    });
  });
}

test("the card looks the same whichever stylesheet loads first: fields at 16px, Confirm bold, the times in their own style", async ({ browser }) => {
  // The launcher injects the panel's sheet when it mounts and <QuickBook> its own when the card does, so the
  // booking sheet comes second here. A page that drew <BookingWidget> first (or rendered bookingWidgetCss()
  // itself) has it the other way round. The panel's resets (`font: inherit` on its form controls, margins and
  // padding off its lists and paragraphs) were as specific as the card's own rules, so whichever sheet came
  // last decided how the card looked: with the booking sheet first, its fields were 15px (a phone zooms in on
  // focus) and Confirm wasn't bold.
  const v = await visitor(browser, PHONE);
  const { page } = v;
  await askForCall(page);

  /** The order of the two sheets in <head>, by id. */
  const order = () =>
    page.evaluate(() => [...document.head.querySelectorAll("style[id]")].map((style) => style.id).filter((id) => id === "aia-styles" || id === "aibk-styles"));
  /** The booking sheet moved to before the panel's: as if the page had it first. */
  const bookingSheetFirst = () =>
    page.evaluate(() => {
      const booking = document.getElementById("aibk-styles")!;
      document.head.insertBefore(booking, document.getElementById("aia-styles")!);
    });
  /** What a visitor sees of the card in the times step, computed. */
  const timesLook = () =>
    page.evaluate(() => {
      const card = document.querySelector("[data-aia-booking] .aibk-quick")!;
      const list = getComputedStyle(card.querySelector("ul.aibk-quick-times")!);
      // One not held: after "Pick another time" the held one is drawn pressed.
      const time = getComputedStyle(card.querySelector("button.aibk-time:not([aria-pressed=true])")!);
      const zone = getComputedStyle(card.querySelector(".aibk-quick-zone")!);
      return {
        list: { gap: list.rowGap, padding: list.paddingLeft, margin: list.marginTop },
        time: { size: time.fontSize, weight: time.fontWeight, color: time.color, letterSpacing: time.letterSpacing },
        zone: { whiteSpace: zone.whiteSpace, margin: zone.marginTop },
      };
    });
  /** ...and in the form step. */
  const formLook = () =>
    page.evaluate(() => {
      const card = document.querySelector("[data-aia-booking] .aibk-quick")!;
      const field = (selector: string) => {
        const style = getComputedStyle(card.querySelector(selector)!);
        return { size: style.fontSize, color: style.color };
      };
      const button = (selector: string) => {
        const style = getComputedStyle(card.querySelector(selector)!);
        return { size: style.fontSize, weight: style.fontWeight, color: style.color, background: style.backgroundColor, lineHeight: style.lineHeight };
      };
      const privacy = getComputedStyle(card.querySelector(".aibk-quick-privacy")!);
      return {
        name: field("input[autocomplete=name]"),
        email: field("input[autocomplete=email]"),
        notes: field("textarea"),
        confirm: button("button[type=submit]"),
        changeTime: button(".aibk-picked .aibk-btn-secondary"),
        privacy: { whiteSpace: privacy.whiteSpace, margin: privacy.marginTop },
      };
    });

  expect(await order(), "the panel's sheet, then the card's").toEqual(["aia-styles", "aibk-styles"]);
  const timesAfter = await timesLook();
  await page.locator(`[data-aia-booking] button[data-start="${scenario.times[0]!.start}"]`).click();
  await expect(page.locator(".aibk-quick-form")).toBeVisible();
  const formAfter = await formLook();

  await bookingSheetFirst();
  expect(await order(), "the card's sheet, then the panel's").toEqual(["aibk-styles", "aia-styles"]);
  const formFirst = await formLook();
  await page.getByRole("button", { name: "Pick another time" }).click();
  await expect(page.locator("[data-aia-booking] button.aibk-time")).toHaveCount(3);
  const timesFirst = await timesLook();

  // The order changes nothing...
  expect(formFirst, "the form, the booking sheet first").toEqual(formAfter);
  expect(timesFirst, "the times, the booking sheet first").toEqual(timesAfter);
  // ...and it is the card's own look: 16px fields (no zoom on focus on a phone), a bold Confirm in the
  // accent's text color, accent-colored times in a list with its own spacing.
  for (const key of ["name", "email", "notes"] as const) expect(formAfter[key].size, key).toBe("16px");
  expect(Number(formAfter.confirm.weight), "Confirm is bold").toBeGreaterThanOrEqual(600);
  expect(formAfter.confirm.size).toBe("15px");
  expect(formAfter.confirm.color, "Confirm's text, on the accent").toBe("rgb(255, 255, 255)");
  expect(formAfter.confirm.background, "Confirm, the accent").toBe("rgb(13, 107, 100)");
  expect(Number(formAfter.changeTime.weight)).toBeGreaterThanOrEqual(600);
  expect(Number(timesAfter.time.weight)).toBeGreaterThanOrEqual(600);
  expect(timesAfter.time.color, "a time, in the accent").toBe("rgb(13, 107, 100)");
  expect(timesAfter.list.gap).toBe("8px");
  // The panel's rules for its own answer's paragraphs and its own list of times stop at the card's booking slot.
  expect(timesAfter.zone.whiteSpace).toBe("normal");
  expect(formAfter.privacy.whiteSpace).toBe("normal");
  await v.context.close();
});

test("a time the card can't hold: no form, and the booking page's link carries the time and its type, nothing else", async ({ browser }) => {
  const v = await visitor(browser, PHONE);
  const { page } = v;
  // Too many tries: the booking API refuses the hold.
  await page.route(`${scenario.origin}/api/calls/v1/hold`, (route) =>
    route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ error: { code: "rate_limited", message: "Too many tries." } }) }),
  );
  await askForCall(page);
  const start = scenario.times[1]!.start;
  await page.locator(`[data-aia-booking] button[data-start="${start}"]`).click();
  const finish = page.locator("[data-aia-booking] a[data-aibk-finish]");
  await expect(finish).toBeVisible();
  await expect(page.locator(".aibk-quick-form")).toHaveCount(0);
  expect(await finish.getAttribute("href")).toBe(`/book?start=${encodeURIComponent(start)}&type=${TYPE_KEY}`);
  await v.context.close();
});

/** Tab until the element `selector` names has focus, at most `max` presses; fails naming where focus stopped. */
async function tabTo(page: Page, what: string, selector: string, max = 40): Promise<void> {
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press("Tab");
    if (await page.evaluate((css) => document.activeElement?.matches(css) ?? false, selector)) return;
  }
  const at = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 160) ?? "nothing");
  throw new Error(`Tab never reached ${what}; focus is on ${at}`);
}

test("keyboard only, at 1280: the launcher, the question, a time, the form, Confirm", async ({ browser }) => {
  const v = await visitor(browser, DESK);
  const { page } = v;
  const start = scenario.times[1]!.start;
  await tabTo(page, "the launcher", "button.aia-launcher");
  await page.keyboard.press("Enter");
  // The dialog takes focus into its question box.
  await expect(page.getByRole("dialog").getByRole("textbox")).toBeFocused();
  await page.keyboard.type(QUESTION);
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-aia-booking] button.aibk-time")).toHaveCount(3);
  await tabTo(page, "the second time", `[data-aia-booking] button[data-start="${start}"]`);
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-start"))).toBe(start);
  await page.keyboard.press("Enter");
  // Focus goes to the held time's heading, at the top of the form.
  await expect(page.locator(".aibk-quick-form h3")).toBeFocused();
  await tabTo(page, "Name", "[data-aia-booking] input[autocomplete=name]");
  await page.keyboard.type(NAME);
  await tabTo(page, "Email", "[data-aia-booking] input[autocomplete=email]");
  await page.keyboard.type(EMAIL);
  // Enter in a card's field never sends the chat: it submits the card's own form.
  const chatsBefore = scenario.chats.length;
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-aibk-confirmation]")).toBeVisible();
  expect(scenario.chats.length, "Enter in the card sent nothing to the chat").toBe(chatsBefore);
  // Focus lands on the confirmation's heading.
  await expect(page.getByRole("heading", { name: "You're booked" })).toBeFocused();
  const book = v.booking.find((call) => call.path === "/v1/book")!;
  expect(book.body).toMatchObject({ start, medium: "video" });
  expectNothingPersonalInTheChat(v);
  await v.context.close();
});

test("prefers-reduced-motion: nothing in the chat or the card moves (and without it, the chat does)", async ({ browser }) => {
  /** Every animation or transition running or pending under the launcher, by the element it's on. */
  const moving = (page: Page) =>
    page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => {
          const target = (a.effect as KeyframeEffect | null)?.target;
          return target instanceof Element && target.closest("[data-aia-site-launcher]") !== null && a.playState !== "finished";
        })
        .map((a) => `${(a.effect as KeyframeEffect).target instanceof Element ? ((a.effect as KeyframeEffect).target as Element).className : "?"}: ${a.constructor.name}`),
    );
  /** Every element under the launcher declaring an animation or a transition longer than 0, as "class: what". */
  const declared = (page: Page) =>
    page.evaluate(() => {
      const ms = (value: string) => Math.max(0, ...value.split(",").map((part) => parseFloat(part) * (part.trim().endsWith("ms") ? 1 : 1000)));
      const found: string[] = [];
      for (const el of document.querySelectorAll("[data-aia-site-launcher], [data-aia-site-launcher] *")) {
        if (el.closest(".aibk-spinner")) continue;
        const style = getComputedStyle(el);
        const name = el.getAttribute("class") || el.tagName.toLowerCase();
        if (style.animationName !== "none" && ms(style.animationDuration) > 0) found.push(name + ": animation " + style.animationName + " " + style.animationDuration);
        if (ms(style.transitionDuration) > 0) found.push(name + ": transition " + style.transitionProperty + " " + style.transitionDuration);
      }
      return found;
    });

  // The control: with motion allowed, opening the chat and its answer animate.
  const moved = await visitor(browser, DESK);
  await askForCall(moved.page);
  const before = await declared(moved.page);
  expect(before.length, "with motion allowed, something in the chat animates").toBeGreaterThan(0);
  await moved.context.close();

  const v = await visitor(browser, PHONE, { reducedMotion: "reduce" });
  const { page } = v;
  await askForCall(page);
  expect(await declared(page), "the chat and the card, at rest").toEqual([]);
  await page.locator(`[data-aia-booking] button[data-start="${scenario.times[0]!.start}"]`).click();
  await expect(page.locator(".aibk-quick-form")).toBeVisible();
  expect(await declared(page), "the form, with the time held").toEqual([]);
  await page.getByLabel("Name").fill(NAME);
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByRole("button", { name: "Confirm call" }).click();
  await expect(page.locator("[data-aibk-confirmation]")).toBeVisible();
  expect(await declared(page), "the confirmation").toEqual([]);
  expect(await moving(page)).toEqual([]);
  expectNothingPersonalInTheChat(v);
  await v.context.close();
});
