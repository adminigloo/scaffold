import { describe, expect, it } from "vitest";
import {
  BookingEmailBrandError,
  bookingEmailParts,
  bookingInviteIcs,
  contrastRatio,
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
  hostDisplayName: "Morgan",
  status: "confirmed",
  start: new Date("2027-01-08T18:00:00Z"),
  end: new Date("2027-01-08T18:30:00Z"),
  hostTimezone: "America/Denver",
  inviteeTimezone: "America/Los_Angeles",
  inviteeName: "Grace Hopper",
  inviteeEmail: "grace@example.com",
  inviteePhone: "+1 801 555 0134",
  inviteeCompany: "Globex",
  notes: "Hey Morgan, looking forward to finding a way to team up!\n\nTalk soon👊🏼",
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
  displayName: "Morgan",
  email: "morgan@acme.test",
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
const buttons = (html: string) => [...html.matchAll(/<a href="([^"]*)" target="_blank"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => m[2] ?? "");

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

/** The approved frame (the reference site's invite, 2026-12-18), as a brand. */
const APPROVED = {
  name: "Initech",
  nameSuffix: "Software",
  logoUrl: "https://initech.example/icon-192.png",
  accent: "#ff8e3c",
  accentText: "#2b1a12",
  accentDark: "#b5562a",
  header: "#2b1a12",
  background: "#f4f1ec",
  signer: { name: "Morgan Lee", short: "Morgan" },
  location: "Austin, Texas",
  siteUrl: "https://initech.example",
};
const approvedPart = (event: BookingEvent | DueReminder, side: "invitee" | "host" = "invitee", options: Partial<Parameters<typeof bookingEmailParts>[1]> = {}) => {
  const part = bookingEmailParts(event, { ...OPTIONS, includeManageLink: event.event !== "booking.reminder", brand: APPROVED, ...options })[side];
  if (!part) throw new Error(`no ${side} email`);
  return part;
};
const eyebrowOf = (html: string) => /<div class="em-eyebrow" style="([^"]*)">([^<]*)<\/div>/.exec(html);
const titleOf = (html: string) => /<h1[^>]*>([^<]*)<\/h1>/.exec(html)?.[1]?.replace(/&#39;/g, "'");
/** The card's label column, in order. */
const cardLabels = (html: string) => [...html.matchAll(/<td class="em-muted" style="width:\d+px;[^"]*">([^<]*)<\/td>/g)].map((m) => m[1]);

describe("the approved design", () => {
  const html = approvedPart(created).html;

  it("a header bar in the brand's color, the logo 36 x 36 with alt=\"\", the name split serif and sans", () => {
    expect(html).toMatch(/<td class="em-head em-pad" bgcolor="#2b1a12" style="background:#2b1a12;padding:18px 28px;">/);
    expect(html).toContain('<img src="https://initech.example/icon-192.png" alt="" width="36" height="36"');
    expect(html).toMatch(/font-family:Georgia,'Times New Roman',serif;font-size:20px;[^"]*color:#f7ede0;font-weight:bold;">Initech <span style="[^"]*color:#f4c489;[^"]*">Software<\/span>/);
  });

  it("an eyebrow in the accent-dark, then a serif H1", () => {
    const eyebrow = eyebrowOf(html);
    expect(eyebrow?.[2]).toBe("You&#39;re on the calendar");
    expect(eyebrow?.[1]).toContain("text-transform:uppercase");
    expect(eyebrow?.[1]).toContain("letter-spacing:0.12em");
    expect(eyebrow?.[1]).toContain("color:#b5562a");
    expect(html).toMatch(/<h1 [^>]*font-family:Georgia[^>]*>Initech × Globex<\/h1>/);
  });

  it("H1: brand × company when the invitee gave one, else Your call with the brand", () => {
    expect(titleOf(html)).toBe("Initech × Globex");
    const noCompany = approvedPart({ ...created, booking: { ...booking, inviteeCompany: null } }).html;
    expect(titleOf(noCompany)).toBe("Your call with Initech");
    expect(visibleText(noCompany)).toContain("Grace Hopper");
    expect(visibleText(noCompany)).not.toContain("Grace Hopper,");
  });

  it("the lead says the invite is attached, in the lead color", () => {
    expect(html).toContain(`<p class="em-lead" style="margin:12px 0 0;font-size:16px;line-height:1.55;color:#52300f;">Hi Grace, here&#39;s the invite for our call, with a video link, so it&#39;s on both our calendars. Looking forward to it.</p>`);
    const { uidDomain: _omit, ...noInvite } = OPTIONS;
    const without = bookingEmailParts(created, { ...noInvite, brand: APPROVED }).invitee!;
    expect(visibleText(without.html)).toContain("Hi Grace, here's everything for our call. Add it to your calendar below.");
  });

  it("the card: cream, bordered, radius 10, WHEN / WHERE / WHO in the muted label color", () => {
    expect(html).toContain('class="em-box" style="background:#f7ede0;border:1px solid #eadccb;border-radius:10px;');
    expect(cardLabels(html)).toEqual(["When", "Where", "Who"]);
    expect(html).toMatch(/<td class="em-muted" style="width:78px;vertical-align:top;padding:4px 0;padding-right:12px;color:#6a4630;font-size:13px;text-transform:uppercase;letter-spacing:0.06em;">When<\/td>/);
    const text = visibleText(html).replace(/\s+/g, " ");
    expect(text).toContain("Friday, January 8, 2027 10:00 – 10:30 AM Pacific (11:00 AM Mountain)");
    expect(html).toContain("<b>Friday, January 8, 2027</b>");
    expect(text).toContain("Google Meet meet.google.com/abc-defg-hij");
    expect(text).toContain("Morgan Lee, Initech Software Grace Hopper, Globex");
  });

  it("no meeting link: the How line in place of Where", () => {
    const part = approvedPart({ ...created, host: { ...host, meetingLink: null } });
    expect(cardLabels(part.html)).toEqual(["When", "How", "Who"]);
    expect(visibleText(part.html)).toContain("will send you the link before the call");
  });

  it("the same zone on both sides: no second time in parentheses", () => {
    const part = approvedPart({ ...created, booking: { ...booking, inviteeTimezone: "America/Denver" } });
    expect(visibleText(part.html).replace(/\s+/g, " ")).toContain("11:00 – 11:30 AM Mountain Where");
    expect(visibleText(part.html)).not.toMatch(/\(\d+:\d+\sAM/);
  });

  it("a pill primary in the accent with dark text, a pill outline secondary", () => {
    expect(html).toMatch(/<td align="center" bgcolor="#ff8e3c" style="border-radius:999px;background:#ff8e3c;border:1px solid #ff8e3c;">/);
    expect(html).toMatch(/<a href="https:\/\/meet\.google\.com\/abc-defg-hij"[^>]*color:#2b1a12;[^>]*border-radius:999px;[^>]*>Join with Google Meet<\/a>/);
    expect(html).toMatch(/class="em-ghost" style="border-radius:999px;background:#ffffff;border:1px solid #d8c6ae;">/);
    expect(html).toMatch(/color:#52300f;[^>]*>Reschedule or cancel<\/a>/);
  });

  it("with the invite attached: no calendar buttons, the attached-invite line instead", () => {
    expect(buttons(html)).toEqual(["Join with Google Meet", "Reschedule or cancel"]);
    expect(html).not.toContain("calendar.google.com");
    expect(html).not.toContain("/ics");
    expect(visibleText(html)).toContain("The calendar invite is attached. Open it to add the call to Google, Apple or Outlook.");
  });

  it("the sign-off: Talk soon, the signer's first name in bold, the brand muted", () => {
    expect(html).toContain('Talk soon,<br><b>Morgan</b><br><span class="em-muted" style="color:#6a4630;font-size:14px;">Initech Software</span>');
  });

  it("the footer: a cream band, place · site, the reply line; the brand name not repeated", () => {
    const footer = /<td class="em-foot em-pad" style="([^"]*)">([\s\S]*?)<\/td>/.exec(html);
    expect(footer?.[1]).toContain("background:#f7ede0");
    expect(footer?.[2]).toBe(
      'Austin, Texas · <a href="https://initech.example/" style="color:#6e300f;">initech.example</a><br>Need a different time? Just reply to this email.',
    );
    expect(footer?.[2]).not.toContain("Initech Software");
    // The full name: once in the Who line, once in the sign-off. The header shows the short one.
    expect(visibleText(html).match(/Initech Software/g)).toHaveLength(2);
  });

  it("a hidden preheader: day · time · where", () => {
    expect(html).toMatch(/<div style="display:none;[^"]*">Friday, January 8 · 10:00\sAM Pacific · Google Meet/);
  });

  it("the plain text: the same words in the same order", () => {
    const text = approvedPart(created).text;
    const order = [
      "You're on the calendar",
      "Initech × Globex",
      "Hi Grace, here's the invite for our call",
      "When:",
      "Friday, January 8, 2027",
      "10:00 – 10:30 AM Pacific (11:00 AM Mountain)",
      "Where:",
      "Google Meet",
      "meet.google.com/abc-defg-hij",
      "Who:",
      "Morgan Lee, Initech Software",
      "Grace Hopper, Globex",
      "Join with Google Meet:\nhttps://meet.google.com/abc-defg-hij",
      `Reschedule or cancel:\nhttps://acme.test/book/manage/${TOKEN}`,
      "The calendar invite is attached. Open it to add the call to Google, Apple or\nOutlook.",
      "Talk soon,\nMorgan\nInitech Software",
      "--\nAustin, Texas · initech.example\nNeed a different time? Just reply to this email.",
    ];
    let at = -1;
    for (const piece of order) {
      const next = text.replace(/[\u2009\u202f]/g, " ").indexOf(piece, at + 1);
      expect(next, piece).toBeGreaterThan(at);
      at = next;
    }
    expect(text).not.toContain("calendar.google.com");
  });

  it("a brand with no suffix, signer, place or site: the name alone, signed by the host", () => {
    const part = bookingEmailParts(created, { ...OPTIONS, brand: BRAND }).invitee!;
    expect(part.html).not.toContain("letter-spacing:0.04em");
    expect(part.html).toContain("Talk soon,<br><b>Morgan</b><br>");
    expect(visibleText(part.html).replace(/\s+/g, " ")).toContain("Morgan, Acme Studio Grace Hopper, Globex");
    expect(/<td class="em-foot em-pad"[^>]*>([\s\S]*?)<\/td>/.exec(part.html)?.[1]).toBe("Need a different time? Just reply to this email.");
  });
});

describe("each email's eyebrow, title and buttons", () => {
  const labels = (name: string) => buttons(partFor(CASES.find((c) => c.name === name)!).html);
  const eyebrow = (name: string) => eyebrowOf(partFor(CASES.find((c) => c.name === name)!).html)?.[2]?.replace(/&#39;/g, "'");
  const title = (name: string) => titleOf(partFor(CASES.find((c) => c.name === name)!).html);

  it("eyebrows and titles per kind", () => {
    expect([eyebrow("confirmation"), title("confirmation")]).toEqual(["You're on the calendar", "Acme Studio × Globex"]);
    expect([eyebrow("confirmed"), title("confirmed")]).toEqual(["You're confirmed", "Acme Studio × Globex"]);
    expect([eyebrow("requested"), title("requested")]).toEqual(["Request received", "Acme Studio × Globex"]);
    expect([eyebrow("moved"), title("moved")]).toEqual(["Your call moved", "Acme Studio × Globex"]);
    expect([eyebrow("canceled"), title("canceled")]).toEqual(["Canceled", "Acme Studio × Globex"]);
    expect([eyebrow("host canceled"), title("host canceled")]).toEqual(["Canceled", "Acme Studio × Globex"]);
    expect([eyebrow("reminder"), title("reminder")]).toEqual(["Reminder", "Your call is Friday"]);
    expect([eyebrow("host: new call"), title("host: new call")]).toEqual(["New call", "Grace Hopper, Globex"]);
    expect([eyebrow("host: request"), title("host: request")]).toEqual(["Call request", "Grace Hopper, Globex"]);
    expect([eyebrow("host: moved"), title("host: moved")]).toEqual(["Call moved", "Grace Hopper, Globex"]);
    expect([eyebrow("host: canceled"), title("host: canceled")]).toEqual(["Call canceled", "Grace Hopper, Globex"]);
  });

  it("confirmation and moved with the invite attached: Join, reschedule; no calendar buttons", () => {
    expect(labels("confirmation")).toEqual(["Join with Google Meet", "Reschedule or cancel"]);
    expect(labels("confirmed")).toEqual(["Join with Google Meet"]); // a host confirmation carries no manage link
    expect(labels("moved")).toEqual(["Join with Google Meet", "Reschedule or cancel"]);
    for (const name of ["confirmation", "confirmed", "moved"]) {
      const part = partFor(CASES.find((c) => c.name === name)!);
      expect(part.attachments).toHaveLength(1);
      expect(part.html).not.toMatch(/Add to Google Calendar|Apple or Outlook calendar|\.ics\)/);
      expect(part.text).not.toMatch(/Add to Google Calendar|Apple or Outlook calendar/);
    }
  });

  it("no invite attached (no uidDomain): Join, Google, Apple or Outlook, reschedule", () => {
    const { uidDomain: _omit, ...noInvite } = OPTIONS;
    const part = bookingEmailParts(created, { ...noInvite, brand: BRAND }).invitee!;
    expect(part.attachments).toEqual([]);
    expect(buttons(part.html)).toEqual(["Join with Google Meet", "Add to Google Calendar", "Apple or Outlook calendar", "Reschedule or cancel"]);
    expect(visibleText(part.html)).not.toContain("invite is attached");
    const lines = part.text.split("\n");
    expect(lines[lines.indexOf("Apple or Outlook calendar:") + 1]).toBe(`https://acme.test/api/booking/v1/manage/${TOKEN}/ics`);
    expect(lines[lines.indexOf("Add to Google Calendar:") + 1]).toMatch(/^https:\/\/calendar\.google\.com\/calendar\/render\?/);
    expect(lines[lines.indexOf("Add to Google Calendar:") + 1]!.length).toBeLessThan(200);
  });

  it("no invite and no meeting link: Google is the filled button", () => {
    const { uidDomain: _omit, ...noInvite } = OPTIONS;
    const part = bookingEmailParts({ ...created, host: { ...host, meetingLink: null } }, { ...noInvite, brand: BRAND }).invitee!;
    expect(buttons(part.html)).toEqual(["Add to Google Calendar", "Apple or Outlook calendar", "Reschedule or cancel"]);
    expect(part.html).toMatch(/bgcolor="#df9047"[^>]*>\s*<!--\[if mso\]><v:roundrect[^>]*>.*?Add to Google Calendar/s);
  });

  it("a meeting service the package doesn't name: Join the call", () => {
    const part = bookingEmailParts({ ...created, host: { ...host, meetingLink: "https://meet.example.com/morgan" } }, { ...OPTIONS, brand: BRAND }).invitee!;
    expect(buttons(part.html)[0]).toBe("Join the call");
    expect(visibleText(part.html)).toContain("Video call");
  });

  it("phone call: no Join button, the number in How", () => {
    const part = bookingEmailParts({ ...created, booking: { ...booking, medium: "phone" } }, { ...OPTIONS, brand: BRAND }).invitee!;
    expect(buttons(part.html)).toEqual(["Reschedule or cancel"]);
    expect(visibleText(part.html)).toContain("will call you at +1 801 555 0134");
  });

  it("moved: the old time once, struck, in a Was row", () => {
    const part = partFor(CASES.find((c) => c.name === "moved")!);
    expect(cardLabels(part.html)).toEqual(["When", "Was", "Where", "Who"]);
    expect(part.html).toContain("text-decoration:line-through");
    expect(visibleText(part.html).match(/January 8/g)).toHaveLength(1);
    expect(visibleText(part.html)).toContain("Hi Grace, your call has moved to the new time below.");
    expect(visibleText(part.html)).toContain("The calendar invite is attached.");
  });

  it("canceled: Pick another time only; the time struck; no Where", () => {
    expect(labels("canceled")).toEqual(["Pick another time"]);
    expect(labels("host canceled")).toEqual(["Pick another time"]);
    const part = partFor(CASES.find((c) => c.name === "host canceled")!);
    expect(cardLabels(part.html)).toEqual(["When", "Who"]);
    expect(visibleText(part.html)).toContain("Out sick, sorry!");
    expect(visibleText(part.html)).toContain("we had to cancel our call");
    expect(part.html).toContain("Questions? Just reply to this email.");
  });

  it("requested: reschedule only, no invite", () => {
    expect(labels("requested")).toEqual(["Reschedule or cancel"]);
    expect(partFor(CASES.find((c) => c.name === "requested")!).attachments).toEqual([]);
  });

  it("reminder: Join only, a short title, no manage link", () => {
    const part = partFor(CASES.find((c) => c.name === "reminder")!);
    expect(buttons(part.html)).toEqual(["Join with Google Meet"]);
    expect(part.html).not.toContain(TOKEN);
    expect(part.text).not.toContain(TOKEN);
    expect(part.attachments).toEqual([]);
  });

  it("host: Open in admin first, Google second; canceled: admin only", () => {
    expect(labels("host: new call")).toEqual(["Open in admin", "Add to Google Calendar"]);
    expect(labels("host: moved")).toEqual(["Open in admin", "Add to Google Calendar"]);
    expect(labels("host: canceled")).toEqual(["Open in admin"]);
    expect(partFor(CASES.find((c) => c.name === "host: new call")!).html).toMatch(/bgcolor="#df9047"[^>]*>\s*<!--\[if mso\]><v:roundrect[^>]*>.*?Open in admin/s);
  });

  it("host card: When, Who, Company, Email, Phone, then What, How, Notes, Came from", () => {
    const html = partFor(CASES.find((c) => c.name === "host: new call")!).html;
    expect(cardLabels(html)).toEqual(["When", "Who", "Company", "Email", "Phone", "What", "How", "Notes", "Came from"]);
    expect(visibleText(html)).toContain("Grace booked a call with you.");
    expect(visibleText(html)).not.toMatch(/\(Globex\)|\(First call\)/);
    expect(visibleText(html).replace(/\s+/g, " ")).toContain("11:00 – 11:30 AM Mountain (10:00 AM Pacific)");
  });

  it("host canceled: no How advice; host moved: the old time once, in a struck Was row", () => {
    const canceled = partFor(CASES.find((c) => c.name === "host: canceled")!);
    expect(cardLabels(canceled.html)).toEqual(["When", "Who", "Company", "Email", "Phone", "What", "Notes", "Came from"]);
    expect(visibleText(canceled.html)).not.toMatch(/send them one|meeting link/);
    const moved = partFor(CASES.find((c) => c.name === "host: moved")!);
    expect(cardLabels(moved.html)).toEqual(["When", "Was", "Who", "Company", "Email", "Phone", "What", "How", "Notes", "Came from"]);
    expect(visibleText(moved.html).match(/January 8/g)).toHaveLength(1);
    expect(visibleText(moved.html)).toContain("Grace moved their call.");
  });

  it("names each zone in words, the reader's first", () => {
    const invitee = visibleText(partFor(CASES[0]!).html);
    expect(invitee).toMatch(/10:00\s–\s10:30\sAM Pacific/);
    expect(invitee).not.toContain("America/Los_Angeles");
    expect(invitee).not.toContain("Standard Time");
  });
});

describe("a visitor's words are escaped, everywhere", () => {
  const hostile = [
    "<script>alert(1)</script>",
    '"><img src=x onerror=1>',
    "Robert'); DROP TABLE--",
    "see https://evil.com/login and www.evil.com",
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
        // A typed address is text, never an href this module wrote.
        for (const { href } of anchors(part.html)) if (/^https?:/.test(href)) expect(new URL(href).hostname).not.toContain("evil.com");
        // Only the logo is an image.
        expect(part.html.match(/<img /g)?.length).toBe(1);
      }
      if (value.startsWith("<script>")) expect(parts.host!.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    });
  }

  it("a typed link stays as typed: escaped, no zero-width space, so the host can open a prospect's site", () => {
    const notes = "Our site is https://globex.example and www.globex.example/about";
    const part = bookingEmailParts({ ...created, booking: { ...booking, notes } }, { ...OPTIONS, brand: BRAND }).host!;
    expect(part.html).toContain("Our site is https://globex.example and www.globex.example/about");
    for (const p of Object.values(bookingEmailParts({ ...created, booking: { ...booking, notes } }, { ...OPTIONS, brand: BRAND }))) {
      if (p && typeof p === "object" && "html" in p) {
        expect(p.html).not.toContain("​");
        expect(p.text).not.toContain("​");
      }
    }
  });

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

  it("an email and a phone become mailto: and tel: links; the address's parts URL-encoded", () => {
    const html = partFor(CASES.find((c) => c.name === "host: new call")!).html;
    expect(html).toContain('href="mailto:grace@example.com"');
    expect(html).toContain('href="tel:+18015550134"');
    const odd = bookingEmailParts({ ...created, booking: { ...booking, inviteeEmail: "a&b?bcc=x@evil.com" } }, { ...OPTIONS, brand: BRAND }).host!;
    expect(odd.html).toContain('href="mailto:a%26b%3Fbcc%3Dx@evil.com"');
  });

  it("a meeting link that isn't http(s) is never a button", () => {
    const part = bookingEmailParts({ ...created, host: { ...host, meetingLink: "javascript:alert(1)" } }, { ...OPTIONS, brand: BRAND }).invitee!;
    expect(buttons(part.html).some((label) => label.startsWith("Join"))).toBe(false);
    expect(part.html).not.toContain("javascript:");
  });
});

describe("the brand", () => {
  it("validates hex colors", () => {
    for (const bad of ["red", "#12", "#1234567", "df9047", "#gggggg", "url(x)", "#fff;background:url(x)"]) {
      expect(() => resolveBookingEmailBrand({ accent: bad }, "Acme")).toThrow(BookingEmailBrandError);
      expect(() => resolveBookingEmailBrand({ accentDark: bad }, "Acme")).toThrow(BookingEmailBrandError);
      expect(() => renderBookingEmailHtml("booking_confirmation", {}, { header: bad })).toThrow(BookingEmailBrandError);
    }
    expect(resolveBookingEmailBrand({ accent: "#FA0" }, "Acme").accent).toBe("#ffaa00");
  });

  it("needs an https logo and an http(s) site", () => {
    expect(() => resolveBookingEmailBrand({ logoUrl: "http://acme.test/logo.png" }, "Acme")).toThrow(BookingEmailBrandError);
    expect(() => resolveBookingEmailBrand({ logoUrl: "javascript:alert(1)" }, "Acme")).toThrow(BookingEmailBrandError);
    expect(() => resolveBookingEmailBrand({ siteUrl: "javascript:alert(1)" }, "Acme")).toThrow(BookingEmailBrandError);
    expect(resolveBookingEmailBrand({ siteUrl: "https://www.acme.com/" }, "Acme").siteLabel).toBe("acme.com");
  });

  it("has sensible defaults when an app passes none, and picks readable text", () => {
    const resolved = resolveBookingEmailBrand(undefined, "Acme Studio");
    expect(resolved.name).toBe("Acme Studio");
    expect(resolved.fullName).toBe("Acme Studio");
    expect(resolved.accentText).toBe("#ffffff");
    expect(resolved.headerText).toBe("#f7ede0");
    expect(resolved.signer).toBeNull();
    expect(resolveBookingEmailBrand({ accent: "#f8d9a3" }, "x").accentText).toBe("#2b1a12");
    // The eyebrow is the accent darkened until it reads on white.
    const light = resolveBookingEmailBrand({ accent: "#ff8e3c" }, "x").accentDark;
    expect(contrastRatio(light, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    const part = bookingEmailParts(created, OPTIONS).invitee!;
    expect(part.html).toContain("Acme Studio");
    expect(part.html).not.toContain("<img ");
  });

  it("the name split: name + suffix is the full name; the short name heads the title", () => {
    const resolved = resolveBookingEmailBrand(APPROVED, "ignored");
    expect([resolved.name, resolved.nameSuffix, resolved.fullName]).toEqual(["Initech", "Software", "Initech Software"]);
    expect(resolved.signer).toEqual({ name: "Morgan Lee", short: "Morgan" });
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

  it("ORGANIZER is the business's reply-to; ATTENDEE the invitee, asked to reply (the form Gmail treats as an invite)", () => {
    const text = ics(created)!.ics.replace(/\r\n /g, "");
    expect(text).toContain("ORGANIZER;CN=Acme Studio:mailto:hello@acme.test");
    expect(text).toContain("ATTENDEE;CN=Grace Hopper;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:grace@example.com");
    expect(text).not.toContain("PARTSTAT=ACCEPTED");
    const cancelText = ics(cancelled)!.ics.replace(/\r\n /g, "");
    expect(cancelText).toContain(";RSVP=FALSE:mailto:grace@example.com");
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

  it("a manage URL with a line break can't start a property either", () => {
    const invite = bookingInviteIcs(created, { uidDomain: "acme.test", now: NOW, manageUrl: "https://acme.test/m/abc\r\nATTENDEE:mailto:evil@x.com" })!;
    const text = invite.ics.replace(/\r\n /g, "");
    expect(text.match(/^ATTENDEE/gm)).toHaveLength(1);
    expect(text).toMatch(/^URL:https:\/\/acme\.test\/m\/abcATTENDEE:mailto:evil@x\.com\r?$/m);
    expect(bookingInviteIcs(created, { uidDomain: "acme.test", now: NOW, manageUrl: "javascript:alert(1)" })!.ics).not.toMatch(/^URL:|javascript/m);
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
    expect(body).toContain("You're booked for a 30-minute First call with Morgan.");
    expect(body).toContain("Google Calendar: https://calendar.google.com/");
  });
});
