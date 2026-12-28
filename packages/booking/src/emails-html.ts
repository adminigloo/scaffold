/**
 * THE BOOKING EMAILS, DESIGNED (0.5) — one frame for every booking email, the
 * one the owner approved on 2026-12-18 for the reference site's invite: a header bar
 * in the brand's color with the logo and the name, an eyebrow and a serif
 * title, a short lead, a cream details card (When, Where or How, Who), pill
 * buttons, a sign-off from a person, and a cream footer band. A clean
 * plain-text alternative says the same words in the same order; the invitee's
 * confirmation, move and cancel carry the calendar invite as `invite.ics`.
 *
 *   const parts = bookingEmailParts(event, {
 *     baseUrl: "https://acme.com", includeManageLink: true,
 *     uidDomain: "acme.com",                       // the handlers' uidDomain: attaches invite.ics
 *     brand: { name: "Acme", nameSuffix: "Studio", logoUrl: "https://acme.com/logo.png", accent: "#df9047",
 *              signer: { name: "Ada Lovelace", short: "Ada" }, location: "Austin, Texas", siteUrl: "https://acme.com" },
 *   });
 *   if (parts.invitee) await email.send({ to: parts.invitee.to, subject: parts.invitee.subject,
 *     text: parts.invitee.text, html: parts.invitee.html, attachments: parts.invitee.attachments,
 *     fromName: parts.fromName, replyTo: parts.invitee.replyTo });
 *
 * ONE WAY ONTO A CALENDAR. When the invite is attached, the email shows no
 * "Add to Google Calendar" or .ics button: a second copy of the event, with
 * no tie to the invite, is the orphaned event a move or cancel can't reach.
 * It says the invite is attached instead. The calendar buttons appear only
 * when no invite goes with the email.
 *
 * EMAIL-CLIENT SAFE BY CONSTRUCTION. Tables for layout, every style inline,
 * 600 px wide at most; the one `<style>` block only ADDS (dark mode, phone
 * widths), so a client that strips it (Gmail's non-Google accounts, older
 * Outlook) still gets the whole light design. Buttons are table cells around
 * an anchor, with a VML roundrect for Outlook on Windows. No text lives in an
 * image; the header logo has alt="" because the name sits beside it as text.
 *
 * EVERY VALUE IS ESCAPED, AND THAT IS THE SAFETY. A visitor's name, company,
 * email, phone and notes arrive in `vars` exactly as typed and reach the
 * markup only HTML-escaped, so no value can add a tag, an attribute or a link
 * of its own; an href is only ever written from an http(s), mailto: or tel:
 * URL this module built. A web address typed into the notes is shown as the
 * text it is, and a mail client may link it the way it links any address in
 * any email: the host reads their own prospect's notes, and wants to be able
 * to open a prospect's site from them.
 */

import {
  bookingEmailTemplate,
  bookingEmailVars,
  renderBookingTemplate,
  safeEmailLink,
  type BookingEmailTemplateKey,
  type BookingEmailVars,
  type BookingEmailVarsOptions,
} from "./emails.js";
import { buildIcs } from "./ics.js";
import type { BookingEvent, DueReminder } from "./services/context.js";

// ---------------------------------------------------------------------------
// The brand
// ---------------------------------------------------------------------------

/** How an app's emails look. Every color is a hex ("#df9047" or "#fa0"). */
export interface BookingEmailBrand {
  /**
   * The name in the header, and the short name in a title ("Acme ×
   * Globex"). Default: the business's name, else the host's.
   */
  name?: string | null;
  /**
   * A second word set smaller beside the name in the header ("Studio" after
   * "Acme"). The full name, `name` + " " + `nameSuffix`, is what the
   * sign-off and the Who line say. Absent → the name alone.
   */
  nameSuffix?: string | null;
  /** An https image shown left of the name in the header (a square mark reads best). Never text in an image. */
  logoUrl?: string | null;
  /** The logo's drawn size in CSS px (default 36 x 36). Serve it at 2x or more for sharp screens. */
  logoWidth?: number;
  logoHeight?: number;
  /** The filled pill button. Default a blue that holds on light and dark. */
  accent?: string | null;
  /** Text on the filled button. Default: dark or light, whichever reads better on `accent`. */
  accentText?: string | null;
  /** The eyebrow over the title. Default: `accent`, darkened until it reads on white (4.5:1). */
  accentDark?: string | null;
  /** The header band. Default a near-black. */
  header?: string | null;
  /** The name on the header. Default: cream on a dark header, near-black on a light one. */
  headerText?: string | null;
  /** `nameSuffix` on the header. Default: a warm gold on a dark header, a muted brown on a light one. */
  headerAccent?: string | null;
  /** Behind the card. Default a light gray. */
  background?: string | null;
  /**
   * The person who signs the invitee's emails: "Talk soon, <short>" and
   * "<name>, <full brand name>" in the Who line. Default: the host's display
   * name for both.
   */
  signer?: { name?: string | null; short?: string | null } | null;
  /** The footer's place, e.g. "Austin, Texas". Plain text. */
  location?: string | null;
  /** The footer's link to the site, shown as its host name ("acme.com"). http(s) only. */
  siteUrl?: string | null;
  /** One more line in the footer, e.g. the business's address. Plain text. */
  footerNote?: string | null;
}

/** The brand with every default applied and every color checked. */
export interface ResolvedBookingEmailBrand {
  name: string;
  nameSuffix: string | null;
  /** `name` and `nameSuffix` together. */
  fullName: string;
  logoUrl: string | null;
  logoWidth: number;
  logoHeight: number;
  accent: string;
  accentText: string;
  accentDark: string;
  header: string;
  headerText: string;
  headerAccent: string;
  background: string;
  signer: { name: string; short: string } | null;
  location: string | null;
  siteUrl: string | null;
  /** `siteUrl`'s host name, no "www.": the footer's link text. */
  siteLabel: string | null;
  footerNote: string | null;
}

export class BookingEmailBrandError extends Error {
  readonly name = "BookingEmailBrandError";
  constructor(
    readonly field: keyof BookingEmailBrand,
    reason: string,
  ) {
    super(`Booking email brand: ${field} ${reason}.`);
  }
}

const DEFAULTS = {
  accent: "#2563eb",
  header: "#18181b",
  background: "#f4f4f5",
} as const;

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function hexColor(field: keyof BookingEmailBrand, value: string | null | undefined, fallback: string): string {
  if (value === undefined || value === null || value === "") return fallback;
  const trimmed = String(value).trim();
  if (!HEX.test(trimmed)) throw new BookingEmailBrandError(field, `must be a hex color like "#df9047" (got ${JSON.stringify(value)})`);
  const lower = trimmed.toLowerCase();
  return lower.length === 4 ? `#${lower[1]}${lower[1]}${lower[2]}${lower[2]}${lower[3]}${lower[3]}` : lower;
}

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG contrast ratio of two hex colors, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** The approved frame's colors (2026-12-18): warm ink on white, a cream card. */
const INK = "#2b1a12";
const LEAD = "#52300f";
const MUTED = "#6a4630";
const PANEL = "#f7ede0";
const PANEL_BORDER = "#eadccb";
const OUTLINE = "#d8c6ae";
const FOOT_LINK = "#6e300f";
const CREAM = "#f7ede0";
const GOLD = "#f4c489";

const isDark = (background: string) => contrastRatio(background, "#ffffff") >= contrastRatio(background, INK);
const readableOn = (background: string) => (isDark(background) ? "#ffffff" : INK);

/** `hex` mixed toward black until it reads on white at 4.5:1. */
function darkenForWhite(hex: string): string {
  let color = hex;
  for (let step = 1; step <= 20 && contrastRatio(color, "#ffffff") < 4.5; step++) {
    const mix = (offset: number) =>
      Math.round(parseInt(hex.slice(offset, offset + 2), 16) * (1 - step * 0.05))
        .toString(16)
        .padStart(2, "0");
    color = `#${mix(1)}${mix(3)}${mix(5)}`;
  }
  return color;
}

const plainLine = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();

/**
 * Defaults applied, colors checked (`BookingEmailBrandError` for one that
 * isn't a hex), the logo required to be https and the site http(s), every
 * name and line cut to one line. `fallbackName` is what `name` defaults to.
 */
export function resolveBookingEmailBrand(brand: BookingEmailBrand | null | undefined, fallbackName: string): ResolvedBookingEmailBrand {
  const input = brand ?? {};
  const accent = hexColor("accent", input.accent, DEFAULTS.accent);
  const header = hexColor("header", input.header, DEFAULTS.header);
  let logoUrl: string | null = null;
  if (input.logoUrl) {
    const safe = safeEmailLink(input.logoUrl);
    if (!safe || !safe.startsWith("https:")) throw new BookingEmailBrandError("logoUrl", "must be an https URL");
    logoUrl = safe;
  }
  let siteUrl: string | null = null;
  let siteLabel: string | null = null;
  if (input.siteUrl) {
    siteUrl = safeEmailLink(input.siteUrl);
    if (!siteUrl) throw new BookingEmailBrandError("siteUrl", "must be an http(s) URL");
    siteLabel = new URL(siteUrl).hostname.replace(/^www\./i, "");
  }
  const size = (field: "logoWidth" | "logoHeight", value: number | undefined) => {
    if (value === undefined) return 36;
    if (!Number.isFinite(value) || value < 16 || value > 200) throw new BookingEmailBrandError(field, "must be a number of pixels from 16 to 200");
    return Math.round(value);
  };
  const line = (value: string | null | undefined, max: number) => (value ? plainLine(value).slice(0, max) || null : null);
  const name = line(input.name, 80) || line(fallbackName, 80) || "Bookings";
  const nameSuffix = line(input.nameSuffix, 40);
  const signerName = line(input.signer?.name, 80);
  const signerShort = line(input.signer?.short, 40);
  const darkHeader = isDark(header);
  return {
    name,
    nameSuffix,
    fullName: nameSuffix ? `${name} ${nameSuffix}` : name,
    logoUrl,
    logoWidth: size("logoWidth", input.logoWidth),
    logoHeight: size("logoHeight", input.logoHeight),
    accent,
    accentText: hexColor("accentText", input.accentText, readableOn(accent)),
    accentDark: hexColor("accentDark", input.accentDark, darkenForWhite(accent)),
    header,
    headerText: hexColor("headerText", input.headerText, darkHeader ? CREAM : INK),
    headerAccent: hexColor("headerAccent", input.headerAccent, darkHeader ? GOLD : MUTED),
    background: hexColor("background", input.background, DEFAULTS.background),
    signer: signerName || signerShort ? { name: signerName ?? signerShort ?? "", short: signerShort ?? signerName ?? "" } : null,
    location: line(input.location, 120),
    siteUrl,
    siteLabel,
    footerNote: line(input.footerNote, 300),
  };
}

// ---------------------------------------------------------------------------
// The words, as a model both renderers read
// ---------------------------------------------------------------------------

interface Button {
  label: string;
  href: string;
  /** The plain text's label; default `label`. */
  textLabel?: string;
  /** The plain text's link: undefined → `href`; null → left out (a Google link too long for a text line). */
  textHref?: string | null;
}

/** A piece of a card line: plain, bold, or muted (a second zone, a short link). */
interface Span {
  text: string;
  bold?: boolean;
  muted?: boolean;
  small?: boolean;
}

interface DetailRow {
  label: string;
  lines: Span[][];
  /** The old time of a moved or canceled call. */
  struck?: boolean;
  /** mailto: or tel: for an email or phone row. */
  href?: string;
}

interface EmailModel {
  eyebrow: string;
  title: string;
  preheader: string;
  lead: string[];
  details: DetailRow[];
  /** Wider label column (the host's card has "Came from"). */
  wideLabels: boolean;
  primary: Button | null;
  secondary: Button[];
  /** A small line under the buttons. */
  note: string | null;
  signoff: { closing: string; name: string; org: string | null } | null;
  footer: { place: string | null; site: { label: string; href: string } | null; lines: string[] };
}

export interface RenderBookingEmailOptions {
  /**
   * The invite (`invite.ics`) goes with this email. The invitee's email then
   * shows no calendar buttons, only a line saying the invite is attached.
   */
  inviteAttached?: boolean;
}

const get = (vars: Record<string, string>, name: string) => vars[name] ?? "";
const real = (value: string) => (value && value !== "—" ? value : "");
const plain = (text: string): Span[] => [{ text }];

/** "meet.google.com/kyw-ufhx-yse": a link as a reader names it, no scheme, no "www.", no query. */
function shortLink(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname.replace(/^www\./i, "")}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return "";
  }
}

/** mailto: with the address's parts URL-encoded, so a stray ? or & can't fill a field of the reply. */
function mailtoHref(address: string): string | undefined {
  const at = address.lastIndexOf("@");
  if (at < 1 || at === address.length - 1) return undefined;
  return `mailto:${encodeURIComponent(address.slice(0, at))}@${encodeURIComponent(address.slice(at + 1))}`;
}

/** The When row: the date in bold, the time in the reader's zone, the other side's in muted parentheses when it differs. */
function whenRow(vars: Record<string, string>, label = "When", struck = false): DetailRow {
  const other = get(vars, "otherZoneTime");
  if (!get(vars, "whenDate")) return { label, struck, lines: [plain(get(vars, "when"))] };
  return {
    label,
    struck,
    lines: [[{ text: get(vars, "whenDate"), bold: !struck }], [{ text: get(vars, "whenTime") }, ...(other && !struck ? [{ text: ` (${other})`, muted: true }] : [])]],
  };
}

/** The model for one template key and its audience's vars. */
function emailModel(
  key: BookingEmailTemplateKey,
  vars: Record<string, string>,
  brand: ResolvedBookingEmailBrand,
  options: RenderBookingEmailOptions,
): EmailModel {
  const typeName = get(vars, "typeName");
  const hostName = get(vars, "hostName");
  const meeting = safeEmailLink(get(vars, "meetingUrl"));
  const service = get(vars, "meetingService");
  const company = real(get(vars, "inviteeCompany"));
  const inviteeName = real(get(vars, "inviteeName"));
  const day = get(vars, "whenDay") || get(vars, "shortWhen");
  const start = get(vars, "whenStart");
  const medium = get(vars, "medium");
  const where = meeting ? service || "Video call" : medium === "phone" ? "Phone call" : medium === "prospect_hosted" ? "Your meeting link" : "Video call";
  const place = brand.location;
  const site = brand.siteUrl && brand.siteLabel ? { label: brand.siteLabel, href: brand.siteUrl } : null;
  const replies = Boolean(real(get(vars, "replyNote")));

  if (key === "booking_host_notice") {
    const kind = get(vars, "eventKind") || "created";
    const canceled = kind === "cancelled";
    const eyebrows: Record<string, string> = {
      created: "New call",
      requested: "Call request",
      confirmed: "Call confirmed",
      rescheduled: "Call moved",
      cancelled: "Call canceled",
      reminder: "Call reminder",
    };
    const first = get(vars, "inviteeFirstName") || inviteeName || "Someone";
    const leads: Record<string, string> = {
      created: `${first} booked a call with you.`,
      requested: `${first} asked for a call. Confirm it in your admin.`,
      confirmed: `You confirmed the call with ${first}.`,
      rescheduled: `${first} moved their call. Delete the old time from your calendar if it's there.`,
      cancelled: `${first} canceled their call. If it's on your calendar, you can delete it.`,
      reminder: `A reminder of your call with ${first}.`,
    };
    const email = real(get(vars, "inviteeEmail"));
    const phone = real(get(vars, "inviteePhone"));
    const dial = phone.replace(/[^\d+]/g, "");
    const notes = real(get(vars, "notes"));
    const source = real(get(vars, "source"));
    const duration = get(vars, "durationMinutes");
    const how = get(vars, "howWeMeetText") || get(vars, "howWeMeet");
    const details: DetailRow[] = [
      whenRow(vars, "When", canceled),
      ...(kind === "rescheduled" && get(vars, "previousWhenText") ? [{ label: "Was", lines: [plain(get(vars, "previousWhenText"))], struck: true }] : []),
      { label: "Who", lines: [plain(inviteeName || "Someone")] },
      ...(company ? [{ label: "Company", lines: [plain(company)] }] : []),
      ...(email ? [{ label: "Email", lines: [plain(email)], ...(mailtoHref(email) ? { href: mailtoHref(email) } : {}) }] : []),
      ...(phone ? [{ label: "Phone", lines: [plain(phone)], ...(/\d{3,}/.test(dial) ? { href: `tel:${dial}` } : {}) }] : []),
      { label: "What", lines: [plain(typeName + (duration ? `, ${duration} minutes` : ""))] },
      // A canceled call needs no advice on how it would have happened.
      ...(canceled ? [] : [{ label: "How", lines: [plain(how), ...(meeting ? [[{ text: shortLink(meeting), muted: true, small: true }]] : [])] }]),
      ...(notes ? [{ label: "Notes", lines: notes.split(/\r\n|\r|\n/).map(plain) }] : []),
      ...(source ? [{ label: "Came from", lines: [plain(source)] }] : []),
    ];
    const google = safeEmailLink(get(vars, "hostGoogleCalendarUrl"));
    const admin = safeEmailLink(get(vars, "adminUrl"));
    return {
      eyebrow: eyebrows[kind] ?? "Call update",
      title: inviteeName ? `${inviteeName}${company ? `, ${company}` : ""}` : company || "Someone",
      preheader: [inviteeName || "Someone", day, start].filter(Boolean).join(" · "),
      lead: [leads[kind] ?? ""].filter(Boolean),
      details,
      wideLabels: true,
      primary: admin ? { label: "Open in admin", href: admin } : null,
      // The Google link is a button in the HTML only: at 300+ characters it
      // has no place in a plain-text line.
      secondary: !canceled && google ? [{ label: "Add to Google Calendar", href: google, textHref: null }] : [],
      note: null,
      signoff: null,
      footer: { place, site, lines: [real(get(vars, "replyNote")), brand.footerNote ?? ""].filter(Boolean) },
    };
  }

  const first = get(vars, "firstName") || "there";
  const by = get(vars, "by");
  const attached = Boolean(options.inviteAttached);
  const manage = get(vars, "manageLinked") ? safeEmailLink(get(vars, "manageUrl")) : null;
  const ics = safeEmailLink(get(vars, "icsUrl"));
  const google = safeEmailLink(get(vars, "googleCalendarUrl"));
  const googleText = safeEmailLink(get(vars, "googleCalendarTextUrl"));
  const book = safeEmailLink(get(vars, "bookUrl"));
  const title = company ? `${brand.name} × ${company}` : `Your call with ${brand.name}`;
  const signerName = brand.signer?.name || hostName;
  const signerShort = brand.signer?.short || hostName;
  const sameAsBrand = (value: string) => value === brand.fullName || value === brand.name;

  // "Ada will send you the link", not the business's name, once a person signs the email.
  const howText = get(vars, "howWeMeetText") || get(vars, "howWeMeet");
  const howLine = brand.signer && hostName && !sameAsBrand(signerShort) ? howText.split(`${hostName} will`).join(`${signerShort} will`) : howText;
  const whereRow: DetailRow = meeting
    ? { label: "Where", lines: [plain(service || "Video call"), [{ text: shortLink(meeting), muted: true, small: true }]] }
    : { label: "How", lines: [plain(howLine)] };
  const whoRow: DetailRow = {
    label: "Who",
    lines: [plain(sameAsBrand(signerName) ? brand.fullName : `${signerName}, ${brand.fullName}`), ...(inviteeName ? [plain(`${inviteeName}${company ? `, ${company}` : ""}`)] : [])],
  };
  const join: Button | null = meeting ? { label: service ? `Join with ${service}` : "Join the call", href: meeting } : null;
  const manageButton: Button | null = manage ? { label: "Reschedule or cancel", href: manage } : null;
  /** The buttons of a booked call: one way onto a calendar, never two. */
  const callButtons = (): Pick<EmailModel, "primary" | "secondary" | "note"> => {
    if (attached) {
      return {
        primary: join,
        secondary: manageButton ? [manageButton] : [],
        note: "The calendar invite is attached. Open it to add the call to Google, Apple or Outlook.",
      };
    }
    const calendar: Button[] = [
      ...(google ? [{ label: "Add to Google Calendar", href: google, textHref: googleText && googleText.length <= 200 ? googleText : null }] : []),
      ...(ics ? [{ label: "Apple or Outlook calendar", href: ics }] : []),
    ];
    const buttons = [...(join ? [join] : []), ...calendar, ...(manageButton ? [manageButton] : [])];
    return { primary: buttons[0] ?? null, secondary: buttons.slice(1), note: null };
  };
  const signoff = (closing: string): EmailModel["signoff"] => ({ closing, name: signerShort, org: sameAsBrand(signerShort) ? null : brand.fullName });
  const footer = (reply: string): EmailModel["footer"] => ({
    place,
    site,
    lines: [replies ? reply : "", brand.footerNote ?? ""].filter(Boolean),
  });
  const preheader = [day, start, where].filter(Boolean).join(" · ");
  const card = [whenRow(vars), whereRow, whoRow];

  switch (key) {
    case "booking_confirmation":
    case "booking_confirmed":
      return {
        eyebrow: key === "booking_confirmation" ? "You're on the calendar" : "You're confirmed",
        title,
        preheader,
        // The owner's approved wording (2026-12-18). With an invite attached the lead says what it is,
        // and the note under the buttons says how to add it; it never claims the call is already on a calendar.
        lead: [
          attached
            ? `Hi ${first}, here's the invite for our call${meeting ? ", with a video link" : ""}, so it's on both our calendars. Looking forward to it.`
            : `Hi ${first}, ${key === "booking_confirmation" ? "here's everything for our call." : "your call is confirmed."} Add it to your calendar below.`,
        ],
        details: card,
        wideLabels: false,
        ...callButtons(),
        signoff: signoff("Talk soon,"),
        footer: footer("Need a different time? Just reply to this email."),
      };
    case "booking_requested":
      return {
        eyebrow: "Request received",
        title,
        preheader: `Requested: ${preheader}`,
        lead: [`Hi ${first}, thanks for asking for a call. You'll hear from us as soon as it's confirmed.`],
        details: [whenRow(vars, "Asked for"), whereRow, whoRow],
        wideLabels: false,
        primary: null,
        secondary: manageButton ? [manageButton] : [],
        note: null,
        signoff: signoff("Talk soon,"),
        footer: footer("Need a different time? Just reply to this email."),
      };
    case "booking_rescheduled":
      return {
        eyebrow: "Your call moved",
        title,
        preheader: `Now ${preheader}`,
        lead: [
          (by === "host" ? `Hi ${first}, we had to move our call. Sorry for the change. The new time is below.` : `Hi ${first}, your call has moved to the new time below.`) +
            (attached ? "" : " Update your calendar below."),
        ],
        details: [
          whenRow(vars),
          ...(get(vars, "previousWhenText") ? [{ label: "Was", lines: [plain(get(vars, "previousWhenText"))], struck: true }] : []),
          whereRow,
          whoRow,
        ],
        wideLabels: false,
        ...callButtons(),
        signoff: signoff("Talk soon,"),
        footer: footer("Need a different time? Just reply to this email."),
      };
    case "booking_cancelled":
    case "booking_host_cancelled": {
      const byHost = key === "booking_host_cancelled";
      const note = real(get(vars, "cancelNote"));
      return {
        eyebrow: "Canceled",
        title,
        preheader: `Canceled: ${[day, start].filter(Boolean).join(" · ")}`,
        lead: [
          byHost ? `Hi ${first}, we had to cancel our call. Sorry for the change.` : `Hi ${first}, our call is canceled, as you asked.`,
          ...(byHost && note ? [note] : []),
          "If it's still on your calendar, you can delete it.",
        ],
        details: [whenRow(vars, "When", true), whoRow],
        wideLabels: false,
        primary: book ? { label: "Pick another time", href: book } : null,
        secondary: [],
        note: null,
        signoff: signoff("All the best,"),
        footer: footer("Questions? Just reply to this email."),
      };
    }
    case "booking_reminder":
    default:
      return {
        eyebrow: "Reminder",
        title: get(vars, "whenWeekday") ? `Your call is ${get(vars, "whenWeekday")}` : "Your call is coming up",
        preheader,
        lead: [`Hi ${first}, a quick reminder of our call. Everything you need is below.`],
        details: card,
        wideLabels: false,
        primary: join,
        secondary: manageButton ? [manageButton] : [],
        note: null,
        signoff: signoff("Talk soon,"),
        footer: footer("Need a different time? Just reply to this email."),
      };
  }
}

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

/** Every text node and attribute value: HTML-escaped. That is the whole safety (see the module doc). */
const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const SANS = "Arial,Helvetica,sans-serif";
const SERIF = "Georgia,'Times New Roman',serif";

/** A bulletproof pill: a table cell around an anchor, and a VML roundrect for Outlook on Windows. */
function buttonHtml(button: Button, filled: boolean, brand: ResolvedBookingEmailBrand): string {
  const href = escapeHtml(button.href);
  const label = escapeHtml(button.label);
  const background = filled ? brand.accent : "#ffffff";
  const color = filled ? brand.accentText : LEAD;
  const border = filled ? brand.accent : OUTLINE;
  const width = Math.max(150, Math.round(button.label.length * 9 + 52));
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="em-btn" style="border-collapse:separate;"><tr>` +
    `<td align="center" bgcolor="${background}"${filled ? "" : ' class="em-ghost"'} style="border-radius:999px;background:${background};border:1px solid ${border};">` +
    `<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${href}" style="height:46px;v-text-anchor:middle;width:${width}px;" arcsize="50%" strokecolor="${border}" fillcolor="${background}"><w:anchorlock/><center style="color:${color};font-family:Arial,sans-serif;font-size:16px;font-weight:bold;">${label}</center></v:roundrect><![endif]-->` +
    `<!--[if !mso]><!--><a href="${href}" target="_blank" rel="noopener" style="display:inline-block;padding:${filled ? "13px 26px" : "12px 20px"};font-family:${SANS};font-size:${filled ? 16 : 15}px;font-weight:bold;line-height:20px;color:${color};text-decoration:none;border-radius:999px;mso-hide:all;">${label}</a><!--<![endif]-->` +
    `</td></tr></table>`
  );
}

function spanHtml(span: Span): string {
  const text = escapeHtml(span.text);
  if (span.bold) return `<b>${text}</b>`;
  if (span.muted) return `<span class="em-muted" style="color:${MUTED};${span.small ? "font-size:14px;" : ""}">${text}</span>`;
  return text;
}

function detailsHtml(rows: DetailRow[], wide: boolean): string {
  const width = wide ? 96 : 78;
  const cells = rows
    .map((row, index) => {
      let value = row.lines.map((line) => line.map(spanHtml).join("")).join("<br>");
      if (row.href) value = `<a href="${escapeHtml(row.href)}" class="em-text" style="color:${INK};text-decoration:underline;">${value}</a>`;
      if (row.struck) value = `<span class="em-muted" style="color:${MUTED};text-decoration:line-through;">${value}</span>`;
      const pad = index === 0 ? "4px 0" : "8px 0 4px";
      return (
        `<tr><td class="em-muted" style="width:${width}px;vertical-align:top;padding:${pad};padding-right:12px;color:${MUTED};font-size:13px;text-transform:uppercase;letter-spacing:0.06em;">${escapeHtml(row.label)}</td>` +
        `<td class="em-text" style="vertical-align:top;padding:${pad};word-break:break-word;">${value}</td></tr>`
      );
    })
    .join("");
  return (
    `<tr><td class="em-pad" style="padding:18px 28px 6px;">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-box" style="background:${PANEL};border:1px solid ${PANEL_BORDER};border-radius:10px;border-collapse:separate;">` +
    `<tr><td class="em-text" style="padding:16px 18px;font-family:${SANS};font-size:15px;line-height:1.5;color:${INK};">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${cells}</table>` +
    `</td></tr></table></td></tr>`
  );
}

const DARK_CSS = (brand: ResolvedBookingEmailBrand) =>
  `.em-bg{background:#14100d !important;}` +
  `.em-card{background:#1f1915 !important;border-color:#3a2e25 !important;}` +
  `.em-text{color:#f3e9dc !important;}` +
  `.em-lead{color:#e3d2bf !important;}` +
  `.em-muted{color:#bba58f !important;}` +
  `.em-eyebrow{color:${brand.accent} !important;}` +
  `.em-box{background:#2a211b !important;border-color:#3d3128 !important;}` +
  `.em-foot{background:#2a211b !important;border-color:#3d3128 !important;color:#bba58f !important;}` +
  `.em-foot a{color:#f4c489 !important;}` +
  `.em-ghost{background:#1f1915 !important;border-color:#5b4a3c !important;}` +
  `.em-ghost a{color:#f3e9dc !important;}` +
  `.em-head{background:${brand.header} !important;}`;

/** The whole document. */
function renderHtml(model: EmailModel, brand: ResolvedBookingEmailBrand): string {
  const preheaderFill = "&#847;&zwnj;&nbsp;".repeat(60);
  // alt="": the name is text right beside the logo, so a reader hears it once.
  const logo = brand.logoUrl
    ? `<td style="vertical-align:middle;padding-right:12px;"><img src="${escapeHtml(brand.logoUrl)}" alt="" width="${brand.logoWidth}" height="${brand.logoHeight}" style="display:block;width:${brand.logoWidth}px;height:${brand.logoHeight}px;border:0;border-radius:8px;"></td>`
    : "";
  const suffix = brand.nameSuffix
    ? ` <span style="font-family:${SANS};font-size:13px;font-weight:normal;color:${brand.headerAccent};letter-spacing:0.04em;">${escapeHtml(brand.nameSuffix)}</span>`
    : "";
  const header =
    `<tr><td class="em-head em-pad" bgcolor="${brand.header}" style="background:${brand.header};padding:18px 28px;">` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${logo}` +
    `<td style="vertical-align:middle;font-family:${SERIF};font-size:20px;line-height:1.2;color:${brand.headerText};font-weight:bold;">${escapeHtml(brand.name)}${suffix}</td>` +
    `</tr></table></td></tr>`;

  const rows: string[] = [header];
  rows.push(
    `<tr><td class="em-pad" style="padding:30px 28px 8px;font-family:${SANS};color:${INK};">` +
      `<div class="em-eyebrow" style="font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:${brand.accentDark};font-weight:bold;">${escapeHtml(model.eyebrow)}</div>` +
      `<h1 class="em-text em-h1" style="margin:8px 0 0;font-family:${SERIF};font-size:28px;line-height:1.2;color:${INK};font-weight:bold;">${escapeHtml(model.title)}</h1>` +
      model.lead.map((line) => `<p class="em-lead" style="margin:12px 0 0;font-size:16px;line-height:1.55;color:${LEAD};">${escapeHtml(line)}</p>`).join("") +
      `</td></tr>`,
  );
  rows.push(detailsHtml(model.details, model.wideLabels));
  const buttons = [...(model.primary ? [{ button: model.primary, filled: true }] : []), ...model.secondary.map((button) => ({ button, filled: false }))];
  if (buttons.length || model.note) {
    // Inline blocks: side by side where they fit, one under the other where
    // they don't (and always in Outlook, which ignores inline-block).
    const cells = buttons
      .map(({ button, filled }) => `<div class="em-col" style="display:inline-block;vertical-align:top;margin:0 10px 10px 0;">${buttonHtml(button, filled, brand)}</div>`)
      .join("");
    rows.push(
      `<tr><td class="em-pad" style="padding:20px 28px 4px;">` +
        (cells ? `<div style="font-size:0;line-height:0;">${cells}</div>` : "") +
        (model.note
          ? `<p class="em-muted" style="margin:${cells ? "2px" : "0"} 0 0;font-family:${SANS};font-size:13px;line-height:1.5;color:${MUTED};">${escapeHtml(model.note)}</p>`
          : "") +
        `</td></tr>`,
    );
  }
  if (model.signoff) {
    rows.push(
      `<tr><td class="em-pad em-text" style="padding:22px 28px 26px;font-family:${SANS};font-size:16px;line-height:1.55;color:${INK};">` +
        `${escapeHtml(model.signoff.closing)}<br><b>${escapeHtml(model.signoff.name)}</b>` +
        (model.signoff.org ? `<br><span class="em-muted" style="color:${MUTED};font-size:14px;">${escapeHtml(model.signoff.org)}</span>` : "") +
        `</td></tr>`,
    );
  } else {
    rows.push(`<tr><td style="padding:0 0 22px;font-size:0;line-height:0;">&nbsp;</td></tr>`);
  }
  const placeLine = [
    ...(model.footer.place ? [escapeHtml(model.footer.place)] : []),
    ...(model.footer.site ? [`<a href="${escapeHtml(model.footer.site.href)}" style="color:${FOOT_LINK};">${escapeHtml(model.footer.site.label)}</a>`] : []),
  ].join(" · ");
  const footerLines = [...(placeLine ? [placeLine] : []), ...model.footer.lines.map(escapeHtml)];
  if (footerLines.length) {
    rows.push(
      `<tr><td class="em-foot em-pad" style="background:${PANEL};padding:14px 28px;font-family:${SANS};font-size:12px;line-height:1.5;color:${MUTED};border-top:1px solid ${PANEL_BORDER};">` +
        footerLines.join("<br>") +
        `</td></tr>`,
    );
  }

  return (
    `<!DOCTYPE html>\n` +
    `<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">\n` +
    `<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n` +
    `<meta http-equiv="X-UA-Compatible" content="IE=edge">\n<meta name="x-apple-disable-message-reformatting">\n` +
    `<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">\n` +
    `<meta name="color-scheme" content="light dark">\n<meta name="supported-color-schemes" content="light dark">\n` +
    `<title>${escapeHtml(model.title)}</title>\n` +
    `<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->\n` +
    `<style>\n` +
    `:root{color-scheme:light dark;supported-color-schemes:light dark;}\n` +
    `body,table,td,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}\n` +
    `table,td{mso-table-lspace:0pt;mso-table-rspace:0pt;}\n` +
    `img{-ms-interpolation-mode:bicubic;}\n` +
    `a[x-apple-data-detectors]{color:inherit !important;text-decoration:none !important;}\n` +
    `@media (max-width:480px){.em-pad{padding-left:20px !important;padding-right:20px !important;}.em-h1{font-size:24px !important;}` +
    `.em-col{display:block !important;margin-right:0 !important;}` +
    `.em-btn{width:100% !important;}.em-btn a{display:block !important;text-align:center !important;}}\n` +
    `@media (prefers-color-scheme:dark){${DARK_CSS(brand)}}\n` +
    // Outlook.com's dark mode rewrites colors and marks what it rewrote.
    `[data-ogsc] .em-text{color:#f3e9dc !important;}[data-ogsc] .em-lead{color:#e3d2bf !important;}[data-ogsc] .em-muted{color:#bba58f !important;}` +
    `[data-ogsb] .em-bg{background:#14100d !important;}[data-ogsb] .em-card{background:#1f1915 !important;}[data-ogsb] .em-box{background:#2a211b !important;}[data-ogsb] .em-foot{background:#2a211b !important;}\n` +
    `</style>\n</head>\n` +
    `<body class="em-bg" style="margin:0;padding:0;width:100%;background:${brand.background};">\n` +
    `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;color:transparent;mso-hide:all;">${escapeHtml(model.preheader)}${preheaderFill}</div>\n` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-bg" bgcolor="${brand.background}" style="background:${brand.background};">\n` +
    `<tr><td align="center" style="padding:24px 12px;">\n` +
    `<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" align="center"><tr><td><![endif]-->\n` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-card" bgcolor="#ffffff" style="max-width:600px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid ${PANEL_BORDER};border-collapse:separate;">\n` +
    rows.join("\n") +
    `\n</table>\n<!--[if mso]></td></tr></table><![endif]-->\n</td></tr>\n</table>\n</body>\n</html>\n`
  );
}

// ---------------------------------------------------------------------------
// Plain text
// ---------------------------------------------------------------------------

const TEXT_WIDTH = 76;

/** Word-wrap one line; a word longer than the width (a URL) stays whole on its own line, a non-URL one is cut. */
function wrap(line: string, indent = ""): string[] {
  if (line.length <= TEXT_WIDTH) return [line];
  const out: string[] = [];
  let current = "";
  for (const word of line.split(/ +/)) {
    const pieces = /^https?:\/\//.test(word) ? [word] : (word.match(new RegExp(`.{1,${TEXT_WIDTH - indent.length}}`, "gu")) ?? [word]);
    for (const piece of pieces) {
      if (!current) current = piece;
      else if (current.length + 1 + piece.length <= TEXT_WIDTH) current += ` ${piece}`;
      else {
        out.push(current);
        current = indent + piece;
      }
    }
  }
  if (current) out.push(current);
  return out;
}

/** The same words in the same order: eyebrow, title, lead, card, buttons (each link on its own line), note, sign-off, footer. */
function renderText(model: EmailModel): string {
  const blocks: string[][] = [];
  blocks.push([model.eyebrow, model.title]);
  for (const line of model.lead) blocks.push(wrap(line));
  const labelWidth = Math.max(...model.details.map((row) => row.label.length)) + 2;
  blocks.push(
    model.details.flatMap((row) => {
      const pad = " ".repeat(labelWidth);
      const lines = row.lines.map((line) => line.map((span) => span.text).join(""));
      if (row.label === "Notes") return [`${row.label}:`, ...lines.flatMap((line) => wrap(`  ${line}`, "  "))];
      return lines.flatMap((line, index) => wrap(`${index === 0 ? `${row.label}:`.padEnd(labelWidth) : pad}${line}`, pad));
    }),
  );
  for (const button of [...(model.primary ? [model.primary] : []), ...model.secondary]) {
    const href = button.textHref === undefined ? button.href : button.textHref;
    if (href) blocks.push([`${button.textLabel ?? button.label}:`, href]);
  }
  if (model.note) blocks.push(wrap(model.note));
  if (model.signoff) blocks.push([model.signoff.closing, model.signoff.name, ...(model.signoff.org ? [model.signoff.org] : [])]);
  const place = [model.footer.place, model.footer.site?.label].filter(Boolean).join(" · ");
  const footer = [...(place ? [place] : []), ...model.footer.lines.flatMap((line) => wrap(line))];
  if (footer.length) blocks.push(["--", ...footer]);
  return blocks
    .map((block) => block.join("\n"))
    .join("\n\n")
    .replace(/[ \t]+$/gm, "");
}

// ---------------------------------------------------------------------------
// The public API
// ---------------------------------------------------------------------------

/**
 * One designed email: `html` and its plain-text alternative `text`, from a
 * template key and the vars `bookingEmailVars` built for that key's audience
 * (`mail.invitee` for every invitee key, `mail.host` for
 * `booking_host_notice`). The subject stays `renderBookingTemplate`'s.
 * `inviteAttached: true` when `invite.ics` goes with it (`bookingEmailParts`
 * sets it): the calendar buttons then give way to one line about the invite.
 * Throws `BookingEmailBrandError` for a brand color that isn't a hex.
 */
export function renderBookingEmailHtml(
  key: BookingEmailTemplateKey,
  vars: Record<string, string>,
  brand?: BookingEmailBrand | null,
  options: RenderBookingEmailOptions = {},
): { html: string; text: string } {
  const resolved = resolveBookingEmailBrand(brand, vars["businessName"] || vars["hostName"] || "");
  const model = emailModel(key, vars, resolved, options);
  return { html: renderHtml(model, resolved), text: renderText(model) };
}

/** A file for `@adminigloo/email`'s `send({ attachments })`: base64 content. */
export interface BookingEmailAttachment {
  filename: string;
  /** Base64. */
  content: string;
  contentType: string;
}

export interface BookingInviteOptions {
  /** The handlers' `uidDomain`. It MUST be the same, or the attached event and a downloaded .ics are two events. */
  uidDomain: string;
  /** ORGANIZER's address: where a calendar's reply goes. The business's reply-to; default the host's email. */
  organizerEmail?: string | null;
  /** ORGANIZER's name. Default the host's display name. */
  organizerName?: string | null;
  /** The manage page, written into the event's description. Only for a message sent now (the module doc in emails.ts). */
  manageUrl?: string | null;
  /** DTSTAMP; default the wall clock. */
  now?: Date;
  /** PRODID's product segment. */
  productName?: string;
}

export interface BookingInvite {
  method: "REQUEST" | "CANCEL";
  ics: string;
  attachment: BookingEmailAttachment;
}

function base64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/**
 * THE CALENDAR INVITE ATTACHED TO THE INVITEE'S EMAIL (0.5): METHOD:REQUEST
 * when a call is booked, confirmed or moved, METHOD:CANCEL when it is
 * canceled; null for an event that gets none (a request not yet confirmed, a
 * reminder, a booking with no email).
 *
 * WHY REQUEST, NOT PUBLISH. A move must update and a cancel must remove the
 * event the invitee already has. iTIP (RFC 5546) gives that pair: a REQUEST
 * is an event to add, a later REQUEST with the same UID and a higher SEQUENCE
 * replaces it, and a CANCEL with that UID removes it. PUBLISH is "import a
 * copy", with no promise that a later file touches the copy.
 *
 * NOT YET VERIFIED IN REAL CLIENTS. What Gmail/Google Calendar, Apple Mail and
 * Outlook (desktop and web) actually do with this file, sent as an ordinary
 * attachment (multipart/mixed, not an inline text/calendar part), has not
 * been tried: whether each adds it, offers it, or ignores it, and whether a
 * move updates and a cancel removes the event there. Outlook desktop in
 * particular may want the calendar part inline before it treats the message
 * as a meeting request. A real book, move and cancel sent to each client
 * settles it; until then, treat the update-and-remove behavior as the design,
 * not a fact.
 *
 * The cost of REQUEST is the RSVP: a client may send "Accepted: …" to the
 * ORGANIZER. That is why ORGANIZER is the business's reply-to address (a
 * mailbox a person reads, the same one the email's Reply goes to), never a
 * no-reply or the platform's. ATTENDEE carries PARTSTAT=NEEDS-ACTION and
 * RSVP=TRUE (0.5.1), the form Google Calendar's own invites use for a guest
 * (0.5.0's ACCEPTED/RSVP=FALSE got "Unable to load event" in Gmail on
 * 2026-12-18), and the Yes a client sends goes to the business's own inbox.
 *
 * UID is the booking's (`${bookingId}@${uidDomain}`), the same one the
 * manage page's .ics download carries; so is ORGANIZER when the handlers get
 * the same address as `calendarOrganizer` (createBookingHandlers). SEQUENCE
 * is the booking's, which every move and cancel raises by one.
 */
export function bookingInviteIcs(event: BookingEvent | DueReminder, options: BookingInviteOptions): BookingInvite | null {
  const b = event.booking;
  if (!b.inviteeEmail) return null;
  let method: "REQUEST" | "CANCEL";
  switch (event.event) {
    case "booking.created":
    case "booking.rescheduled":
      if (b.status !== "confirmed") return null;
      method = "REQUEST";
      break;
    case "booking.confirmed":
      method = "REQUEST";
      break;
    case "booking.cancelled":
      method = "CANCEL";
      break;
    default:
      return null;
  }
  const organizerEmail = options.organizerEmail?.trim() || event.host.email;
  const ics = buildIcs({
    booking: {
      id: b.id,
      startUtc: b.start,
      endUtc: b.end,
      sequence: b.sequence,
      medium: b.medium ?? "video",
      inviteeName: b.inviteeName ?? "",
      inviteeEmail: b.inviteeEmail,
    },
    host: event.host,
    type: { name: event.type.name },
    method,
    uidDomain: options.uidDomain,
    ...(options.manageUrl ? { manageUrl: options.manageUrl } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.productName ? { productName: options.productName } : {}),
    audience: "invitee",
    organizer: { name: options.organizerName?.trim() || event.host.displayName, email: organizerEmail },
    invite: true,
  });
  return {
    method,
    ics,
    attachment: { filename: "invite.ics", content: base64Utf8(ics), contentType: `text/calendar; method=${method}; charset=UTF-8` },
  };
}

export interface BookingEmailPartsOptions extends BookingEmailVarsOptions {
  /** How the emails look; defaults throughout when absent. */
  brand?: BookingEmailBrand | null;
  /**
   * The handlers' `uidDomain`. Given → the invitee's confirmation, confirmed,
   * moved and canceled emails carry `invite.ics` (see `bookingInviteIcs`).
   * Absent → no attachment.
   */
  uidDomain?: string | null;
  /** DTSTAMP of the invite; default the wall clock. */
  now?: Date;
  /** PRODID's product segment of the invite. */
  productName?: string;
}

/** One email, ready for `send`. */
export interface BookingEmailPart {
  key: BookingEmailTemplateKey;
  to: string;
  replyTo: string | null;
  subject: string;
  text: string;
  html: string;
  attachments: BookingEmailAttachment[];
}

export interface BookingEmailParts {
  /** The From's display name: the business's, else the host's. */
  fromName: string;
  invitee: BookingEmailPart | null;
  host: BookingEmailPart | null;
  /** What they were built from, for an app that also logs or queues the plain templates. */
  vars: BookingEmailVars;
}

/**
 * EVERY EMAIL ONE EVENT CALLS FOR, DESIGNED (0.5): subject (the text
 * template's), HTML, plain text and attachments, for each side that gets one.
 * An app opts in by calling this instead of renderBookingTemplate; the text
 * templates, bookingEmailVars and renderBookingTemplate are unchanged.
 *
 * The manage-link rule holds: `includeManageLink: false` (a queued reminder)
 * leaves the manage page out of the HTML, the text and the invite alike.
 */
export function bookingEmailParts(event: BookingEvent | DueReminder, options: BookingEmailPartsOptions): BookingEmailParts {
  const vars = bookingEmailVars(event, options);
  const invite =
    options.uidDomain && vars.templateFor.invitee
      ? bookingInviteIcs(event, {
          uidDomain: options.uidDomain,
          organizerEmail: vars.replyTo.invitee,
          organizerName: vars.fromName,
          manageUrl: vars.invitee["manageLinked"] ? (vars.invitee["manageUrl"] ?? null) : null,
          ...(options.now ? { now: options.now } : {}),
          ...(options.productName ? { productName: options.productName } : {}),
        })
      : null;
  const build = (
    key: BookingEmailTemplateKey | null,
    to: string | null,
    fill: Record<string, string>,
    replyTo: string | null,
    attachments: BookingEmailAttachment[],
  ): BookingEmailPart | null => {
    if (!key || !to) return null;
    const { subject } = renderBookingTemplate(bookingEmailTemplate(key), fill);
    const { html, text } = renderBookingEmailHtml(key, fill, options.brand, { inviteAttached: attachments.length > 0 });
    return { key, to, replyTo, subject, text, html, attachments };
  };
  return {
    fromName: vars.fromName,
    invitee: build(vars.templateFor.invitee, vars.to.invitee, vars.invitee, vars.replyTo.invitee, invite ? [invite.attachment] : []),
    host: build(vars.templateFor.host, vars.to.host, vars.host, vars.replyTo.host, []),
    vars,
  };
}
