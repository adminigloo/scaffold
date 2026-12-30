// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { QuickBook, quickTimeLabels, safeHref, withStart, type QuickBookBooking, type QuickBookProps } from "../QuickBook.js";
import { bookingWidgetCss } from "../styles.js";
import type { Slot } from "../types.js";
import { button, click, CONFIG, error, fakeServer, HOLD_TOKEN, mount, settle, submit, type, type FakeServer } from "./dom.js";

/**
 * <QuickBook> in a DOM against a fake booking server (a stubbed fetch that
 * records every request). Pick, hold, form, book, confirmation; a time taken
 * on the hold and on the booking; a hold that lapsed; every other failure
 * ending at the booking page's link; the honeypot, validation, a double
 * submit, release on unmount; read-only and booked cards; what a screen
 * reader hears; and no personal data in any URL.
 */

const SLOTS: Slot[] = [
  { start: "2027-03-02T16:00:00.000Z", end: "2027-03-02T16:30:00.000Z" },
  { start: "2027-03-02T17:00:00.000Z", end: "2027-03-02T17:30:00.000Z" },
  { start: "2027-03-03T16:00:00.000Z", end: "2027-03-03T16:30:00.000Z" },
  { start: "2027-03-04T16:00:00.000Z", end: "2027-03-04T16:30:00.000Z" },
  { start: "2027-03-05T16:00:00.000Z", end: "2027-03-05T16:30:00.000Z" },
];
/** What the card proposed: one a day. */
const CARD: Slot[] = [SLOTS[0]!, SLOTS[2]!, SLOTS[3]!];
const PERSON = { name: "Ada Lovelace", email: "ada@example.com", phone: "212 555 0143", notes: "About a new site." };

let server: FakeServer | null = null;
afterEach(() => {
  server?.restore();
  server = null;
  document.body.innerHTML = "";
});

const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

function props(overrides: Partial<QuickBookProps> = {}): QuickBookProps {
  return { baseUrl: "/api/calls", typeKey: "first-call", times: CARD, fallbackHref: "/book", locale: "en-US", defaultTimezone: "America/Denver", ...overrides };
}

const timeButton = (root: ParentNode, start: string) => root.querySelector<HTMLButtonElement>(`button[data-start="${start}"]`);
const field = (root: ParentNode, auto: string) => root.querySelector<HTMLInputElement>(`input[autocomplete="${auto}"]`);
const status = (root: ParentNode) => root.querySelector("[data-aibk-status]")?.textContent ?? "";

async function fill(root: ParentNode, person = PERSON) {
  await type(field(root, "name"), person.name);
  await type(field(root, "email"), person.email);
  await type(root.querySelector("textarea"), person.notes);
}

/** Every URL the card asked for or links to: none may carry what a person typed. */
function noPersonalDataInUrls(root: ParentNode, s: FakeServer) {
  const urls = [...s.requests.map((r) => r.url), ...[...root.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "")];
  for (const url of urls) {
    for (const value of [PERSON.name, PERSON.email, "Ada", "ada%40", "Lovelace", "5550143", "555 0143", "new site"]) {
      expect(url.toLowerCase(), url).not.toContain(value.toLowerCase());
    }
  }
}

describe("QuickBook: pick, hold, form, book", () => {
  it("offers the card's times as buttons in the visitor's zone, named once, and takes no focus on load", async () => {
    server = fakeServer(SLOTS);
    const m = await mount(<QuickBook {...props()} />);
    const buttons = [...m.container.querySelectorAll<HTMLButtonElement>("button.aibk-time")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Tue, Mar 2 · 9:00 AM", "Wed, Mar 3 · 9:00 AM", "Thu, Mar 4 · 9:00 AM"]);
    expect(buttons[0]!.querySelector("time")?.getAttribute("datetime")).toBe(SLOTS[0]!.start);
    expect(buttons.every((b) => !b.disabled && b.getAttribute("aria-pressed") === "false")).toBe(true);
    expect(m.container.querySelector(".aibk-quick-zone")?.textContent).toMatch(/^Times in Mountain .*Time/);
    expect(m.container.querySelector("a[data-aibk-more]")?.getAttribute("href")).toBe("/book");
    expect(server.of("config")).toHaveLength(1);
    expect(server.requests).toHaveLength(1);
    expect(document.activeElement).toBe(document.body);
    expect(m.container.querySelector("[data-aibk-quick]")?.getAttribute("data-aibk-quick")).toBe("times");
    await m.unmount();
  });

  it("a tap holds the time, opens the short form with the countdown, moves focus to the held time and says so once", async () => {
    server = fakeServer(SLOTS);
    const m = await mount(<QuickBook {...props()} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    expect(server.of("hold").map((r) => r.body)).toEqual([{ type: "first-call", start: SLOTS[0]!.start }]);
    const heading = m.container.querySelector(".aibk-quick-form h3")!;
    expect(heading.textContent).toBe("Tuesday, March 2 at 9:00 AM MST");
    expect(document.activeElement).toBe(heading);
    expect(m.container.querySelector("[role=timer]")?.textContent).toMatch(/^Held for (10:00|9:5\d)$/);
    // The countdown's own region is off; the card's status line said it once.
    expect(m.container.querySelectorAll("[aria-live]")).toHaveLength(1);
    expect(status(m.container)).toBe("Tuesday, March 2 at 9:00 AM MST is held for you for 10 minutes. Add your name and email, then confirm.");
    // Compact: name, email, the choice of two media, notes; no company, no phone for a video call.
    expect(field(m.container, "name")).not.toBeNull();
    expect(field(m.container, "email")).not.toBeNull();
    expect(m.container.querySelectorAll('input[type="radio"]')).toHaveLength(2);
    expect(field(m.container, "organization")).toBeNull();
    expect(field(m.container, "tel")).toBeNull();
    expect(m.container.querySelector(".aibk-quick-privacy")?.textContent).toBe("Your name and email go to the booking system with this call, not to the chat.");
    // Every text field is .aibk-input (16px, no zoom on focus).
    for (const input of m.container.querySelectorAll('input[type="text"], input[type="email"], input[type="tel"], textarea')) {
      if (input.closest(".aibk-hp")) continue;
      expect(input.classList.contains("aibk-input")).toBe(true);
    }
    expect(m.container.querySelector("button.aibk-time")).toBeNull();
    await m.unmount();
  });

  it("phone: the number field appears, required, and is sent normalized", async () => {
    server = fakeServer(SLOTS);
    const m = await mount(<QuickBook {...props()} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    await click(m.container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]);
    const phone = field(m.container, "tel")!;
    expect(phone.required).toBe(true);
    await fill(m.container);
    await type(phone, PERSON.phone);
    await submit(m.container.querySelector("form"));
    expect(server.of("book")[0]!.body).toMatchObject({ medium: "phone", phone: "+12125550143" });
    await m.unmount();
  });

  it("Confirm books with the hold, shows the server's own confirmation, moves focus there and reports the booking once", async () => {
    server = fakeServer(SLOTS);
    const seen: QuickBookBooking[] = [];
    const m = await mount(<QuickBook {...props({ onBooked: (b) => seen.push(b) })} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    await fill(m.container);
    await submit(m.container.querySelector("form"));
    const body = server.of("book")[0]!.body!;
    expect(body).toEqual({
      type: "first-call",
      start: SLOTS[0]!.start,
      holdToken: expect.stringMatching(/^hold_/),
      name: "Ada Lovelace",
      email: "ada@example.com",
      medium: "video",
      timezone: "America/Denver",
      notes: "About a new site.",
      source: "assistant",
    });
    expect(body.holdToken).toBe(HOLD_TOKEN(1));
    const done = m.container.querySelector("[data-aibk-confirmation]")!;
    expect(done.textContent).toContain("You're booked");
    expect(done.textContent).toContain("A confirmation is on its way to ada@example.com.");
    expect(done.querySelector('a[href="https://example.com/book/manage/mt_secret_token"]')).not.toBeNull();
    expect(document.activeElement?.textContent).toBe("You're booked");
    expect(status(m.container)).toBe("You're booked for Tuesday, March 2 at 9:00 AM MST.");
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ start: SLOTS[0]!.start, manageUrl: "https://example.com/book/manage/mt_secret_token", sandbox: false });
    expect(seen[0]!.result?.manageToken).toBe("mt_secret_token");
    // A booked hold is not released: it became the booking.
    expect(server.of("release")).toHaveLength(0);
    expect(m.container.querySelector("[data-aibk-quick]")?.getAttribute("data-aibk-quick")).toBe("done");
    noPersonalDataInUrls(m.container, server);
    await m.unmount();
    expect(server.of("release")).toHaveLength(0);
  });

  it("the honeypot rides along only when something filled it", async () => {
    server = fakeServer(SLOTS);
    const m = await mount(<QuickBook {...props()} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    await fill(m.container);
    const trap = m.container.querySelector<HTMLInputElement>('.aibk-hp input[name="website"]')!;
    expect(trap.tabIndex).toBe(-1);
    expect(trap.closest("[aria-hidden=true]")).not.toBeNull();
    trap.value = "https://spam.example";
    await submit(m.container.querySelector("form"));
    expect(server.of("book")[0]!.body!.website).toBe("https://spam.example");
    await m.unmount();
  });

  it("an empty Confirm sends nothing and puts focus on the first field to fix", async () => {
    server = fakeServer(SLOTS);
    const m = await mount(<QuickBook {...props()} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    await submit(m.container.querySelector("form"));
    expect(server.of("book")).toHaveLength(0);
    expect(m.container.textContent).toContain("Enter your name.");
    expect(m.container.textContent).toContain("Enter your email address.");
    expect(document.activeElement).toBe(field(m.container, "name"));
    await m.unmount();
  });
});

describe("QuickBook: when the time goes", () => {
  it("taken at the hold: says so, offers fresh times from the slots route spread over days, without the taken one", async () => {
    server = fakeServer(SLOTS);
    server.on("hold", () => error(409, "slot_taken"));
    const m = await mount(<QuickBook {...props()} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    expect(server.of("slots")).toHaveLength(1);
    const asked = new URL(server.of("slots")[0]!.url, "https://example.com");
    expect([...asked.searchParams.keys()].sort()).toEqual(["from", "to", "type"]);
    const buttons = [...m.container.querySelectorAll<HTMLButtonElement>("button.aibk-time")].map((b) => b.dataset.start);
    // 17:00 on the 2nd is the first open time that day once 16:00 is gone; then one a day.
    expect(buttons).toEqual([SLOTS[1]!.start, SLOTS[2]!.start, SLOTS[3]!.start]);
    expect(m.container.querySelector(".aibk-notice")?.textContent).toContain("That time was just taken. Here are fresh times.");
    expect(status(m.container)).toBe("That time was just taken. Here are fresh times.");
    expect(m.container.querySelector("a[data-aibk-more]")?.getAttribute("href")).toBe("/book");
    expect(document.activeElement?.classList.contains("aibk-quick-zone")).toBe(true);
    await m.unmount();
  });

  it("taken at Confirm: back to fresh times, and the form keeps what was typed", async () => {
    server = fakeServer(SLOTS);
    server.on("book", () => error(409, "slot_taken"));
    const m = await mount(<QuickBook {...props()} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    await fill(m.container);
    await submit(m.container.querySelector("form"));
    expect(m.container.querySelector("form")).toBeNull();
    expect(server.of("release")).toHaveLength(1);
    expect(m.container.querySelector(".aibk-notice")?.textContent).toContain("That time was just taken.");
    server.on("book", (request) => ({ status: 200, body: { booking: { status: "confirmed", start: request.body!.start, end: request.body!.start, typeName: "First call" }, manageToken: "mt_2", manageUrl: "" } }));
    await click(timeButton(m.container, SLOTS[2]!.start));
    expect(field(m.container, "name")?.value).toBe("Ada Lovelace");
    expect(field(m.container, "email")?.value).toBe("ada@example.com");
    expect(m.container.querySelector("textarea")?.value).toBe("About a new site.");
    await m.unmount();
  });

  it("nothing else open: says so and leaves the booking page", async () => {
    server = fakeServer(SLOTS);
    server.on("hold", () => error(409, "slot_taken"));
    server.on("slots", () => ({ status: 200, body: { slots: [], busySync: "off" } }));
    const m = await mount(<QuickBook {...props()} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    expect(m.container.querySelector("button.aibk-time")).toBeNull();
    expect(m.container.textContent).toContain("That time was just taken, and nothing else is open in the next few weeks.");
    expect(m.container.querySelector("a[data-aibk-more]")).not.toBeNull();
    await m.unmount();
  });

  it("a hold that lapsed and was cleared is taken again once at Confirm, and the booking goes through", async () => {
    server = fakeServer(SLOTS);
    server.on("book", (request, n) =>
      n === 1
        ? error(409, "hold_expired", "Please pick a time first.")
        : { status: 200, body: { booking: { status: "confirmed", start: request.body!.start, end: request.body!.start, typeName: "First call" }, manageToken: "mt_3", manageUrl: "" } },
    );
    const m = await mount(<QuickBook {...props()} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    await fill(m.container);
    await submit(m.container.querySelector("form"));
    expect(server.of("hold")).toHaveLength(2);
    expect(server.of("hold")[1]!.body).toMatchObject({ type: "first-call", start: SLOTS[0]!.start, previousHoldToken: server.of("book")[0]!.body!.holdToken });
    const books = server.of("book");
    expect(books).toHaveLength(2);
    expect(books[1]!.body!.holdToken).not.toBe(books[0]!.body!.holdToken);
    expect(m.container.querySelector("[data-aibk-confirmation]")).not.toBeNull();
    await m.unmount();
  });

  it("when the re-hold finds the time gone, it's taken: fresh times, form kept", async () => {
    server = fakeServer(SLOTS);
    // The first hold is granted, the re-hold at Confirm finds the time gone, the next pick is granted.
    server.on("hold", (request, n) => (n === 2 ? error(409, "slot_taken") : { status: 200, body: { holdToken: HOLD_TOKEN(n), expiresAt: new Date(Date.now() + 600_000).toISOString(), start: request.body!.start, end: request.body!.start } }));
    server.on("book", () => error(409, "hold_expired"));
    const m = await mount(<QuickBook {...props()} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    await fill(m.container);
    await submit(m.container.querySelector("form"));
    expect(server.of("book")).toHaveLength(1);
    expect(server.of("hold")).toHaveLength(2);
    expect(m.container.textContent).toContain("That time was just taken.");
    await click(timeButton(m.container, SLOTS[2]!.start));
    expect(field(m.container, "email")?.value).toBe("ada@example.com");
    await m.unmount();
  });
});

describe("QuickBook: everything else ends at the booking page, with nothing personal in the link", () => {
  const failures: Array<[string, () => { status: number; body: unknown }]> = [
    ["too many tries (429)", () => error(429, "rate_limited", "Slow down.")],
    ["closed (403)", () => error(403, "closed", "Not taking bookings online right now.")],
    ["a cross-site refusal (403, no code)", () => ({ status: 403, body: { error: "forbidden" } })],
    ["the service down (503)", () => ({ status: 503, body: null })],
    ["offline", () => ({ status: 0, body: null })],
  ];

  it.each(failures)("a hold refused for %s: no form, the reason and a link to finish this time on the booking page", async (_name, answer) => {
    server = fakeServer(SLOTS);
    server.on("hold", answer);
    const m = await mount(<QuickBook {...props()} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    expect(m.container.querySelector("form")).toBeNull();
    const finish = m.container.querySelector<HTMLAnchorElement>("a[data-aibk-finish]")!;
    expect(finish.textContent).toBe("Finish on the booking page");
    expect(finish.getAttribute("href")).toBe(`/book?start=${encodeURIComponent(SLOTS[0]!.start)}&type=first-call`);
    expect(m.container.querySelector(".aibk-notice-error")).not.toBeNull();
    expect(status(m.container)).not.toBe("");
    expect(server.of("book")).toHaveLength(0);
    noPersonalDataInUrls(m.container, server);
    await m.unmount();
  });

  it.each(failures)("a booking refused for %s: the form stays as typed, with the reason and the link", async (_name, answer) => {
    server = fakeServer(SLOTS);
    server.on("book", answer);
    const m = await mount(<QuickBook {...props()} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    await fill(m.container);
    await submit(m.container.querySelector("form"));
    expect(field(m.container, "name")?.value).toBe("Ada Lovelace");
    expect(m.container.querySelector("textarea")?.value).toBe("About a new site.");
    const finish = m.container.querySelector<HTMLAnchorElement>("form a[data-aibk-finish]")!;
    expect(finish.getAttribute("href")).toBe(`/book?start=${encodeURIComponent(SLOTS[0]!.start)}&type=first-call`);
    expect(m.container.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false);
    noPersonalDataInUrls(m.container, server);
    await m.unmount();
  });

  it("the same form twice (already_booked): says the first one worked, reports it with no manage link, and Confirm sends once while in flight", async () => {
    server = fakeServer(SLOTS);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.on("book", async () => {
      await gate;
      return error(409, "already_booked");
    });
    const seen: QuickBookBooking[] = [];
    const m = await mount(<QuickBook {...props({ onBooked: (b) => seen.push(b) })} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    await fill(m.container);
    const form = m.container.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    const confirm = m.container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(confirm.disabled).toBe(true);
    expect(confirm.textContent).toBe("Booking…");
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    release();
    await settle();
    expect(server.of("book")).toHaveLength(1);
    expect(m.container.querySelector("[data-aibk-already]")?.textContent).toContain(
      "You're already booked for this time. Check your email for the confirmation — it has your link to reschedule or cancel.",
    );
    expect(seen).toEqual([{ start: SLOTS[0]!.start, manageUrl: "", sandbox: false }]);
    expect(server.of("release")).toHaveLength(0);
    await m.unmount();
  });

  it("a config that can't be read leaves the times as a link-only card", async () => {
    server = fakeServer(SLOTS);
    server.on("config", () => error(403, "closed", "This business isn't taking bookings online right now."));
    const m = await mount(<QuickBook {...props()} />);
    expect([...m.container.querySelectorAll<HTMLButtonElement>("button.aibk-time")].every((b) => b.disabled)).toBe(true);
    expect(m.container.textContent).toContain("This business isn't taking bookings online right now.");
    expect(m.container.querySelector("a[data-aibk-finish]")?.getAttribute("href")).toBe("/book");
    await m.unmount();
  });
});

describe("QuickBook: one hold at a time, and a booking remembered", () => {
  it("unmounting gives the hold back", async () => {
    server = fakeServer(SLOTS);
    const m = await mount(<QuickBook {...props()} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    await m.unmount();
    expect(server.of("release").map((r) => r.body)).toEqual([{ holdToken: HOLD_TOKEN(1) }]);
  });

  it("turning read-only (a newer card) gives the hold back and shows the times as text, with no request of its own", async () => {
    server = fakeServer(SLOTS);
    const m = await mount(<QuickBook {...props()} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    const before = document.activeElement;
    await m.render(<QuickBook {...props({ readOnly: true })} />);
    expect(server.of("release")).toHaveLength(1);
    expect(m.container.querySelector("button.aibk-time")).toBeNull();
    expect(m.container.querySelector("form")).toBeNull();
    expect([...m.container.querySelectorAll(".aibk-quick-list time")].map((t) => t.textContent)).toEqual(["Tue, Mar 2 · 9:00 AM", "Wed, Mar 3 · 9:00 AM", "Thu, Mar 4 · 9:00 AM"]);
    expect(m.container.querySelector("[data-aibk-quick]")?.getAttribute("data-aibk-quick")).toBe("read-only");
    // A prop change moves no focus.
    expect(document.activeElement === before || document.activeElement === document.body).toBe(true);
    await m.unmount();
    expect(server.of("release")).toHaveLength(1);
  });

  it("a card born read-only asks the server nothing", async () => {
    server = fakeServer(SLOTS);
    const m = await mount(<QuickBook {...props({ readOnly: true })} />);
    expect(server.requests).toHaveLength(0);
    await m.unmount();
  });

  it("a booking made elsewhere replaces the times with it and its manage link", async () => {
    server = fakeServer(SLOTS);
    const m = await mount(<QuickBook {...props({ booked: { start: SLOTS[3]!.start, manageUrl: "https://example.com/book/manage/mt_9" } })} />);
    const line = m.container.querySelector("[data-aibk-booked]")!;
    expect(line.textContent).toBe("You're booked for Thursday, March 4 at 9:00 AM MST · manage or move it");
    expect(line.querySelector("a")?.getAttribute("href")).toBe("https://example.com/book/manage/mt_9");
    expect(m.container.querySelector("button.aibk-time")).toBeNull();
    expect(server.requests).toHaveLength(0);
    await m.render(<QuickBook {...props({ booked: { start: SLOTS[3]!.start, manageUrl: "" } })} />);
    expect(m.container.querySelector("[data-aibk-booked]")?.textContent).toBe(
      "You're booked for Thursday, March 4 at 9:00 AM MST · your confirmation email has the link to manage or move it",
    );
    await m.unmount();
  });

  it("a card that booked keeps its confirmation when a booking prop arrives", async () => {
    server = fakeServer(SLOTS);
    let booking: QuickBookBooking | null = null;
    const m = await mount(<QuickBook {...props({ onBooked: (b) => (booking = b) })} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    await fill(m.container);
    await submit(m.container.querySelector("form"));
    await m.render(<QuickBook {...props({ booked: booking, readOnly: true })} />);
    expect(m.container.querySelector("[data-aibk-confirmation]")).not.toBeNull();
    expect(m.container.querySelector("[data-aibk-booked]")).toBeNull();
    await m.unmount();
  });
});

describe("QuickBook: what a screen reader hears", () => {
  it("through the host's live region when it has one, and then no region of its own", async () => {
    server = fakeServer(SLOTS);
    const said: string[] = [];
    const m = await mount(<QuickBook {...props({ onStatus: (text) => said.push(text) })} />);
    expect(m.container.querySelector("[aria-live]")).toBeNull();
    await click(timeButton(m.container, SLOTS[0]!.start));
    await fill(m.container);
    await submit(m.container.querySelector("form"));
    expect(said).toEqual([
      "Tuesday, March 2 at 9:00 AM MST is held for you for 10 minutes. Add your name and email, then confirm.",
      "You're booked for Tuesday, March 2 at 9:00 AM MST.",
    ]);
    // No notice is an alert of its own: each event is said once, by the status line.
    expect(m.container.querySelector("[role=alert]")).toBeNull();
    await m.unmount();
  });

  it("the countdown is quiet until its last two minutes, then says the end", async () => {
    server = fakeServer(SLOTS);
    server.on("hold", (request) => ({ status: 200, body: { holdToken: "hold_short", expiresAt: new Date(Date.now() + 1_500).toISOString(), start: request.body!.start, end: request.body!.start } }));
    const said: string[] = [];
    const m = await mount(<QuickBook {...props({ onStatus: (text) => said.push(text) })} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    expect(said.slice(1)).toEqual(["Less than a minute left on your hold."]);
    // useNow ticks once a second; two ticks pass the 1.5-second hold's end.
    await wait(2_300);
    expect(said.slice(1)).toEqual(["Less than a minute left on your hold.", "Your hold on this time has run out."]);
    expect(m.container.textContent).toContain("Your hold ran out, so this time isn't reserved any more. You can still confirm it while it's free.");
    await m.unmount();
  });
});

describe("QuickBook: look and links", () => {
  it("pins a theme, and lays out by its own width (container queries) with 16px fields", async () => {
    server = fakeServer(SLOTS);
    const m = await mount(<QuickBook {...props({ theme: "light" })} />);
    expect(m.container.querySelector(".aibk-root.aibk-quick")?.getAttribute("data-theme")).toBe("light");
    await m.unmount();
    const css = bookingWidgetCss();
    expect(css).toContain(".aibk-root.aibk-quick { container: aibk-quick / inline-size;");
    expect(css).toContain("@container aibk-quick (max-width: 420px)");
    expect(css).toMatch(/\.aibk-input \{[^}]*font-size: 16px/);
    // Held at two classes too, so a host's own one-class reset (a chat panel's `font: inherit`) can't shrink a field
    // whichever sheet loads last. The kit's e2e measures the card in Chromium with the sheets in both orders.
    expect(css).toContain(".aibk-root .aibk-input { font-size: 16px; }");
  });

  it("links only to a same-site path or http(s), and adds nothing but the start and its type", () => {
    expect(safeHref("/book")).toBe("/book");
    expect(safeHref("https://example.com/book")).toBe("https://example.com/book");
    for (const bad of ["javascript:alert(1)", "//evil.example/book", "/\\evil", " ", "/book\nx", null, undefined]) expect(safeHref(bad)).toBeNull();
    expect(withStart("/book", "2027-03-02T16:00:00.000Z")).toBe("/book?start=2027-03-02T16%3A00%3A00.000Z");
    expect(withStart("/book?src=chat#top", "2027-03-02T16:00:00.000Z")).toBe("/book?src=chat&start=2027-03-02T16%3A00%3A00.000Z#top");
    expect(withStart("/book", "2027-03-02T16:00:00.000Z", "first-call")).toBe("/book?start=2027-03-02T16%3A00%3A00.000Z&type=first-call");
    expect(withStart("/book?src=chat#top", "2027-03-02T16:00:00.000Z", "intro_30")).toBe("/book?src=chat&start=2027-03-02T16%3A00%3A00.000Z&type=intro_30#top");
    // A key is encoded like any value: nothing in it can add a parameter or a fragment.
    expect(withStart("/book", "2027-03-02T16:00:00.000Z", "a&b=c#d")).toBe("/book?start=2027-03-02T16%3A00%3A00.000Z&type=a%26b%3Dc%23d");
    expect(withStart("/book", "2027-03-02T16:00:00.000Z", "")).toBe("/book?start=2027-03-02T16%3A00%3A00.000Z");
  });

  it("the finish link carries the card's own type; the link that carries no time carries nothing", async () => {
    server = fakeServer(SLOTS);
    server.on("hold", () => ({ status: 429, body: { error: { code: "rate_limited", message: "Too many tries." } } }));
    const m = await mount(<QuickBook {...props({ fallbackHref: "/book?src=chat" })} />);
    await click(timeButton(m.container, SLOTS[2]!.start));
    const finish = m.container.querySelector<HTMLAnchorElement>("a[data-aibk-finish]")!;
    const url = new URL(finish.getAttribute("href")!, "https://example.com");
    expect(url.pathname).toBe("/book");
    expect([...url.searchParams.keys()]).toEqual(["src", "start", "type"]);
    expect(url.searchParams.get("start")).toBe(SLOTS[2]!.start);
    expect(url.searchParams.get("type")).toBe("first-call");
    expect(m.container.querySelector("a[data-aibk-more]")?.getAttribute("href")).toBe("/book?src=chat");
    await m.unmount();
  });

  it("an unsafe fallback draws no link at all", async () => {
    server = fakeServer(SLOTS);
    const m = await mount(<QuickBook {...props({ fallbackHref: "javascript:alert(1)" })} />);
    expect(m.container.querySelector("a")).toBeNull();
    await m.unmount();
  });

  it("labels two times that read the same (a fall-back night) by the zone's short name", () => {
    const labels = quickTimeLabels(
      [
        { start: "2026-11-01T07:30:00.000Z", end: "2026-11-01T08:00:00.000Z" },
        { start: "2026-11-01T08:30:00.000Z", end: "2026-11-01T09:00:00.000Z" },
      ],
      "America/Denver",
      "en-US",
    );
    expect([...labels.values()].map((label) => label.replace(/[  ]/g, " "))).toEqual(["Sun, Nov 1 · 1:30 AM MDT", "Sun, Nov 1 · 1:30 AM MST"]);
  });

  it("sends the source it's given, and the config's own type name in the form", async () => {
    server = fakeServer(SLOTS, { config: { ...CONFIG, types: [{ ...CONFIG.types[0]!, media: ["video"] }] } });
    const m = await mount(<QuickBook {...props({ source: "chat-card" })} />);
    await click(timeButton(m.container, SLOTS[0]!.start));
    // One medium: no choice to make, so no radios.
    expect(m.container.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    expect(m.container.querySelector(".aibk-picked-meta")?.textContent).toBe("First call · 30 minutes");
    await fill(m.container);
    await submit(m.container.querySelector("form"));
    expect(server.of("book")[0]!.body).toMatchObject({ source: "chat-card", medium: "video" });
    expect(button(m.container, "Pick another time")).toBeNull();
    await m.unmount();
  });
});
