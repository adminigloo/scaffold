import { describe, expect, it } from "vitest";
import {
  BookingEmailBrandError,
  bookingEmailParts,
  bookingInviteIcs,
  renderBookingEmailHtml,
  resolveBookingEmailBrand,
} from "../emails-html.js";
import {
  bookingEmailTemplate,
  bookingEmailTemplates,
  bookingEmailVars,
  renderBookingTemplate,
  type BookingEmailTemplateKey,
} from "../emails.js";
import { parseIcsCalendar, parseIcsComponents } from "../ical.js";
import type { AdminBooking, BookingEvent, DueReminder, EventHost } from "../services/context.js";

const TOKEN = "tok_abcdefghijklmnopqrstuvwxyz0123456789ABCD";
const NOW = new Date("2026-12-18T17:00:00Z");

const booking: AdminBooking = {
  id: "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b",
  tenantId: "acme",
  typeId: "type-1",
  typeKey: "first-call",
  typeName: "First call",
  hostId: "host-1",
  hostDisplayName: "Dallin",
  status: "confirmed",
  start: new Date("2027-01-08T18:00:00Z"),
  end: new Date("2027-01-08T18:30:00Z"),
  hostTimezone: "America/Denver",
  inviteeTimezone: "America/Los_Angeles",
  inviteeName: "Stuart Faught",
  inviteeEmail: "stuart@example.com",
  inviteePhone: "+1 801 555 0134",
  inviteeCompany: "MiniHorse",
  notes: "Hey Dallin, looking forward to finding a way to team up!\n\nTalk soon👊🏼",
  medium: "video",
  source: "home page",
  sequence: 0,
  cancelledAt: null,
  cancelledBy: null,
  cancelReason: null,
  outcome: null,
  createdAt: new Date("2026-12-18T12:00:00Z"),
  updatedAt: new Date("2026-12-18T12:00:00Z"),
};

const host: EventHost = {
  displayName: "Dallin",
  email: "dallin@acme.test",
  timezone: "America/Denver",
  meetingLink: "https://meet.google.com/abc-defg-hij",
  phone: null,
  inviteMailbox: null,
};

const type = { id: "type-1", key: "first-call", name: "First call", durationMinutes: 30 };
const base = { tenantId: "acme", booking, host, type };
const created: BookingEvent = { ...base, event: "booking.created", manageToken: TOKEN };
const moved: BookingEvent = {
  ...base,
  booking: { ...booking, start: new Date("2027-01-09T18:00:00Z"), end: new Date("2027-01-09T18:30:00Z"), sequence: 1 },
  event: "booking.rescheduled",
  previousStart: booking.start,
  manageToken: TOKEN,
};
const cancelled: BookingEvent = {
  ...base,
  booking: { ...booking, status: "cancelled", sequence: 2, cancelledBy: "invitee" },
  event: "booking.cancelled",
  by: "invitee",
};
const hostCancelled: BookingEvent = {
  ...base,
  booking: { ...booking, status: "cancelled", sequence: 1, cancelledBy: "host", cancelReason: "Out sick, sorry!" },
  event: "booking.cancelled",
  by: "host",
};
const requested: BookingEvent = { ...base, booking: { ...booking, status: "requested" }, event: "booking.created", manageToken: TOKEN };
const confirmed: BookingEvent = { ...base, event: "booking.confirmed" };
const reminder: DueReminder = { ...base, event: "booking.reminder" };

const OPTIONS = {
  baseUrl: "https://acme.test",
  includeManageLink: true,
  businessName: "Acme Studio",
  replyTo: "hello@acme.test",
  uidDomain: "acme.test",
  now: NOW,
} as const;

const BRAND = { name: "Acme Studio", logoUrl: "https://acme.test/icon.png", accent: "#df9047", accentText: "#2a1a10", header: "#1d3a2b" };

/** What a reader sees: no head, no tags, no attribute values, entities decoded. */
function visibleText(html: string): string {
  return html
    .replace(/<head>[\s\S]*?<\/head>/, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&zwnj;|&#847;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

const anchors = (html: string) => [...html.matchAll(/<a href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => ({ href: m[1] ?? "", label: m[2] ?? "" }));
const buttons = (html: string) => anchors(html).filter((a) => !a.href.startsWith("mailto:") && !a.href.startsWith("tel:")).map((a) => a.label);

/** Every invitee key with the event that produces it, plus the host notice for each host-facing event. */
const CASES: { name: string; event: BookingEvent | DueReminder; side: "invitee" | "host"; key: BookingEmailTemplateKey }[] = [
  { name: "confirmation", event: created, side: "invitee", key: "booking_confirmation" },
  { name: "requested", event: requested, side: "invitee", key: "booking_requested" },
  { name: "confirmed", event: confirmed, side: "invitee", key: "booking_confirmed" },
  { name: "moved", event: moved, side: "invitee", key: "booking_rescheduled" },
  { name: "canceled", event: cancelled, side: "invitee", key: "booking_cancelled" },
  { name: "host canceled", event: hostCancelled, side: "invitee", key: "booking_host_cancelled" },
  { name: "reminder", event: reminder, side: "invitee", key: "booking_reminder" },
  { name: "host: new call", event: created, side: "host", key: "booking_host_notice" },
  { name: "host: request", event: requested, side: "host", key: "booking_host_notice" },
  { name: "host: moved", event: moved, side: "host", key: "booking_host_notice" },
  { name: "host: canceled", event: cancelled, side: "host", key: "booking_host_notice" },
];

const partFor = (c: (typeof CASES)[number], options: Parameters<typeof bookingEmailParts>[1] = { ...OPTIONS, brand: BRAND }) => {
  const parts = bookingEmailParts(c.event, { ...options, includeManageLink: c.event.event !== "booking.reminder" });
  const part = parts[c.side];
  if (!part) throw new Error(`${c.name}: no ${c.side} email`);
  return part;
};

describe("bookingEmailParts: every key, both audiences", () => {
  it("covers every template key", () => {
    expect(new Set(CASES.map((c) => c.key))).toEqual(new Set(bookingEmailTemplates.map((t) => t.key)));
  });

  for (const c of CASES) {
    describe(c.name, () => {
      const part = partFor(c);

      it("is the key the event calls for, with the text template's subject", () => {
        expect(part.key).toBe(c.key);
        const vars = bookingEmailVars(c.event, { ...OPTIONS, includeManageLink: c.event.event !== "booking.reminder" });
        expect(part.subject).toBe(renderBookingTemplate(bookingEmailTemplate(c.key), c.side === "host" ? vars.host : vars.invitee).subject);
      });

      it("shows no raw URL anywhere a reader can see", () => {
        expect(visibleText(part.html)).not.toMatch(/https?:\/\//i);
        expect(visibleText(part.html)).not.toMatch(/www\./i);
      });

      it("is a whole, client-safe document under 100 KB", () => {
        expect(part.html.startsWith("<!DOCTYPE html>")).toBe(true);
        expect(part.html).toContain('<meta name="color-scheme" content="light dark">');
        expect(part.html).toContain("max-width:600px");
        expect(part.html).toMatch(/<div style="display:none;[^"]*">[^<]+/); // the preheader
        expect(new TextEncoder().encode(part.html).length).toBeLessThan(100 * 1024);
        expect(part.html).not.toMatch(/<script|onerror=|javascript:/i);
      });

      it("every link is http(s), mailto or tel, and every button has its VML twin", () => {
        for (const { href } of anchors(part.html)) expect(href).toMatch(/^(https?:|mailto:|tel:)/);
        const vml = part.html.match(/<v:roundrect /g)?.length ?? 0;
        expect(vml).toBe(buttons(part.html).length);
      });

      it("has a plain-text alternative with no line over 200 characters", () => {
        expect(part.text.length).toBeGreaterThan(50);
        for (const line of part.text.split("\n")) expect(line.length).toBeLessThanOrEqual(200);
        expect(part.text).not.toMatch(/<[a-z]/i);
      });
    });
  }
});

describe("the buttons each email has", () => {
  const labels = (name: string) => buttons(partFor(CASES.find((c) => c.name === name)!).html);

  it("confirmation: Join (primary, first), both calendars, reschedule", () => {
    expect(labels("confirmation")).toEqual(["Join the call", "Add to Google Calendar", "Apple / Outlook (.ics)", "Reschedule or cancel"]);
  });

  it("confirmation with no meeting link: Google is the filled button", () => {
    const part = bookingEmailParts({ ...created, host: { ...host, meetingLink: null } }, { ...OPTIONS, brand: BRAND }).invitee!;
    expect(buttons(part.html)).toEqual(["Add to Google Calendar", "Apple / Outlook (.ics)", "Reschedule or cancel"]);
    expect(part.html).toMatch(/bgcolor="#df9047"[^>]*>\s*<!--\[if mso\]><v:roundrect[^>]*>.*?Add to Google Calendar/s);
    expect(part.text).toContain("will send you the link before the call");
  });

  it("phone call: no Join button, the number in How we meet", () => {
    const part = bookingEmailParts({ ...created, booking: { ...booking, medium: "phone" } }, { ...OPTIONS, brand: BRAND }).invitee!;
    expect(buttons(part.html)).not.toContain("Join the call");
    expect(visibleText(part.html)).toContain("will call you at +1 801 555 0134");
  });

  it("moved: Join, calendars, reschedule; the old time struck", () => {
    const part = partFor(CASES.find((c) => c.name === "moved")!);
    expect(buttons(part.html)).toEqual(["Join the call", "Add to Google Calendar", "Apple / Outlook (.ics)", "Reschedule or cancel"]);
    expect(part.html).toContain("text-decoration:line-through");
    expect(visibleText(part.html)).toContain("Your call moved");
  });

  it("canceled: only Pick another time", () => {
    expect(labels("canceled")).toEqual(["Pick another time"]);
    expect(labels("host canceled")).toEqual(["Pick another time"]);
    expect(visibleText(partFor(CASES.find((c) => c.name === "host canceled")!).html)).toContain("Out sick, sorry!");
  });

  it("requested: reschedule only", () => {
    expect(labels("requested")).toEqual(["Reschedule or cancel"]);
  });

  it("reminder: Join only — a queued reminder carries no manage link", () => {
    const part = partFor(CASES.find((c) => c.name === "reminder")!);
    expect(buttons(part.html)).toEqual(["Join the call"]);
    expect(part.html).not.toContain(TOKEN);
    expect(part.text).not.toContain(TOKEN);
    expect(visibleText(part.html)).toMatch(/Reminder: your call is Friday at 10:00\sAM PST/);
    expect(part.attachments).toEqual([]);
  });

  it("host: Join, Google, admin; canceled: admin only", () => {
    expect(labels("host: new call")).toEqual(["Join the call", "Add to Google Calendar", "Open in admin"]);
    expect(labels("host: canceled")).toEqual(["Open in admin"]);
    expect(labels("host: moved")).toEqual(["Join the call", "Add the new time to Google Calendar", "Open in admin"]);
  });

  it("titles per kind", () => {
    const title = (name: string) => /<h1[^>]*>([^<]*)<\/h1>/.exec(partFor(CASES.find((c) => c.name === name)!).html)?.[1];
    expect(title("confirmation")).toBe("You&#39;re booked");
    expect(title("confirmed")).toBe("You&#39;re confirmed");
    expect(title("moved")).toBe("Your call moved");
    expect(title("canceled")).toBe("Your call is canceled");
    expect(title("host: new call")).toBe("New call booked");
    expect(title("host: request")).toBe("New call request");
    expect(title("host: moved")).toBe("Call moved");
    expect(title("host: canceled")).toBe("Call canceled");
  });

  it("names the zone once, in the reader's own zone", () => {
    const invitee = visibleText(partFor(CASES[0]!).html);
    expect(invitee).toContain("Friday, January 8, 2027");
    expect(invitee).toMatch(/10:00\s–\s10:30\sAM Pacific Standard Time/);
    expect(invitee).not.toContain("America/Los_Angeles");
    const hostSide = visibleText(partFor(CASES.find((c) => c.name === "host: new call")!).html);
    expect(hostSide).toMatch(/11:00\s–\s11:30\sAM Mountain Standard Time/);
  });

  it("the plain text: links on their own lines, .ics and manage before the short Google link", () => {
    const text = partFor(CASES[0]!).text;
    const lines = text.split("\n");
    const at = (prefix: string) => lines.findIndex((line) => line.startsWith(prefix));
    expect(lines[at("Join the call:") + 1]).toBe("https://meet.google.com/abc-defg-hij");
    expect(lines[at("Apple Calendar, Outlook and others (.ics):") + 1]).toBe(`https://acme.test/api/booking/v1/manage/${TOKEN}/ics`);
    expect(lines[at("Reschedule or cancel (your private link):") + 1]).toBe(`https://acme.test/book/manage/${TOKEN}`);
    const google = at("Or add it to Google Calendar:");
    expect(google).toBeGreaterThan(at("Reschedule or cancel (your private link):"));
    expect(lines[google + 1]).toMatch(/^https:\/\/calendar\.google\.com\/calendar\/render\?/);
    expect(lines[google + 1]!.length).toBeLessThan(200);
    expect(text).toContain("Reply to this email to reach Acme Studio.");
  });
});

describe("a visitor's words are escaped, everywhere", () => {
  const hostile = [
    "<script>alert(1)</script>",
    '"><img src=x onerror=1>',
    "Robert'); DROP TABLE--",
    "see https://evil.example/login and www.evil.example",
  ];

  for (const value of hostile) {
    it(`name, company and notes: ${JSON.stringify(value)}`, () => {
      const event: BookingEvent = {
        ...created,
        booking: { ...booking, inviteeName: value, inviteeCompany: value, notes: `${value}\nsecond line`, source: value },
      };
      const parts = bookingEmailParts(event, { ...OPTIONS, brand: BRAND });
      for (const part of [parts.invitee!, parts.host!]) {
        expect(part.html).not.toContain("<script>");
        expect(part.html).not.toMatch(/<img src=x/);
        expect(part.html).not.toMatch(/onerror=1(?!&)/);
        expect(visibleText(part.html)).not.toMatch(/https?:\/\//);
        // Only the logo is an image.
        expect(part.html.match(/<img /g)?.length).toBe(1);
      }
      if (value.startsWith("<script>")) expect(parts.host!.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    });
  }

  it("notes keep their line breaks, and emoji", () => {
    const html = partFor(CASES.find((c) => c.name === "host: new call")!).html;
    expect(html).toContain("looking forward to finding a way to team up!<br><br>Talk soon👊🏼");
  });

  it("a 1,000-character note: wrapped in the text, under 100 KB in the HTML", () => {
    const notes = `${"word ".repeat(150)}${"x".repeat(250)}`;
    const part = bookingEmailParts({ ...created, booking: { ...booking, notes } }, { ...OPTIONS, brand: BRAND }).host!;
    for (const line of part.text.split("\n")) expect(line.length).toBeLessThanOrEqual(200);
    expect(new TextEncoder().encode(part.html).length).toBeLessThan(100 * 1024);
    expect(part.html).toContain("x".repeat(250));
  });

  it("an email and a phone become mailto: and tel: links, escaped", () => {
    const html = partFor(CASES.find((c) => c.name === "host: new call")!).html;
    expect(html).toContain('href="mailto:stuart@example.com"');
    expect(html).toContain('href="tel:+18015550134"');
  });

  it("a meeting link that isn't http(s) is never a button", () => {
    const part = bookingEmailParts({ ...created, host: { ...host, meetingLink: "javascript:alert(1)" } }, { ...OPTIONS, brand: BRAND }).invitee!;
    expect(buttons(part.html)).not.toContain("Join the call");
    expect(part.html).not.toContain("javascript:");
  });
});

describe("the brand", () => {
  it("validates hex colors", () => {
    for (const bad of ["red", "#12", "#1234567", "df9047", "#gggggg", "url(x)", "#fff;background:url(x)"]) {
      expect(() => resolveBookingEmailBrand({ accent: bad }, "Acme")).toThrow(BookingEmailBrandError);
      expect(() => renderBookingEmailHtml("booking_confirmation", {}, { header: bad })).toThrow(BookingEmailBrandError);
    }
    expect(resolveBookingEmailBrand({ accent: "#FA0" }, "Acme").accent).toBe("#ffaa00");
  });

  it("needs an https logo", () => {
    expect(() => resolveBookingEmailBrand({ logoUrl: "http://acme.test/logo.png" }, "Acme")).toThrow(BookingEmailBrandError);
    expect(() => resolveBookingEmailBrand({ logoUrl: "javascript:alert(1)" }, "Acme")).toThrow(BookingEmailBrandError);
  });

  it("has sensible defaults when an app passes none, and picks readable text", () => {
    const resolved = resolveBookingEmailBrand(undefined, "Acme Studio");
    expect(resolved.name).toBe("Acme Studio");
    expect(resolved.accentText).toBe("#ffffff");
    expect(resolveBookingEmailBrand({ accent: "#f8d9a3" }, "x").accentText).toBe("#111111");
    const part = bookingEmailParts(created, OPTIONS).invitee!;
    expect(part.html).toContain("Acme Studio");
    expect(part.html).not.toContain("<img ");
  });

  it("the logo has alt text and a size; the name is always text beside it", () => {
    const html = partFor(CASES[0]!).html;
    expect(html).toMatch(/<img src="https:\/\/acme\.test\/icon\.png" alt="Acme Studio" width="40" height="40"/);
    expect(visibleText(html)).toContain("Acme Studio");
  });
});

describe("the calendar invite", () => {
  const ics = (event: BookingEvent | DueReminder) => bookingInviteIcs(event, { uidDomain: "acme.test", organizerEmail: "hello@acme.test", organizerName: "Acme Studio", now: NOW });
  const field = (text: string, name: string) => new RegExp(`^${name}[;:](.*)$`, "m").exec(text.replace(/\r\n /g, ""))?.[1];

  it("REQUEST for book and move, CANCEL for cancel: same UID, SEQUENCE rising", () => {
    const book = ics(created)!;
    const move = ics(moved)!;
    const cancel = ics(cancelled)!;
    expect([book.method, move.method, cancel.method]).toEqual(["REQUEST", "REQUEST", "CANCEL"]);
    expect(field(book.ics, "METHOD")).toBe("REQUEST");
    expect(field(cancel.ics, "METHOD")).toBe("CANCEL");
    expect(field(cancel.ics, "STATUS")).toBe("CANCELLED");
    const uid = field(book.ics, "UID");
    expect(uid).toBe(`${booking.id}@acme.test`);
    expect(field(move.ics, "UID")).toBe(uid);
    expect(field(cancel.ics, "UID")).toBe(uid);
    const seq = [book, move, cancel].map((invite) => Number(field(invite.ics, "SEQUENCE")));
    expect(seq).toEqual([0, 1, 2]);
  });

  it("parses, with DTSTART and DTEND in UTC", () => {
    const invite = ics(moved)!;
    expect(field(invite.ics, "DTSTART")).toBe("20270109T180000Z");
    expect(field(invite.ics, "DTEND")).toBe("20270109T183000Z");
    const [calendar] = parseIcsComponents(invite.ics);
    expect(calendar?.name).toBe("VCALENDAR");
    expect(calendar?.components.map((c) => c.name)).toEqual(["VEVENT"]);
    const parsed = parseIcsCalendar(invite.ics);
    expect(parsed.events).toHaveLength(1);
    expect(parsed.events[0]?.uid).toBe(`${booking.id}@acme.test`);
    expect(parsed.events[0]?.start).toEqual({ date: "2027-01-09", seconds: 18 * 3600, frame: { kind: "zone", zone: "UTC" } });
    expect(parsed.events[0]?.end).toEqual({ date: "2027-01-09", seconds: 18.5 * 3600, frame: { kind: "zone", zone: "UTC" } });
    expect(invite.ics.split("\r\n").every((line) => new TextEncoder().encode(line).length <= 75)).toBe(true);
  });

  it("ORGANIZER is the business's reply-to; ATTENDEE the invitee, accepted, no RSVP", () => {
    const text = ics(created)!.ics.replace(/\r\n /g, "");
    expect(text).toContain("ORGANIZER;CN=Acme Studio:mailto:hello@acme.test");
    expect(text).toContain("ATTENDEE;CN=Stuart Faught;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=FALSE:mailto:stuart@example.com");
    const cancelText = ics(cancelled)!.ics.replace(/\r\n /g, "");
    expect(cancelText).toContain(";RSVP=FALSE:mailto:stuart@example.com");
    expect(cancelText).not.toContain("PARTSTAT");
  });

  it("none for a request, a reminder, or a booking with no email", () => {
    expect(ics(requested)).toBeNull();
    expect(ics(reminder)).toBeNull();
    expect(ics({ ...created, booking: { ...booking, inviteeEmail: null } })).toBeNull();
    expect(ics(confirmed)?.method).toBe("REQUEST");
  });

  it("is attached as invite.ics to the invitee's confirmation, move and cancel, never the host's", () => {
    for (const event of [created, moved, cancelled, hostCancelled, confirmed]) {
      const parts = bookingEmailParts(event, OPTIONS);
      expect(parts.invitee?.attachments).toHaveLength(1);
      const file = parts.invitee!.attachments[0]!;
      expect(file.filename).toBe("invite.ics");
      expect(file.contentType).toMatch(/^text\/calendar; method=(REQUEST|CANCEL); charset=UTF-8$/);
      const decoded = new TextDecoder().decode(Uint8Array.from(atob(file.content), (c) => c.charCodeAt(0)));
      expect(decoded.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
      expect(parts.host?.attachments ?? []).toEqual([]);
    }
  });

  it("no uidDomain → no attachment (an app that hasn't opted in)", () => {
    const { uidDomain: _omit, ...rest } = OPTIONS;
    expect(bookingEmailParts(created, rest).invitee?.attachments).toEqual([]);
  });

  it("an address can't start a property of its own", () => {
    const invite = bookingInviteIcs(
      { ...created, booking: { ...booking, inviteeEmail: "a@b.com\r\nATTENDEE:mailto:evil@x.com" } },
      { uidDomain: "acme.test", now: NOW },
    )!;
    expect(invite.ics.match(/^ATTENDEE/gm)).toHaveLength(1);
  });
});

describe("the text templates are untouched", () => {
  it("renderBookingTemplate still renders the confirmation as before", () => {
    const vars = bookingEmailVars(created, OPTIONS);
    const { body } = renderBookingTemplate(bookingEmailTemplate("booking_confirmation"), vars.invitee);
    expect(body).toContain("You're booked for a 30-minute First call with Dallin.");
    expect(body).toContain("Google Calendar: https://calendar.google.com/");
  });
});
