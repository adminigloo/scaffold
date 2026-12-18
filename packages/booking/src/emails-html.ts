/**
 * THE BOOKING EMAILS, DESIGNED (0.5) — the same words as the plain-text
 * templates in emails.ts, as an email an inbox renders well: a header with
 * the business's name (and logo), a title line, a details card, real
 * buttons, a short footer; a clean plain-text alternative beside it; and, for
 * the invitee's confirmation, move and cancel, the calendar invite attached.
 *
 *   const parts = bookingEmailParts(event, {
 *     baseUrl: "https://acme.com", includeManageLink: true,
 *     uidDomain: "acme.com",                       // the handlers' uidDomain: attaches invite.ics
 *     brand: { name: "Acme", logoUrl: "https://acme.com/logo.png", accent: "#df9047" },
 *   });
 *   if (parts.invitee) await email.send({ to: parts.invitee.to, subject: parts.invitee.subject,
 *     text: parts.invitee.text, html: parts.invitee.html, attachments: parts.invitee.attachments,
 *     fromName: parts.fromName, replyTo: parts.invitee.replyTo });
 *
 * EMAIL-CLIENT SAFE BY CONSTRUCTION. Tables for layout, every style inline,
 * 600 px wide at most; the one `<style>` block only ADDS (dark mode, phone
 * widths), so a client that strips it (Gmail's non-Google accounts, older
 * Outlook) still gets the whole light design. Buttons are table cells around
 * an anchor, with a VML roundrect for Outlook on Windows. No text lives in an
 * image; the logo has alt text and a width and height.
 *
 * NO RAW URL IS VISIBLE in the HTML: every link is a button or a labelled
 * anchor. A link a visitor typed into their notes is shown, escaped, with a
 * zero-width space after its scheme, so no client turns a stranger's text
 * into a one-click link in the host's inbox.
 *
 * EVERY VALUE IS ESCAPED. A visitor's name, company, email, phone and notes
 * arrive in `vars` exactly as typed; nothing reaches the markup unescaped,
 * and an href is only ever an http(s), mailto: or tel: URL.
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
  /** The name in the header and the footer. Default: the business's name, else the host's. */
  name?: string | null;
  /** An https image shown left of the name in the header (a square mark reads best). Never text in an image. */
  logoUrl?: string | null;
  /** The logo's drawn size in CSS px (default 40 x 40). Serve it at 2x or more for sharp screens. */
  logoWidth?: number;
  logoHeight?: number;
  /** The filled button. Default a blue that holds on light and dark. */
  accent?: string | null;
  /** Text on the filled button. Default: black or white, whichever reads better on `accent`. */
  accentText?: string | null;
  /** The header band. Default a near-black. */
  header?: string | null;
  /** Text on the header. Default: black or white, whichever reads better on `header`. */
  headerText?: string | null;
  /** Behind the card. Default a light gray. */
  background?: string | null;
  /** One more line in the footer, e.g. the business's address. Plain text. */
  footerNote?: string | null;
}

/** The brand with every default applied and every color checked. */
export interface ResolvedBookingEmailBrand {
  name: string;
  logoUrl: string | null;
  logoWidth: number;
  logoHeight: number;
  accent: string;
  accentText: string;
  header: string;
  headerText: string;
  background: string;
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

const readableOn = (background: string) => (contrastRatio(background, "#ffffff") >= contrastRatio(background, "#111111") ? "#ffffff" : "#111111");

const plainLine = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();

/**
 * Defaults applied, colors checked (`BookingEmailBrandError` for one that
 * isn't a hex), the logo required to be https, the name and footer note cut
 * to one line. `fallbackName` is what `name` defaults to.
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
  const size = (field: "logoWidth" | "logoHeight", value: number | undefined) => {
    if (value === undefined) return 40;
    if (!Number.isFinite(value) || value < 16 || value > 200) throw new BookingEmailBrandError(field, "must be a number of pixels from 16 to 200");
    return Math.round(value);
  };
  return {
    name: plainLine(input.name ?? "").slice(0, 80) || plainLine(fallbackName).slice(0, 80) || "Bookings",
    logoUrl,
    logoWidth: size("logoWidth", input.logoWidth),
    logoHeight: size("logoHeight", input.logoHeight),
    accent,
    accentText: hexColor("accentText", input.accentText, readableOn(accent)),
    header,
    headerText: hexColor("headerText", input.headerText, readableOn(header)),
    background: hexColor("background", input.background, DEFAULTS.background),
    footerNote: input.footerNote ? plainLine(input.footerNote).slice(0, 300) || null : null,
  };
}

// ---------------------------------------------------------------------------
// The words, as a model both renderers read
// ---------------------------------------------------------------------------

interface Button {
  label: string;
  href: string;
}

interface DetailRow {
  label: string;
  lines: string[];
  /** A visitor's own words: line breaks kept, links defanged. */
  visitor?: boolean;
  /** The old time of a moved or canceled call. */
  struck?: boolean;
  /** mailto: or tel: for an email or phone row. */
  href?: string;
}

interface EmailModel {
  title: string;
  preheader: string;
  greeting: string | null;
  intro: string[];
  details: DetailRow[];
  primary: Button | null;
  /** A labelled group under the primary button, e.g. the two calendar buttons. */
  group: { label: string | null; buttons: Button[]; textLabels: string[] } | null;
  /** A short line and a button under a rule: "Need to move it or cancel?" */
  follow: { text: string; button: Button | null; textLabel: string } | null;
  /** The last link in the plain text: the short Google link. */
  textTail: { label: string; href: string } | null;
  closing: string[];
  footer: string[];
}

const get = (vars: Record<string, string>, name: string) => vars[name] ?? "";
const real = (value: string) => value && value !== "—" ? value : "";

/** The model for one template key and its audience's vars. */
function emailModel(key: BookingEmailTemplateKey, vars: Record<string, string>, brand: ResolvedBookingEmailBrand): EmailModel {
  const typeName = get(vars, "typeName");
  const hostName = get(vars, "hostName");
  const whenLines = get(vars, "whenDate") ? [get(vars, "whenDate"), get(vars, "whenTime")] : [get(vars, "when")];
  const whenOneLine = whenLines.filter(Boolean).join(", ");
  const meeting = safeEmailLink(get(vars, "meetingUrl"));
  const footer = [real(get(vars, "replyNote"))].filter(Boolean);
  if (brand.footerNote) footer.push(brand.footerNote);

  if (key === "booking_host_notice") {
    const kind = get(vars, "eventKind") || "created";
    const cancelled = kind === "cancelled";
    const titles: Record<string, string> = {
      created: "New call booked",
      requested: "New call request",
      confirmed: "Call confirmed",
      rescheduled: "Call moved",
      cancelled: "Call canceled",
      reminder: "Call reminder",
    };
    const email = real(get(vars, "inviteeEmail"));
    const phone = real(get(vars, "inviteePhone"));
    const details: DetailRow[] = [
      { label: cancelled ? "Was set for" : kind === "rescheduled" ? "New time" : "When", lines: whenLines, struck: cancelled },
      ...(kind === "rescheduled" && get(vars, "previousWhenText") ? [{ label: "Was", lines: [get(vars, "previousWhenText")], struck: true }] : []),
      { label: "What", lines: [typeName + (get(vars, "durationMinutes") ? `, ${get(vars, "durationMinutes")} minutes` : "")] },
      { label: "How", lines: [get(vars, "howWeMeetText") || get(vars, "howWeMeet")] },
      { label: "Who", lines: [real(get(vars, "inviteeName")) || "Someone"], visitor: true },
    ];
    const company = real(get(vars, "inviteeCompany"));
    if (company) details.push({ label: "Company", lines: [company], visitor: true });
    if (email) details.push({ label: "Email", lines: [email], visitor: true, href: `mailto:${email}` });
    const dial = phone.replace(/[^\d+]/g, "");
    if (phone) details.push({ label: "Phone", lines: [phone], visitor: true, ...(/\d{3,}/.test(dial) ? { href: `tel:${dial}` } : {}) });
    const notes = real(get(vars, "notes"));
    if (notes) details.push({ label: "Notes", lines: notes.split(/\r\n|\r|\n/), visitor: true });
    const source = real(get(vars, "source"));
    if (source) details.push({ label: "Came from", lines: [source], visitor: true });

    const google = safeEmailLink(get(vars, "hostGoogleCalendarUrl"));
    const admin = safeEmailLink(get(vars, "adminUrl"));
    const groupButtons: Button[] = [];
    const textLabels: string[] = [];
    if (!cancelled && google) {
      groupButtons.push({ label: kind === "rescheduled" ? "Add the new time to Google Calendar" : "Add to Google Calendar", href: google });
      textLabels.push("");
    }
    if (admin) {
      groupButtons.push({ label: "Open in admin", href: admin });
      textLabels.push("Open in admin");
    }
    return {
      title: titles[kind] ?? "Call update",
      preheader: `${real(get(vars, "inviteeName")) || "Someone"} · ${get(vars, "shortWhen")} · ${typeName}`,
      greeting: null,
      intro: [get(vars, "headline")].filter(Boolean).concat(
        cancelled ? ["If it's on your calendar, you can delete it."] : kind === "rescheduled" ? ["Delete the old time from your calendar if it's there."] : [],
      ),
      details,
      primary: !cancelled && meeting ? { label: "Join the call", href: meeting } : null,
      // The Google link is a button in the HTML only: at 300+ characters it
      // has no place in a plain-text line (textLabels "" leaves it out).
      group: groupButtons.length ? { label: null, buttons: groupButtons, textLabels } : null,
      follow: null,
      textTail: null,
      closing: [],
      footer,
    };
  }

  const firstName = get(vars, "firstName") || "there";
  const duration = get(vars, "durationMinutes");
  const what = typeName + (duration ? `, ${duration} minutes` : "");
  const how = get(vars, "howWeMeetText") || get(vars, "howWeMeet");
  const signature = get(vars, "signature").split("\n").filter(Boolean);
  const manage = get(vars, "manageLinked") ? safeEmailLink(get(vars, "manageUrl")) : null;
  const ics = safeEmailLink(get(vars, "icsUrl"));
  const google = safeEmailLink(get(vars, "googleCalendarUrl"));
  const googleText = safeEmailLink(get(vars, "googleCalendarTextUrl"));
  const book = safeEmailLink(get(vars, "bookUrl"));
  const shortWhen = get(vars, "shortWhen");

  const follow: EmailModel["follow"] = manage
    ? { text: "Need to move it or cancel? No account needed.", button: { label: "Reschedule or cancel", href: manage }, textLabel: "Reschedule or cancel (your private link)" }
    : { text: `Need to move it or cancel? Use the private link in your booking confirmation.`, button: null, textLabel: "" };
  const calendarGroup = (): EmailModel["group"] => {
    const buttons: Button[] = [];
    const textLabels: string[] = [];
    if (google) {
      buttons.push({ label: "Add to Google Calendar", href: google });
      textLabels.push("");
    }
    if (ics) {
      buttons.push({ label: "Apple / Outlook (.ics)", href: ics });
      textLabels.push("Apple Calendar, Outlook and others (.ics)");
    }
    return buttons.length ? { label: "Add it to your calendar", buttons, textLabels } : null;
  };
  const tail = googleText && googleText.length <= 200 ? { label: "Or add it to Google Calendar", href: googleText } : null;
  const join = meeting ? { label: "Join the call", href: meeting } : null;
  const manageFooter = manage ? ["The Reschedule or cancel button is your private link to this booking, so please don't forward this email."] : [];

  switch (key) {
    case "booking_confirmation":
    case "booking_confirmed":
      return {
        title: key === "booking_confirmation" ? "You're booked" : "You're confirmed",
        preheader: `${typeName} with ${hostName}, ${shortWhen}.`,
        greeting: `Hi ${firstName},`,
        intro: [
          key === "booking_confirmation"
            ? `You're booked for a ${duration}-minute ${typeName} with ${hostName}.`
            : `${hostName} confirmed your ${typeName}.`,
        ],
        details: [
          { label: "When", lines: whenLines },
          { label: "What", lines: [what] },
          { label: "How we meet", lines: [how] },
        ],
        primary: join,
        group: calendarGroup(),
        follow,
        textTail: tail,
        closing: key === "booking_confirmation" ? ["Talk soon,", ...signature] : signature,
        footer: [...footer, ...manageFooter],
      };
    case "booking_requested":
      return {
        title: "Request received",
        preheader: `Your request for ${shortWhen} is in. You'll hear again once it's confirmed.`,
        greeting: `Hi ${firstName},`,
        intro: [`Thanks, your request for a ${duration}-minute ${typeName} with ${hostName} is in. You'll hear again as soon as it's confirmed.`],
        details: [
          { label: "Requested time", lines: whenLines },
          { label: "What", lines: [what] },
          { label: "How we meet", lines: [how] },
        ],
        primary: null,
        group: null,
        follow,
        textTail: null,
        closing: signature,
        footer: [...footer, ...manageFooter],
      };
    case "booking_rescheduled":
      return {
        title: "Your call moved",
        preheader: `${typeName} with ${hostName} is now ${shortWhen}.`,
        greeting: `Hi ${firstName},`,
        intro: [get(vars, "rescheduleLine")].filter(Boolean),
        details: [
          { label: "New time", lines: whenLines },
          ...(get(vars, "previousWhenText") ? [{ label: "Was", lines: [get(vars, "previousWhenText")], struck: true }] : []),
          { label: "What", lines: [what] },
          { label: "How we meet", lines: [how] },
        ],
        primary: join,
        group: calendarGroup(),
        follow,
        textTail: tail,
        closing: signature,
        footer: [...footer, ...manageFooter],
      };
    case "booking_cancelled":
    case "booking_host_cancelled": {
      const byHost = key === "booking_host_cancelled";
      const note = real(get(vars, "cancelNote"));
      return {
        title: "Your call is canceled",
        preheader: `${typeName} with ${hostName}, ${shortWhen}, is off.`,
        greeting: `Hi ${firstName},`,
        intro: [
          byHost
            ? `${hostName} had to cancel your ${typeName}. Sorry for the change.`
            : `Your ${typeName} with ${hostName} is canceled, as you asked.`,
          ...(byHost && note ? [note] : []),
        ],
        details: [
          { label: "Was set for", lines: whenLines, struck: true },
          { label: "What", lines: [what] },
        ],
        primary: null,
        group: null,
        follow: book
          ? { text: "If you'd like another time, you can pick one here.", button: { label: "Pick another time", href: book }, textLabel: "Pick another time" }
          : null,
        textTail: null,
        closing: signature,
        footer,
      };
    }
    case "booking_reminder":
    default:
      return {
        title: `Reminder: your call is ${get(vars, "reminderWhen") || whenOneLine}`,
        preheader: `${typeName} with ${hostName}, ${shortWhen}.`,
        greeting: `Hi ${firstName},`,
        intro: [`A reminder of your ${typeName} with ${hostName}.`],
        details: [
          { label: "When", lines: whenLines },
          { label: "What", lines: [what] },
          { label: "How we meet", lines: [how] },
        ],
        primary: join,
        group: null,
        follow,
        textTail: null,
        closing: signature,
        footer: [...footer, ...manageFooter],
      };
  }
}

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** A visitor's text: escaped, and a typed link's scheme broken with a zero-width space so no client makes it clickable. */
const visitorText = (value: string) => escapeHtml(value).replace(/\b(https?|ftp|javascript|data):\/\//gi, "$1:/​/").replace(/\bwww\./gi, "www​.");

/** Every text node: escaped, and defanged too, so a visitor's name in a sentence can't carry a link either. */
const textHtml = visitorText;

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const INK = "#1c1917";
const BODY = "#3f3a36";
const MUTED = "#6b6560";
const BOX = "#f7f5f2";
const RULE = "#e7e2da";
const GHOST_BORDER = "#cfc8bd";

/** A bulletproof button: a table cell around an anchor, and a VML roundrect for Outlook on Windows. */
function buttonHtml(button: Button, filled: boolean, brand: ResolvedBookingEmailBrand): string {
  const href = escapeHtml(button.href);
  const label = escapeHtml(button.label);
  const background = filled ? brand.accent : "#ffffff";
  const color = filled ? brand.accentText : INK;
  const border = filled ? brand.accent : GHOST_BORDER;
  const width = Math.max(150, Math.round(button.label.length * 8.4 + 48));
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="em-btn" style="border-collapse:separate;"><tr>` +
    `<td align="center" bgcolor="${background}"${filled ? "" : ' class="em-ghost"'} style="border-radius:8px;background:${background};border:1px solid ${border};">` +
    `<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${href}" style="height:44px;v-text-anchor:middle;width:${width}px;" arcsize="18%" strokecolor="${border}" fillcolor="${background}"><w:anchorlock/><center style="color:${color};font-family:'Segoe UI',Arial,sans-serif;font-size:15px;font-weight:bold;">${label}</center></v:roundrect><![endif]-->` +
    `<!--[if !mso]><!--><a href="${href}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 22px;font-family:${FONT};font-size:15px;font-weight:600;line-height:20px;color:${color};text-decoration:none;border-radius:8px;mso-hide:all;">${label}</a><!--<![endif]-->` +
    `</td></tr></table>`
  );
}

function detailsHtml(rows: DetailRow[]): string {
  const cells = rows
    .map((row, index) => {
      const text = (line: string) => textHtml(line);
      let value = row.lines.map(text).join("<br>");
      if (row.href) value = `<a href="${escapeHtml(row.href)}" style="color:inherit;text-decoration:underline;" class="em-text">${value}</a>`;
      if (row.struck) value = `<span style="text-decoration:line-through;">${value}</span>`;
      const firstLine = !row.struck && row.label.match(/^(When|New time|Requested time)$/) && row.lines.length > 1;
      if (firstLine) {
        const [date, ...rest] = row.lines;
        value = `<strong style="font-weight:600;">${text(date ?? "")}</strong><br>${rest.map(text).join("<br>")}`;
      }
      return (
        `<tr><td class="em-rule" style="padding:14px 0;${index === 0 ? "" : `border-top:1px solid ${RULE};`}">` +
        `<div class="em-muted" style="margin:0 0 3px;font-family:${FONT};font-size:12px;line-height:16px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:${MUTED};">${escapeHtml(row.label)}</div>` +
        `<div class="em-text" style="margin:0;font-family:${FONT};font-size:16px;line-height:24px;color:${row.struck ? MUTED : INK};word-break:break-word;">${value}</div>` +
        `</td></tr>`
      );
    })
    .join("");
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-box" style="border-collapse:separate;background:${BOX};border:1px solid ${RULE};border-radius:12px;margin:24px 0;">` +
    `<tr><td style="padding:4px 20px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${cells}</table></td></tr></table>`
  );
}

const paragraph = (html: string, style = "") =>
  `<p class="em-text" style="margin:0 0 14px;font-family:${FONT};font-size:16px;line-height:25px;color:${BODY};${style}">${html}</p>`;

const DARK_CSS = (brand: ResolvedBookingEmailBrand) =>
  `.em-bg{background:#121212 !important;}` +
  `.em-card{background:#1e1e1e !important;}` +
  `.em-text{color:#ece8e3 !important;}` +
  `.em-muted{color:#aaa39b !important;}` +
  `.em-box{background:#262626 !important;border-color:#3a3a3a !important;}` +
  `.em-rule{border-color:#3a3a3a !important;}` +
  `.em-ghost{background:#1e1e1e !important;border-color:#5b5650 !important;}` +
  `.em-ghost a{color:#ece8e3 !important;}` +
  `.em-head{background:${brand.header} !important;}`;

/** The whole document. */
function renderHtml(model: EmailModel, brand: ResolvedBookingEmailBrand): string {
  const preheaderFill = "&#847;&zwnj;&nbsp;".repeat(60);
  const logo = brand.logoUrl
    ? `<td style="padding:0 12px 0 0;vertical-align:middle;"><img src="${escapeHtml(brand.logoUrl)}" alt="${escapeHtml(brand.name)}" width="${brand.logoWidth}" height="${brand.logoHeight}" style="display:block;width:${brand.logoWidth}px;height:${brand.logoHeight}px;border:0;border-radius:8px;"></td>`
    : "";
  const header =
    `<tr><td class="em-head em-pad" bgcolor="${brand.header}" style="background:${brand.header};padding:20px 32px;border-radius:14px 14px 0 0;">` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${logo}` +
    `<td style="vertical-align:middle;font-family:${FONT};font-size:18px;line-height:24px;font-weight:600;color:${brand.headerText};">${escapeHtml(brand.name)}</td>` +
    `</tr></table></td></tr>`;

  const body: string[] = [];
  body.push(
    `<h1 class="em-text em-h1" style="margin:0 0 18px;font-family:${FONT};font-size:26px;line-height:32px;font-weight:700;color:${INK};">${textHtml(model.title)}</h1>`,
  );
  if (model.greeting) body.push(paragraph(textHtml(model.greeting)));
  for (const line of model.intro) body.push(paragraph(textHtml(line)));
  body.push(detailsHtml(model.details));
  if (model.primary) body.push(`<div style="margin:0 0 12px;">${buttonHtml(model.primary, true, brand)}</div>`);
  if (model.group) {
    if (model.group.label) {
      body.push(
        `<p class="em-muted" style="margin:${model.primary ? "18px" : "0"} 0 10px;font-family:${FONT};font-size:14px;line-height:20px;font-weight:600;color:${MUTED};">${escapeHtml(model.group.label)}</p>`,
      );
    }
    const filledFirst = !model.primary;
    const cells = model.group.buttons
      // Inline blocks: side by side where they fit, one under the other where
      // they don't (and always in Outlook, which ignores inline-block).
      .map((button, index) => `<div class="em-col" style="display:inline-block;vertical-align:top;margin:0 8px 10px 0;">${buttonHtml(button, filledFirst && index === 0, brand)}</div>`)
      .join("");
    body.push(`<div style="font-size:0;line-height:0;">${cells}</div>`);
  }
  if (model.follow) {
    body.push(`<div class="em-rule" style="border-top:1px solid ${RULE};margin:22px 0 18px;font-size:0;line-height:0;">&nbsp;</div>`);
    body.push(paragraph(textHtml(model.follow.text), model.follow.button ? "margin-bottom:12px;" : ""));
    if (model.follow.button) body.push(`<div style="margin:0 0 6px;">${buttonHtml(model.follow.button, !model.primary && !model.group, brand)}</div>`);
  }
  if (model.closing.length) {
    body.push(paragraph(model.closing.map(textHtml).join("<br>"), "margin:24px 0 0;"));
  }

  const footerLines = [brand.name, ...model.footer];
  const footer =
    `<tr><td class="em-pad" style="padding:22px 32px 8px;text-align:center;">` +
    footerLines
      .map(
        (line, index) =>
          `<p class="em-muted" style="margin:0 0 6px;font-family:${FONT};font-size:13px;line-height:19px;color:${MUTED};${index === 0 ? "font-weight:600;" : ""}">${textHtml(line)}</p>`,
      )
      .join("") +
    `</td></tr>`;

  return (
    `<!DOCTYPE html>\n` +
    `<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">\n` +
    `<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n` +
    `<meta http-equiv="X-UA-Compatible" content="IE=edge">\n<meta name="x-apple-disable-message-reformatting">\n` +
    `<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">\n` +
    `<meta name="color-scheme" content="light dark">\n<meta name="supported-color-schemes" content="light dark">\n` +
    `<title>${textHtml(model.title)}</title>\n` +
    `<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->\n` +
    `<style>\n` +
    `:root{color-scheme:light dark;supported-color-schemes:light dark;}\n` +
    `body,table,td,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}\n` +
    `table,td{mso-table-lspace:0pt;mso-table-rspace:0pt;}\n` +
    `img{-ms-interpolation-mode:bicubic;}\n` +
    `a[x-apple-data-detectors]{color:inherit !important;text-decoration:none !important;}\n` +
    `@media (max-width:480px){.em-pad{padding-left:20px !important;padding-right:20px !important;}.em-h1{font-size:23px !important;line-height:29px !important;}` +
    `.em-col{display:block !important;margin-right:0 !important;}` +
    `.em-btn{width:100% !important;}.em-btn a{display:block !important;}}\n` +
    `@media (prefers-color-scheme:dark){${DARK_CSS(brand)}}\n` +
    // Outlook.com's dark mode rewrites colors and marks what it rewrote.
    `[data-ogsc] .em-text{color:#ece8e3 !important;}[data-ogsc] .em-muted{color:#aaa39b !important;}` +
    `[data-ogsb] .em-bg{background:#121212 !important;}[data-ogsb] .em-card{background:#1e1e1e !important;}[data-ogsb] .em-box{background:#262626 !important;}\n` +
    `</style>\n</head>\n` +
    `<body class="em-bg" style="margin:0;padding:0;width:100%;background:${brand.background};">\n` +
    `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${textHtml(model.preheader)}${preheaderFill}</div>\n` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-bg" bgcolor="${brand.background}" style="background:${brand.background};">\n` +
    `<tr><td align="center" style="padding:24px 12px;">\n` +
    `<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" align="center"><tr><td><![endif]-->\n` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;border-collapse:separate;">\n` +
    header +
    `\n<tr><td class="em-card em-pad" bgcolor="#ffffff" style="background:#ffffff;padding:32px 32px 30px;border-radius:0 0 14px 14px;">\n` +
    body.join("\n") +
    `\n</td></tr>\n` +
    footer +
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

function renderText(model: EmailModel, brand: ResolvedBookingEmailBrand): string {
  const blocks: string[][] = [];
  blocks.push([model.title]);
  if (model.greeting) blocks.push([model.greeting]);
  for (const line of model.intro) blocks.push(wrap(line));
  blocks.push(
    model.details.flatMap((row) => {
      const prefix = `${row.label}: `;
      const pad = " ".repeat(Math.min(prefix.length, 14));
      const lines = row.lines.length ? row.lines : [""];
      const value = lines;
      if (row.label === "Notes") return [`${row.label}:`, ...value.flatMap((line) => wrap(`  ${line}`, "  "))];
      return value.flatMap((line, index) => wrap(`${index === 0 ? prefix : pad}${line}`, pad));
    }),
  );
  const link = (label: string, href: string) => [`${label}:`, href];
  if (model.primary) blocks.push(link(model.primary.label, model.primary.href));
  if (model.group) {
    model.group.buttons.forEach((button, index) => {
      const label = model.group?.textLabels[index];
      if (label) blocks.push(link(label, button.href));
    });
  }
  if (model.follow) {
    if (model.follow.button) blocks.push([...wrap(model.follow.text), ...link(model.follow.textLabel, model.follow.button.href)]);
    else blocks.push(wrap(model.follow.text));
  }
  if (model.textTail) blocks.push(link(model.textTail.label, model.textTail.href));
  if (model.closing.length) blocks.push(model.closing);
  blocks.push(["--", brand.name, ...model.footer.flatMap((line) => wrap(line))]);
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
 * Throws `BookingEmailBrandError` for a brand color that isn't a hex.
 */
export function renderBookingEmailHtml(
  key: BookingEmailTemplateKey,
  vars: Record<string, string>,
  brand?: BookingEmailBrand | null,
): { html: string; text: string } {
  const resolved = resolveBookingEmailBrand(brand, vars["businessName"] || vars["hostName"] || "");
  const model = emailModel(key, vars, resolved);
  return { html: renderHtml(model, resolved), text: renderText(model, resolved) };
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
 * event the invitee already has, in Gmail/Google Calendar, Apple Calendar and
 * Outlook. Only the iTIP pair does that: a REQUEST is added (Gmail adds it to
 * Google Calendar on its own, Apple Mail and Outlook offer it), a later
 * REQUEST with the same UID and a higher SEQUENCE replaces it, and a CANCEL
 * with that UID removes it. PUBLISH is "import a copy": Gmail only offers an
 * import, a second PUBLISH lands beside the first in Outlook, and a CANCEL
 * for a PUBLISHed event is ignored by clients that only apply an organizer's
 * cancel to an organizer's invite — the orphaned-event bug again.
 *
 * The cost of REQUEST is the RSVP: a client may send "Accepted: …" to the
 * ORGANIZER. That is why ORGANIZER is the business's reply-to address (a
 * mailbox a person reads, the same one the email's Reply goes to), never a
 * no-reply or the platform's, and why ATTENDEE carries PARTSTAT=ACCEPTED and
 * RSVP=FALSE: the invitee booked it, so most clients ask nothing, and one
 * that still offers Yes/No sends a harmless note to the business.
 *
 * UID is the booking's (`${bookingId}@${uidDomain}`), the same one the
 * manage page's .ics download carries; SEQUENCE is the booking's, which
 * every move and cancel raises by one.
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
    const { html, text } = renderBookingEmailHtml(key, fill, options.brand);
    return { key, to, replyTo, subject, text, html, attachments };
  };
  return {
    fromName: vars.fromName,
    invitee: build(vars.templateFor.invitee, vars.to.invitee, vars.invitee, vars.replyTo.invitee, invite ? [invite.attachment] : []),
    host: build(vars.templateFor.host, vars.to.host, vars.host, vars.replyTo.host, []),
    vars,
  };
}
