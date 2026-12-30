// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { BookingWidget } from "../BookingWidget.js";
import { typeFromSearch } from "../requests.js";
import type { BookingConfig, Slot } from "../types.js";
import { button, click, CONFIG, fakeServer, mount, submit, type, type FakeServer } from "./dom.js";

/**
 * <BookingWidget> in a DOM, against a fake booking server. The first block
 * pins the details step's markup as it was before its fields moved into the
 * shared DetailsFields (0.7): the same HTML, field for field, in each state
 * the fields can be in. The SSR first paint is pinned whole for the same
 * reason.
 */

const SLOTS: Slot[] = [
  { start: "2027-03-02T16:00:00.000Z", end: "2027-03-02T16:30:00.000Z" },
  { start: "2027-03-02T17:00:00.000Z", end: "2027-03-02T17:30:00.000Z" },
  { start: "2027-03-03T16:00:00.000Z", end: "2027-03-03T16:30:00.000Z" },
];

let server: FakeServer | null = null;
afterEach(() => {
  server?.restore();
  server = null;
  document.body.innerHTML = "";
  window.history.replaceState({}, "", "/");
});

const formHtml = (container: HTMLElement) => container.querySelector("form.aibk-form")!.outerHTML;

async function toDetails() {
  server = fakeServer(SLOTS);
  const m = await mount(<BookingWidget baseUrl="/api/calls" defaultTimezone="America/Denver" />);
  const time = m.container.querySelector<HTMLButtonElement>(`button[data-start="${SLOTS[0]!.start}"]`);
  expect(time).not.toBeNull();
  await click(time);
  expect(m.container.querySelector("[data-aibk-step]")?.getAttribute("data-aibk-step")).toBe("details");
  return m;
}

describe("the details step's markup (pinned before the fields were shared)", () => {
  it("as it opens: video picked, phone optional", async () => {
    const m = await toDetails();
    expect(formHtml(m.container)).toMatchSnapshot();
    await m.unmount();
  });

  it("with phone picked: the phone field is required and says we call it", async () => {
    const m = await toDetails();
    await click(m.container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]);
    expect(formHtml(m.container)).toMatchSnapshot();
    await m.unmount();
  });

  it("after an empty submit: every error wired to its field", async () => {
    const m = await toDetails();
    await click(m.container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]);
    await submit(m.container.querySelector("form.aibk-form"));
    expect(formHtml(m.container)).toMatchSnapshot();
    expect(server!.of("book")).toHaveLength(0);
    await m.unmount();
  });

  it("filled in and booked: the request carries what was typed and the hold", async () => {
    const m = await toDetails();
    await type(m.container.querySelector('input[autocomplete="name"]'), "Ada Lovelace");
    await type(m.container.querySelector('input[autocomplete="email"]'), "ada@example.com");
    await type(m.container.querySelector("textarea"), "About a new site.");
    expect(formHtml(m.container)).toMatchSnapshot();
    await submit(m.container.querySelector("form.aibk-form"));
    const sent = server!.of("book")[0]!.body!;
    expect(sent).toMatchObject({ type: "first-call", start: SLOTS[0]!.start, name: "Ada Lovelace", email: "ada@example.com", medium: "video", notes: "About a new site.", timezone: "America/Denver" });
    expect(String(sent.holdToken)).toMatch(/^hold_/);
    expect(m.container.querySelector("[data-aibk-confirmation]")).not.toBeNull();
    await m.unmount();
  });
});

describe("first paint (server render), whole", () => {
  it("is the same markup as before", () => {
    expect(renderToStaticMarkup(<BookingWidget baseUrl="/api/booking" />)).toMatchSnapshot();
    expect(renderToStaticMarkup(<BookingWidget baseUrl="/api/booking" sandbox realBookingHref="/book" theme="dark" />)).toMatchSnapshot();
  });
});

describe("?start= (a link that finishes a time picked elsewhere)", () => {
  const wanted = SLOTS[2]!.start;

  it("opens held on that time when it is open: the type's slots for that minute are asked, then it is held", async () => {
    window.history.replaceState({}, "", `/book?start=${encodeURIComponent(wanted)}`);
    server = fakeServer(SLOTS);
    const m = await mount(<BookingWidget baseUrl="/api/calls" defaultTimezone="America/Denver" />);
    const check = server.of("slots").find((r) => new URL(r.url, "https://example.com").searchParams.get("from") === wanted);
    expect(check).toBeDefined();
    expect(new URL(check!.url, "https://example.com").searchParams.get("to")).toBe("2027-03-03T16:01:00.000Z");
    expect(server.of("hold").map((r) => r.body)).toEqual([{ type: "first-call", start: wanted }]);
    expect(m.container.querySelector("[data-aibk-step]")?.getAttribute("data-aibk-step")).toBe("details");
    expect(m.container.querySelector(".aibk-picked-when")?.textContent).toBe("Wednesday, March 3 at 9:00 AM MST");
    await m.unmount();
  });

  it("a time that isn't open is not held: the picker says so and offers the rest", async () => {
    window.history.replaceState({}, "", `/book?start=${encodeURIComponent("2027-03-03T18:15:00.000Z")}`);
    server = fakeServer(SLOTS);
    server.on("slots", (request) => {
      const from = new URL(request.url, "https://example.com").searchParams.get("from");
      return { status: 200, body: { slots: from === "2027-03-03T18:15:00.000Z" ? [] : SLOTS, busySync: "off" } };
    });
    const m = await mount(<BookingWidget baseUrl="/api/calls" defaultTimezone="America/Denver" />);
    expect(server.of("hold")).toHaveLength(0);
    expect(m.container.querySelector("[data-aibk-step]")?.getAttribute("data-aibk-step")).toBe("pick");
    expect(m.container.textContent).toContain("That time isn't open any more. Please pick another.");
    await m.unmount();
  });

  it("anything that isn't an instant is ignored without a request; null ignores the URL; a prop wins over it", async () => {
    for (const junk of ["tomorrow", "2027-03-03", "<script>", "2027-03-03T16:00:00.000Z%22"]) {
      window.history.replaceState({}, "", `/book?start=${encodeURIComponent(junk)}`);
      server = fakeServer(SLOTS);
      const m = await mount(<BookingWidget baseUrl="/api/calls" />);
      expect(server.of("slots")).toHaveLength(1);
      expect(server.of("hold")).toHaveLength(0);
      expect(m.container.textContent).not.toContain("isn't open any more");
      await m.unmount();
      server.restore();
    }
    window.history.replaceState({}, "", `/book?start=${encodeURIComponent(wanted)}`);
    server = fakeServer(SLOTS);
    const ignored = await mount(<BookingWidget baseUrl="/api/calls" initialStart={null} />);
    expect(server.of("hold")).toHaveLength(0);
    await ignored.unmount();
    server.restore();
    server = fakeServer(SLOTS);
    const given = await mount(<BookingWidget baseUrl="/api/calls" initialStart={SLOTS[1]!.start} />);
    expect(server.of("hold").map((r) => r.body!.start)).toEqual([SLOTS[1]!.start]);
    await given.unmount();
  });

  it("without ?start= nothing extra is asked (negative control)", async () => {
    server = fakeServer(SLOTS);
    const m = await mount(<BookingWidget baseUrl="/api/calls" />);
    expect(server.requests.map((r) => r.path)).toEqual(["/api/calls/v1/config", "/api/calls/v1/slots"]);
    await m.unmount();
  });
});

describe("?type= (the type the linked time belongs to, beside ?start=)", () => {
  const wanted = SLOTS[2]!.start;
  const TWO_TYPES: BookingConfig = {
    ...CONFIG,
    types: [
      CONFIG.types[0]!,
      { key: "deep-dive", name: "Deep dive", description: "An hour on your project.", durationMinutes: 60, media: ["video"], minNoticeMinutes: 240, horizonDays: 21 },
    ],
  };
  /** The type every slots request asked for, in order. */
  const slotTypes = (s: FakeServer) => s.of("slots").map((r) => new URL(r.url, "https://example.com").searchParams.get("type"));
  const pressedType = (root: ParentNode) => root.querySelector('.aibk-type[aria-pressed="true"] .aibk-type-name')?.textContent ?? null;

  it("opens on that type when the server offers it: its slots asked from the first request, the linked time held on it", async () => {
    window.history.replaceState({}, "", `/book?start=${encodeURIComponent(wanted)}&type=deep-dive`);
    server = fakeServer(SLOTS, { config: TWO_TYPES });
    const m = await mount(<BookingWidget baseUrl="/api/calls" defaultTimezone="America/Denver" />);
    // Never the first type's slots first: the link's type is read before the config arrives.
    expect(new Set(slotTypes(server))).toEqual(new Set(["deep-dive"]));
    expect(server.of("hold").map((r) => r.body)).toEqual([{ type: "deep-dive", start: wanted }]);
    expect(m.container.querySelector("[data-aibk-step]")?.getAttribute("data-aibk-step")).toBe("details");
    await m.unmount();
  });

  it("with no ?start=, it opens the picker on that type; the visitor's own pick of a type still wins", async () => {
    window.history.replaceState({}, "", "/book?type=deep-dive");
    server = fakeServer(SLOTS, { config: TWO_TYPES });
    const m = await mount(<BookingWidget baseUrl="/api/calls" />);
    expect(pressedType(m.container)).toMatch(/^Deep dive/);
    expect(slotTypes(server)).toEqual(["deep-dive"]);
    expect(server.of("hold")).toHaveLength(0);
    await click([...m.container.querySelectorAll<HTMLButtonElement>(".aibk-type")].find((b) => b.textContent?.startsWith("First call")) ?? null);
    expect(pressedType(m.container)).toMatch(/^First call/);
    expect(slotTypes(server).at(-1)).toBe("first-call");
    await m.unmount();
  });

  it("comes before the page's preselected typeKey, but only when offered", async () => {
    window.history.replaceState({}, "", "/book?type=deep-dive");
    server = fakeServer(SLOTS, { config: TWO_TYPES });
    const linked = await mount(<BookingWidget baseUrl="/api/calls" typeKey="first-call" />);
    expect(pressedType(linked.container)).toMatch(/^Deep dive/);
    await linked.unmount();
    server.restore();
    window.history.replaceState({}, "", "/book?type=retired-call");
    server = fakeServer(SLOTS, { config: TWO_TYPES });
    const preselected = await mount(<BookingWidget baseUrl="/api/calls" typeKey="deep-dive" />);
    expect(pressedType(preselected.container)).toMatch(/^Deep dive/);
    await preselected.unmount();
  });

  it("a type the server doesn't offer, or anything that isn't a type key, is ignored: the page opens as without it", async () => {
    for (const junk of ["retired-call", "<script>", "-dash-first", "a".repeat(65), "deep dive", ""]) {
      window.history.replaceState({}, "", `/book?start=${encodeURIComponent(wanted)}&type=${encodeURIComponent(junk)}`);
      server = fakeServer(SLOTS, { config: TWO_TYPES });
      const m = await mount(<BookingWidget baseUrl="/api/calls" />);
      expect(pressedType(m.container), junk).toBeNull();
      expect(new Set(slotTypes(server)), junk).toEqual(new Set(["first-call"]));
      // The time is still tried, on the type the page opens on.
      expect(server.of("hold").map((r) => r.body), junk).toEqual([{ type: "first-call", start: wanted }]);
      await m.unmount();
      server.restore();
    }
    server = null;
  });

  it("null ignores the URL; a prop wins over it", async () => {
    window.history.replaceState({}, "", "/book?type=deep-dive");
    server = fakeServer(SLOTS, { config: TWO_TYPES });
    const ignored = await mount(<BookingWidget baseUrl="/api/calls" initialType={null} />);
    expect(pressedType(ignored.container)).toMatch(/^First call/);
    await ignored.unmount();
    server.restore();
    window.history.replaceState({}, "", "/book?type=first-call");
    server = fakeServer(SLOTS, { config: TWO_TYPES });
    const given = await mount(<BookingWidget baseUrl="/api/calls" initialType="deep-dive" />);
    expect(pressedType(given.container)).toMatch(/^Deep dive/);
    await given.unmount();
  });

  it("reads the URL only: a type key's shape, or nothing", () => {
    expect(typeFromSearch("?start=2027-03-03T16%3A00%3A00.000Z&type=first-call")).toBe("first-call");
    expect(typeFromSearch("?type=%20intro_30%20")).toBe("intro_30");
    expect(typeFromSearch("?type=Deep-Dive")).toBe("Deep-Dive");
    for (const junk of ["", "?type=", "?type=-x", "?type=a%20b", "?type=a%26b", `?type=${"a".repeat(65)}`, "?start=x"]) expect(typeFromSearch(junk), junk).toBeUndefined();
    expect(typeFromSearch(`?type=${"a".repeat(64)}`)).toBe("a".repeat(64));
  });
});
