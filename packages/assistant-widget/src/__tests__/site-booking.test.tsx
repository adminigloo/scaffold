// @vitest-environment happy-dom
import { act, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
// The real booking card, by path: this package depends on no booking code,
// so the panel's side of the interface is proven against the component an
// app actually passes, without a dependency.
import { QuickBook } from "../../../booking-widget/src/QuickBook.js";
import type { SiteAssistantClient, SiteAssistantResult } from "../site/client.js";
import { CallTimesCard, SiteAssistantPanel, formatCallTime, revealInLog, type BookableCallTimesCard, type SiteAssistantCardContext } from "../site/SiteAssistantPanel.js";
import type { CallTimesCardWire, SiteAssistantAnswerWire, SiteAssistantRequestWire } from "../site/wire.js";
import { button, click, key, mount, settle, type } from "./dom.js";

/**
 * Booking in the card (0.5): the built-in card hands a bookable card to
 * `renderBooking` with the panel's context; only the newest card may hold a
 * time; a booking is remembered (later cards, and across Start a new chat);
 * the card's status lines go through the panel's live region; Enter in a
 * card never sends the chat and nothing pulls focus out of it; on a phone a
 * focused field in the log stays in view; times in the visitor's locale; and,
 * with the real QuickBook, nothing typed into the card is ever in a chat
 * request.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const TIMES = [
  { start: "2027-03-02T16:00:00.000Z", end: "2027-03-02T16:30:00.000Z" },
  { start: "2027-03-03T16:00:00.000Z", end: "2027-03-03T16:30:00.000Z" },
];
const bookable = (typeKey = "first-call"): CallTimesCardWire => ({ kind: "call_times", typeName: "First call", durationMinutes: 30, times: TIMES, bookHref: "/book", booking: { typeKey } });
const linkOnly: CallTimesCardWire = { kind: "call_times", typeName: "First call", durationMinutes: 30, times: TIMES, bookHref: "/book" };

function reply(text: string, n: number, card: CallTimesCardWire | null = null): SiteAssistantResult {
  const data: SiteAssistantAnswerWire = { chatId: "chat_1", reply: { text, sig: `sig_${n}`, links: [], card }, answersLeft: 6 - n };
  return { ok: true, data };
}

function fakeClient(answer: (n: number) => SiteAssistantResult) {
  const requests: SiteAssistantRequestWire[] = [];
  const client: SiteAssistantClient = {
    ask: (request) => {
      requests.push(JSON.parse(JSON.stringify(request)) as SiteAssistantRequestWire);
      return Promise.resolve(answer(requests.length));
    },
  };
  return { client, requests };
}

async function ask(container: HTMLElement, text: string) {
  await type(container.querySelector("textarea.aia-input"), text);
  await click(button(container, "Send"));
}

/** A stand-in booking card: a field, a "book" button, and every context it was drawn with. */
const seen: Array<{ times: string; ctx: SiteAssistantCardContext }> = [];
function FakeBooking({ card, ctx }: { card: BookableCallTimesCard; ctx: SiteAssistantCardContext }) {
  const [value, setValue] = useState("");
  seen.push({ times: card.times.map((t) => t.start).join(","), ctx });
  return (
    <div data-fake-booking={ctx.newest ? "newest" : "older"} data-booked={ctx.booked ? ctx.booked.start : ""}>
      <form onSubmit={(event) => event.preventDefault()}>
        <input aria-label="Name" value={value} onChange={(event) => setValue(event.target.value)} />
        <button type="button" onClick={() => ctx.onBooked({ start: card.times[0]!.start, manageUrl: "https://example.com/book/manage/mt_1", ...({ inviteeName: "Ada" } as object) })}>
          Book it
        </button>
        <button type="button" onClick={() => ctx.announce("Held for you.")}>
          Say it
        </button>
      </form>
    </div>
  );
}
const renderBooking = (card: BookableCallTimesCard, ctx: SiteAssistantCardContext) => <FakeBooking card={card} ctx={ctx} />;

describe("the built-in card and renderBooking", () => {
  it("a bookable card draws the title, the type, the booking note and the host's booking UI, in place of the list and the link", async () => {
    const m = await mount(<CallTimesCard card={bookable()} renderBooking={renderBooking} locale="en-US" />);
    const card = m.container.querySelector("[data-aia-card=call_times]")!;
    expect(card.hasAttribute("data-aia-booking")).toBe(true);
    expect(card.querySelector(".aia-card-title")?.textContent).toBe("Open first-call times");
    expect(card.querySelector(".aia-card-type")?.textContent).toBe("First call, 30 minutes");
    expect(card.querySelector(".aia-card-note")?.textContent).toBe(
      "Shown in your time zone. Pick one and it's held for 10 minutes while you add your name and email. Nothing is booked until you confirm.",
    );
    expect(card.querySelector("[data-fake-booking]")).not.toBeNull();
    expect(card.querySelector("ul")).toBeNull();
    expect(card.querySelector("a.aia-btn")).toBeNull();
    await m.unmount();
  });

  it("is today's link-only card without `booking`, without renderBooking, or with no times (negative controls)", async () => {
    for (const element of [
      <CallTimesCard key="a" card={linkOnly} renderBooking={renderBooking} />,
      <CallTimesCard key="b" card={bookable()} />,
      <CallTimesCard key="c" card={{ ...bookable(), times: [] }} renderBooking={renderBooking} />,
      <CallTimesCard key="d" card={{ ...linkOnly, booking: { typeKey: 42 as unknown as string } }} renderBooking={renderBooking} />,
    ]) {
      const m = await mount(element);
      expect(m.container.querySelector("[data-fake-booking]")).toBeNull();
      expect(m.container.querySelector("[data-aia-booking]")).toBeNull();
      expect(m.container.querySelector("a.aia-btn")?.getAttribute("href")).toBe("/book");
      await m.unmount();
    }
  });

  it("formats times in the visitor's locale, or the one passed", async () => {
    expect(formatCallTime("2026-12-30T17:00:00Z", { timeZone: "America/Denver", locale: "en-US" })).toBe("Wednesday, December 30 at 10:00 AM MST");
    // en-GB has no short name for Denver (only "GMT-7"), so the long one is used.
    expect(formatCallTime("2026-12-30T17:00:00Z", { timeZone: "America/Denver", locale: "en-GB" })).toBe("Wednesday 30 December at 10:00 Mountain Standard Time");
    expect(formatCallTime("2026-12-30T17:00:00Z", { timeZone: "America/Denver", locale: "not a locale!" })).toBe("Wednesday, December 30 at 10:00 AM MST");
    const m = await mount(<CallTimesCard card={linkOnly} locale="de-DE" />);
    expect(m.container.querySelector("time")?.textContent).toMatch(/^Dienstag, 2\. März/);
    await m.unmount();
  });
});

describe("the panel's booking context", () => {
  it("only the newest card may hold a time; an older one is told it isn't, and keeps what was typed", async () => {
    seen.length = 0;
    const f = fakeClient((n) => (n === 2 ? reply("Here are more.", n, bookable()) : n === 1 ? reply("Here are times.", n, bookable()) : reply("Sure.", n)));
    const m = await mount(<SiteAssistantPanel client={f.client} renderBooking={renderBooking} locale="en-US" theme="light" />);
    await ask(m.container, "Can we set up a call?");
    expect(m.container.querySelectorAll("[data-fake-booking=newest]")).toHaveLength(1);
    const ctx = seen.at(-1)!.ctx;
    expect(ctx).toMatchObject({ newest: true, booked: null, bookHref: "/book", theme: "light", locale: "en-US" });
    // A field in the card keeps its value across a turn (stable keys)...
    await type(m.container.querySelector('[data-fake-booking] input[aria-label="Name"]'), "Ada");
    await ask(m.container, "Anything later?");
    const cards = [...m.container.querySelectorAll<HTMLElement>("[data-fake-booking]")];
    expect(cards.map((c) => c.dataset.fakeBooking)).toEqual(["older", "newest"]);
    expect(cards[0]!.querySelector("input")!.value).toBe("Ada");
    // ...and a turn with no card leaves the newest card as it was.
    await ask(m.container, "Thanks.");
    expect([...m.container.querySelectorAll<HTMLElement>("[data-fake-booking]")].map((c) => c.dataset.fakeBooking)).toEqual(["older", "newest"]);
    await m.unmount();
  });

  it("a booking in one card reaches every card, keeps only its time and manage link, and survives Start a new chat as a note", async () => {
    seen.length = 0;
    const f = fakeClient((n) => reply("Here are times.", n, bookable()));
    const m = await mount(<SiteAssistantPanel client={f.client} renderBooking={renderBooking} locale="en-US" />);
    await ask(m.container, "Can we set up a call?");
    await click(button(m.container, "Book it"));
    expect(seen.at(-1)!.ctx.booked).toEqual({ start: TIMES[0]!.start, manageUrl: "https://example.com/book/manage/mt_1" });
    // Only the booking note goes: a booked card isn't told to "pick one".
    expect(m.container.querySelector(".aia-card-note")).toBeNull();
    await ask(m.container, "Can I move it?");
    expect([...m.container.querySelectorAll<HTMLElement>("[data-fake-booking]")].map((c) => c.dataset.booked)).toEqual([TIMES[0]!.start, TIMES[0]!.start]);
    expect(m.container.querySelector("[data-aia-booked]")).toBeNull();
    await click(button(m.container, "Start a new chat"));
    const kept = m.container.querySelector("[data-aia-booked]")!;
    expect(kept.textContent).toContain(`You're booked for ${formatCallTime(TIMES[0]!.start, { locale: "en-US" })}.`);
    expect(kept.querySelector("a")?.getAttribute("href")).toBe("https://example.com/book/manage/mt_1");
    expect(kept.querySelector("a")?.textContent).toBe("Manage or move it");
    // A card in the new chat is told about the booking too.
    await ask(m.container, "Hi again.");
    expect(seen.at(-1)!.ctx.booked?.start).toBe(TIMES[0]!.start);
    await m.unmount();
  });

  it("a kept booking with no manage link points to the confirmation email", async () => {
    const f = fakeClient((n) => reply("Here are times.", n, bookable()));
    const NoLink = ({ ctx }: { ctx: SiteAssistantCardContext }) => (
      <button type="button" onClick={() => ctx.onBooked({ start: TIMES[1]!.start, manageUrl: "" })}>
        Book it
      </button>
    );
    const m = await mount(<SiteAssistantPanel client={f.client} renderBooking={(_card, ctx) => <NoLink ctx={ctx} />} locale="en-US" />);
    await ask(m.container, "Can we set up a call?");
    await click(button(m.container, "Book it"));
    await click(button(m.container, "Start a new chat"));
    const kept = m.container.querySelector("[data-aia-booked]")!;
    expect(kept.querySelector("a")).toBeNull();
    expect(kept.textContent).toContain("Your confirmation email has the link to manage or move it.");
    await m.unmount();
  });

  it("renderCard gets the same context; an unsafe booking page is null", async () => {
    const contexts: SiteAssistantCardContext[] = [];
    const f = fakeClient((n) => reply("Here are times.", n, { ...bookable(), bookHref: "javascript:alert(1)" }));
    const m = await mount(
      <SiteAssistantPanel
        client={f.client}
        renderCard={(card, ctx) => {
          contexts.push(ctx);
          return <p data-own-card="">{card.typeName}</p>;
        }}
      />,
    );
    await ask(m.container, "Can we set up a call?");
    expect(m.container.querySelector("[data-own-card]")).not.toBeNull();
    expect(contexts.at(-1)).toMatchObject({ newest: true, booked: null, bookHref: null });
    await m.unmount();
  });
});

describe("what a visitor's keyboard and screen reader meet in a card", () => {
  it("the card's status lines go through the panel's live region, which sits outside the log; the log is no live region", async () => {
    const f = fakeClient((n) => reply("Here are times.", n, bookable()));
    const m = await mount(<SiteAssistantPanel client={f.client} renderBooking={renderBooking} />);
    await ask(m.container, "Can we set up a call?");
    await click(button(m.container, "Say it"));
    const live = m.container.querySelector("[data-aia-live]")!;
    expect(live.textContent).toBe("Held for you.");
    const log = m.container.querySelector(".aia-thread")!;
    expect(log.contains(live)).toBe(false);
    expect(log.getAttribute("aria-live")).toBeNull();
    expect(log.getAttribute("role")).toBeNull();
    expect(log.querySelector("[data-fake-booking]")).not.toBeNull();
    await m.unmount();
  });

  it("Enter in a card's field never sends the chat, and nothing pulls focus out of the card", async () => {
    const f = fakeClient((n) => reply("Here are times.", n, bookable()));
    const m = await mount(<SiteAssistantPanel client={f.client} renderBooking={renderBooking} />);
    await ask(m.container, "Can we set up a call?");
    expect(f.requests).toHaveLength(1);
    const input = m.container.querySelector<HTMLInputElement>('[data-fake-booking] input[aria-label="Name"]')!;
    await act(async () => input.focus());
    await type(input, "Ada");
    await key(input, "Enter");
    await act(async () => {
      input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(f.requests).toHaveLength(1);
    expect(document.activeElement).toBe(input);
    // A panel re-render (the card says a status line) leaves focus where the visitor put it.
    await act(async () => seen.at(-1)!.ctx.announce("Held for you."));
    await settle();
    expect(m.container.querySelector("[data-aia-live]")?.textContent).toBe("Held for you.");
    expect(document.activeElement).toBe(input);
    await m.unmount();
  });

  it("on a phone, the keyboard opening keeps a focused card field in view instead of jumping to the log's end", async () => {
    const listeners = new Set<() => void>();
    const viewport = {
      height: 700,
      offsetTop: 0,
      addEventListener: (_n: string, fn: () => void) => void listeners.add(fn),
      removeEventListener: (_n: string, fn: () => void) => void listeners.delete(fn),
    };
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    try {
      const f = fakeClient((n) => reply("Here are times.", n, bookable()));
      const m = await mount(<SiteAssistantPanel client={f.client} renderBooking={renderBooking} />);
      await ask(m.container, "Can we set up a call?");
      const log = m.container.querySelector<HTMLElement>(".aia-thread")!;
      const input = m.container.querySelector<HTMLInputElement>('[data-fake-booking] input[aria-label="Name"]')!;
      Object.defineProperty(log, "scrollHeight", { configurable: true, value: 2000 });
      log.getBoundingClientRect = () => ({ top: 0, bottom: 600, left: 0, right: 390, width: 390, height: 600, x: 0, y: 0, toJSON: () => ({}) });
      input.getBoundingClientRect = () => ({ top: 380, bottom: 424, left: 16, right: 374, width: 358, height: 44, x: 16, y: 380, toJSON: () => ({}) });
      // Focus outside the log: the keyboard's resize keeps the end in view, as before.
      log.scrollTop = 0;
      await act(async () => m.container.querySelector<HTMLTextAreaElement>("textarea.aia-input")!.focus());
      await act(async () => {
        for (const fn of listeners) fn();
      });
      expect(log.scrollTop).toBe(2000);
      // Focus in the card's field: the keyboard takes the bottom 300px; the field is scrolled just above it, not away.
      log.scrollTop = 500;
      await act(async () => input.focus());
      viewport.height = 400;
      await act(async () => {
        for (const fn of listeners) fn();
      });
      expect(log.scrollTop).toBe(500 + (424 + 12 - 400));
      await m.unmount();
    } finally {
      Object.defineProperty(window, "visualViewport", { configurable: true, value: undefined });
    }
  });

  it("revealInLog leaves a field already in view alone, and scrolls one above the log down to it", () => {
    const box = document.createElement("div");
    const field = document.createElement("input");
    box.getBoundingClientRect = () => ({ top: 100, bottom: 500, left: 0, right: 0, width: 0, height: 400, x: 0, y: 0, toJSON: () => ({}) });
    box.scrollTop = 300;
    field.getBoundingClientRect = () => ({ top: 200, bottom: 244, left: 0, right: 0, width: 0, height: 44, x: 0, y: 0, toJSON: () => ({}) });
    revealInLog(box, field);
    expect(box.scrollTop).toBe(300);
    field.getBoundingClientRect = () => ({ top: 50, bottom: 94, left: 0, right: 0, width: 0, height: 44, x: 0, y: 0, toJSON: () => ({}) });
    revealInLog(box, field);
    expect(box.scrollTop).toBe(300 - (100 - (50 - 12)));
  });
});

describe("with the real QuickBook, against a fake booking server", () => {
  it("books in the card; no chat request ever carries what was typed; later cards show the booking", async () => {
    const booking: Array<{ url: string; body: string | null }> = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      booking.push({ url, body: typeof init?.body === "string" ? init.body : null });
      const path = new URL(url, "https://example.com").pathname;
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      if (path.endsWith("/v1/config")) {
        return json(200, { sandbox: false, hostDisplayName: "Jordan", hostTimezone: "America/Denver", types: [{ key: "first-call", name: "First call", description: "", durationMinutes: 30, media: ["video"] }], emailsEnabled: true, contactEmail: null });
      }
      if (path.endsWith("/v1/hold")) return json(200, { holdToken: "hold_1", expiresAt: new Date(Date.now() + 600_000).toISOString(), start: TIMES[0]!.start, end: TIMES[0]!.end });
      if (path.endsWith("/v1/book")) {
        return json(200, {
          booking: { status: "confirmed", start: TIMES[0]!.start, end: TIMES[0]!.end, typeName: "First call", durationMinutes: 30, hostDisplayName: "Jordan", medium: "video", googleCalendarUrl: "" },
          manageToken: "mt_secret",
          manageUrl: "https://example.com/book/manage/mt_secret",
        });
      }
      return json(404, { error: { code: "not_found", message: "no" } });
    }) as typeof fetch;
    try {
      const f = fakeClient((n) => (n === 2 ? reply("Done.", n) : reply("Here are times.", n, bookable())));
      const m = await mount(
        <SiteAssistantPanel
          client={f.client}
          locale="en-US"
          theme="light"
          renderBooking={(card, ctx) => (
            <QuickBook
              baseUrl="/api/calls"
              typeKey={card.booking.typeKey}
              times={card.times}
              fallbackHref={ctx.bookHref ?? "/book"}
              readOnly={!ctx.newest}
              booked={ctx.booked}
              onBooked={ctx.onBooked}
              onStatus={ctx.announce}
              theme={ctx.theme}
              locale={ctx.locale}
              defaultTimezone="America/Denver"
            />
          )}
        />,
      );
      await ask(m.container, "Can we set up a call?");
      expect(m.container.querySelector(".aibk-quick")?.getAttribute("data-theme")).toBe("light");
      await click(m.container.querySelector(`button[data-start="${TIMES[0]!.start}"]`));
      expect(m.container.querySelector("[data-aia-live]")?.textContent).toContain("is held for you for 10 minutes");
      await type(m.container.querySelector('input[autocomplete="name"]'), "Ada Lovelace");
      await type(m.container.querySelector('input[autocomplete="email"]'), "ada@example.com");
      await act(async () => {
        m.container.querySelector(".aibk-quick form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      await settle();
      expect(m.container.querySelector("[data-aibk-confirmation]")).not.toBeNull();
      expect(m.container.querySelector("[data-aia-live]")?.textContent).toContain("You're booked for");
      await ask(m.container, "Thanks, all set?");
      // The chat's requests: text and signatures only.
      for (const request of f.requests) {
        const text = JSON.stringify(request);
        expect(text).not.toContain("Ada");
        expect(text).not.toContain("ada@example.com");
        expect(text).not.toContain("hold_1");
        expect(text).not.toContain("mt_secret");
        expect(text).not.toContain("card");
      }
      // The booking requests went to the app's own booking route, and nowhere else.
      expect(booking.length).toBeGreaterThan(0);
      expect(booking.every((r) => r.url.startsWith("/api/calls/v1/"))).toBe(true);
      expect(booking.some((r) => r.body?.includes("ada@example.com"))).toBe(true);
      await click(button(m.container, "Start a new chat"));
      expect(m.container.querySelector("[data-aia-booked] a")?.getAttribute("href")).toBe("https://example.com/book/manage/mt_secret");
      await m.unmount();
    } finally {
      globalThis.fetch = original;
    }
  });
});
