/**
 * A designed email (0.7) — pure. One frame every feature's email can share:
 * the business's logo and name under a bar of its color, blocks (a few lines
 * of text, a summary card, a details card, line items with their totals, a
 * quoted note, a button), and a footer with the business's address, phone and
 * email. Built for a quote first; an invoice or a booking fits the same
 * blocks (line items and totals, a details card, one button).
 *
 *   const html = renderEmailDocument({
 *     title: "Your quote from Acme Glass (Q-1001)",
 *     preheader: "Quote Q-1001 for $1,200.00. Good until March 2.",
 *     brand: { name: "Acme Glass", logoUrl: "https://acme.test/logo.png", color: "#0d6b64" },
 *     blocks: [
 *       { type: "text", text: "Hi Jordan," , tone: "strong" },
 *       { type: "text", text: "Here's your quote for the work we talked about." },
 *       { type: "items", title: "Quote Q-1001", rows: [{ name: "Shower door", quantity: 1, amount: "$1,200.00" }],
 *         totals: [{ label: "Total", value: "$1,200.00", strong: true }] },
 *       { type: "button", label: "Review and accept", url: quoteUrl },
 *     ],
 *     footer: { name: "Acme Glass", phone: "(555) 010-0100", email: "hello@acme.test" },
 *   });
 *
 * Hand the result to `sendNow`'s `html` (see `EmailHtmlRenderer`), or to any
 * sender as the HTML part, with the plain text beside it.
 *
 * EMAIL-CLIENT SAFE BY CONSTRUCTION. Tables for layout, every style inline,
 * 600 px wide at most and one column, so it reads the same on a 390 px phone.
 * The one `<style>` block only ADDS (dark mode, narrow screens): a client that
 * strips it (Gmail for other providers' accounts, older Outlook) still gets the
 * whole light design. Every background is set explicitly, so a client that
 * forces dark mode never puts light text on a transparent background. The
 * button is a table cell around a link, with a VML shape for Outlook on
 * Windows. No web fonts (the system's own), no images but the business's logo
 * (https only, with alt text), and nothing that tracks an open.
 *
 * EVERY VALUE IS ESCAPED, AND THAT IS THE SAFETY. Every string a block carries
 * reaches the markup HTML-escaped (`escapeHtml`), so a name like
 * `<script>` or `"><img onerror=…>` arrives as the text it is. An href is
 * only ever written from a URL this module checked (`emailHref`): http(s),
 * mailto: or tel:, never `javascript:`. A block whose link fails the check is
 * left out rather than drawn without one. Text blocks never turn a web
 * address into a link: links come from a button or a details row, built by the
 * code that knows where they go.
 *
 * NO RAW LINKS IN THE BODY. A button shows its label, never its URL, so a
 * 90-character quote link stops being the loudest thing in the email. The
 * plain-text part (comms' template) still carries the URL in full, so a reader
 * whose client shows text only can follow it, and so the link a filter compares
 * against is the same in both parts.
 */

import { escapeHtml } from "./html.js";

// ---------------------------------------------------------------------------
// The input
// ---------------------------------------------------------------------------

/** Who the email is from, as its header shows it. */
export interface EmailBrand {
  /** The business's name, beside the logo. */
  readonly name: string;
  /**
   * An absolute https image, drawn 40 px high, or less when a wide logo would
   * pass 240 px across (serve it at 80 px high or more for sharp screens).
   * Anything else (http, a relative path, data:) is left out and the name
   * stands alone.
   */
  readonly logoUrl?: string | null;
  /**
   * The logo file's own width and height in pixels, when you know them
   * (Tenancy records them on upload). Known: the image is written with the
   * `width` and `height` it is drawn at (`emailLogoSize`), so every client,
   * Outlook for Windows too, draws it at that size and in its own shape.
   * Unknown: CSS keeps it within 40 by 240 px in its own shape, and Outlook
   * for Windows (which ignores that CSS and would draw a big upload at full
   * size) shows the name alone. A WebP logo is never shown to Outlook for
   * Windows, which can't draw one.
   */
  readonly logoWidth?: number | null;
  readonly logoHeight?: number | null;
  /**
   * "#rrggbb" or "#rgb": the bar over the header, the button, links and the
   * small headings. Anything else, or none, is a near-black that suits any
   * business. The button's text is white or near-black, whichever reads
   * better on it; links are darkened until they read on white.
   */
  readonly color?: string | null;
}

/** The small print under the card. Each line only when it is set. */
export interface EmailFooter {
  /** In bold. Default: the brand's name. */
  readonly name?: string | null;
  readonly address?: string | null;
  /** Shown as typed, linked as `tel:` when it has 7 to 15 digits. */
  readonly phone?: string | null;
  /** Linked as `mailto:` when it is an address. */
  readonly email?: string | null;
  /** One more line, e.g. why the reader got this email. */
  readonly note?: string | null;
}

export type EmailTone = "neutral" | "success" | "warning" | "danger";

/** A paragraph or a few: blank lines split paragraphs, one newline is a line break. Never linked. */
export interface EmailTextBlock {
  readonly type: "text";
  readonly text: string;
  /** "strong": the greeting's weight. "muted": a quieter aside. Default: body text. */
  readonly tone?: "default" | "strong" | "muted";
  /** "sm": 13 px, for small print. Default 15 px. */
  readonly size?: "md" | "sm";
}

/** A card that says what happened, in one look: "Quote accepted / Jordan Rivera accepted Q-1001 / $1,200.00". */
export interface EmailSummaryBlock {
  readonly type: "summary";
  /** A small heading over the title ("Quote accepted"). */
  readonly eyebrow?: string | null;
  readonly title: string;
  /** A large figure ("$1,200.00"). */
  readonly amount?: string | null;
  /** A line under the figure ("including $80.00 sales tax"). */
  readonly caption?: string | null;
  readonly tone?: EmailTone;
}

/** One row of a details card. */
export interface EmailDetailRow {
  readonly label: string;
  readonly value: string;
  /** http(s), mailto: or tel:. Anything else: the value is shown without a link. */
  readonly href?: string | null;
}

/** Label and value rows ("Name", "Email", "Phone", "Address"), in a card. Rows with an empty value are dropped. */
export interface EmailDetailsBlock {
  readonly type: "details";
  readonly title?: string | null;
  readonly rows: readonly EmailDetailRow[];
}

/** One line item. */
export interface EmailItemRow {
  readonly name: string;
  /** Small lines under the name ("3 steps, 7.5 in each", "Finish: Satin"). */
  readonly details?: readonly string[];
  /** Shown as "Qty 2" under the name. null or absent: not shown. */
  readonly quantity?: string | number | null;
  /**
   * The price of one, as written ("$200.00"). With a quantity other than 1,
   * the small line reads "2 × $200.00" instead of "Qty 2", so the reader
   * knows the amount is for both.
   */
  readonly unitAmount?: string | null;
  /** As written ("$1,200.00", "$480 – $620", "No charge"). */
  readonly amount: string;
}

/** One row under the line items. `strong`: the total, larger and bold, over a rule. */
export interface EmailTotalRow {
  readonly label: string;
  readonly value: string;
  readonly strong?: boolean;
}

/** A card of line items: a title with an optional badge, small facts, the items, totals and small print. */
export interface EmailItemsBlock {
  readonly type: "items";
  /** "Quote Q-1001". */
  readonly title?: string | null;
  /** A pill beside the title ("Accepted"). */
  readonly badge?: { readonly text: string; readonly tone?: EmailTone } | null;
  /** Small label and value rows under the title ("Date", "Valid until"). */
  readonly meta?: readonly { readonly label: string; readonly value: string }[];
  readonly rows: readonly EmailItemRow[];
  readonly totals?: readonly EmailTotalRow[];
  /** Small paragraphs under the totals (terms, how it was priced). */
  readonly notes?: readonly string[];
}

/** Someone's own words, set off with a bar: a customer's note, a message from the business. */
export interface EmailNoteBlock {
  readonly type: "note";
  /** A small heading ("Their note"). */
  readonly label?: string | null;
  readonly text: string;
}

/**
 * THE call to action: one filled button, its label never its URL. A
 * `secondary` link (a short label, small) may follow, and a `caption` under
 * both. A button whose URL fails the check (not http(s), mailto: or tel:) is
 * left out, and so is its secondary link.
 */
export interface EmailButtonBlock {
  readonly type: "button";
  readonly label: string;
  readonly url: string;
  readonly secondary?: { readonly label: string; readonly url: string } | null;
  readonly caption?: string | null;
}

/** A thin rule. */
export interface EmailDividerBlock {
  readonly type: "divider";
}

export type EmailBlock =
  | EmailTextBlock
  | EmailSummaryBlock
  | EmailDetailsBlock
  | EmailItemsBlock
  | EmailNoteBlock
  | EmailButtonBlock
  | EmailDividerBlock;

export interface EmailDocument {
  /** The document's `<title>`: usually the subject. */
  readonly title: string;
  /** The inbox's preview line, hidden in the body. Default: none (the client takes the first words). */
  readonly preheader?: string | null;
  readonly brand: EmailBrand;
  readonly blocks: readonly EmailBlock[];
  readonly footer?: EmailFooter | null;
  /** A BCP 47 tag for `<html lang>` ("en-US"). Anything else: "en". */
  readonly lang?: string | null;
}

// ---------------------------------------------------------------------------
// Colors
// ---------------------------------------------------------------------------

const PAGE = "#f4f5f7";
const CARD = "#ffffff";
const BORDER = "#e4e7ec";
const INK = "#101828";
const BODY = "#344054";
const MUTED = "#667085";
const BOX = "#f9fafb";
const RULE = "#eaecf0";
const DEFAULT_ACCENT = "#101828";

/** The dark theme, for clients that honor `prefers-color-scheme` (Apple Mail, iOS Mail, Outlook for Mac). */
const DARK = {
  page: "#0c0e12",
  card: "#161a22",
  border: "#2a303c",
  ink: "#f5f6f8",
  body: "#d0d5dd",
  muted: "#98a2b3",
  box: "#1d222c",
  rule: "#2a303c",
} as const;

const TONES: Record<EmailTone, { background: string; text: string; border: string }> = {
  neutral: { background: "#f2f4f7", text: "#344054", border: "#e4e7ec" },
  success: { background: "#ecfdf3", text: "#067647", border: "#abefc6" },
  warning: { background: "#fffaeb", text: "#b54708", border: "#fedf89" },
  danger: { background: "#fef3f2", text: "#b42318", border: "#fecdca" },
};

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** "#ABC" → "#aabbcc"; anything that isn't a hex color → null. */
export function normalizeHexColor(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!HEX.test(trimmed)) return null;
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

/** WCAG contrast ratio of two "#rrggbb" colors, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** `hex` mixed toward black until it reads on `on` at 4.5:1. */
function darkenUntilReadable(hex: string, on: string): string {
  let color = hex;
  for (let step = 1; step <= 20 && contrastRatio(color, on) < 4.5; step++) {
    const mix = (offset: number) =>
      Math.round(parseInt(hex.slice(offset, offset + 2), 16) * (1 - step * 0.05))
        .toString(16)
        .padStart(2, "0");
    color = `#${mix(1)}${mix(3)}${mix(5)}`;
  }
  return color;
}

/** The colors a brand color becomes: the fill, the text on it, and a version that reads on white. */
export interface EmailBrandColors {
  readonly accent: string;
  /** White or near-black, whichever reads better on `accent`. */
  readonly onAccent: string;
  /** `accent`, darkened until it reads on white at 4.5:1 (links, the eyebrow). */
  readonly accentText: string;
}

export function emailBrandColors(color: string | null | undefined): EmailBrandColors {
  const accent = normalizeHexColor(color) ?? DEFAULT_ACCENT;
  const onAccent = contrastRatio(accent, "#ffffff") >= contrastRatio(accent, INK) ? "#ffffff" : INK;
  return { accent, onAccent, accentText: darkenUntilReadable(accent, "#ffffff") };
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

/** Characters that never belong in an href we write: controls, spaces, quotes and angle brackets. */
const UNSAFE_IN_HREF = /[\x00-\x20\x7f-\x9f"'<>`\\]/;

/**
 * A URL as an email may link it, or null: an absolute http(s) URL, a
 * `mailto:` with an address, or a `tel:` with digits. Never `javascript:`,
 * `data:` or a relative path, and never one with spaces, quotes or angle
 * brackets in it. The result is still escaped where it is written.
 */
export function emailHref(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const url = value.trim();
  if (url === "" || url.length > 2048 || UNSAFE_IN_HREF.test(url)) return null;
  if (/^mailto:[^@]+@[^@]+$/i.test(url)) return url;
  if (/^tel:\+?[0-9][0-9().-]{5,24}$/i.test(url)) return url;
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/** `tel:+18015550100` for a phone with 7 to 15 digits (a leading + kept), else null. */
export function telHref(phone: string | null | undefined): string | null {
  if (typeof phone !== "string") return null;
  const digits = phone.replace(/[^0-9]/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return `tel:${phone.trim().startsWith("+") ? "+" : ""}${digits}`;
}

/** `mailto:` with the address's two halves URL-encoded (a stray ? or & can't fill in the reply), or null. */
export function mailtoHref(address: string | null | undefined): string | null {
  if (typeof address !== "string") return null;
  const trimmed = address.trim();
  if (!/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(trimmed)) return null;
  const at = trimmed.lastIndexOf("@");
  return `mailto:${encodeURIComponent(trimmed.slice(0, at))}@${encodeURIComponent(trimmed.slice(at + 1))}`;
}

/** An https image URL, or null (an email may only show a logo it can fetch securely). */
function httpsImage(value: string | null | undefined): string | null {
  const href = emailHref(value);
  return href && /^https:\/\//i.test(href) ? href : null;
}

/** The tallest a logo is drawn, and the widest. */
export const EMAIL_LOGO_HEIGHT = 40;
export const EMAIL_LOGO_MAX_WIDTH = 240;

/**
 * The size a logo is drawn at, from the file's own pixels: 40 px high, or,
 * when that would be wider than 240 px, 240 px wide and as high as its shape
 * allows (a 1200 by 100 wordmark is drawn 240 by 20). Never stretched. Null
 * when either side is missing or isn't a sensible pixel count.
 */
export function emailLogoSize(
  width: number | null | undefined,
  height: number | null | undefined,
): { readonly width: number; readonly height: number } | null {
  const sensible = (value: number | null | undefined): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 100_000;
  if (!sensible(width) || !sensible(height)) return null;
  const across = (width * EMAIL_LOGO_HEIGHT) / height;
  if (across <= EMAIL_LOGO_MAX_WIDTH) return { width: Math.max(1, Math.round(across)), height: EMAIL_LOGO_HEIGHT };
  return { width: EMAIL_LOGO_MAX_WIDTH, height: Math.max(1, Math.round((height * EMAIL_LOGO_MAX_WIDTH) / width)) };
}

/** A WebP image, by its path: Outlook for Windows can't draw one. */
const isWebp = (url: string): boolean => /\.webp$/i.test(url.split(/[?#]/)[0] ?? "");

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const PAD = 32;

/** Escape, then keep the line breaks: the one way text reaches the markup. */
const esc = (value: string) => escapeHtml(value);
const lines = (value: string) => esc(value).replace(/\r\n?/g, "\n").replace(/\n/g, "<br>");

/** Text as a value: collapsed to the string, empty when only whitespace. */
const filled = (value: string | null | undefined): string => (typeof value === "string" ? value.trim() : "");

/**
 * Escaped text whose hyphenated words never break at a hyphen: a quote number
 * ("Q-2027-0001") stays on one line in a title on a narrow phone, instead of
 * ending a line with "Q-". Runs on escaped text, where an entity has no hyphen.
 */
const keepHyphenated = (escaped: string): string =>
  escaped.replace(/[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+/g, (word) => `<span style="white-space:nowrap;">${word}</span>`);

interface Theme {
  readonly colors: EmailBrandColors;
  /** The accent all but vanishes on the dark card (a near-black brand): dark mode draws the button light. */
  readonly buttonFailsInDark: boolean;
  /** The accent's text color doesn't read on the dark card: dark mode draws links and headings light. */
  readonly textFailsInDark: boolean;
}

function textBlock(block: EmailTextBlock): string {
  const paragraphs = block.text
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  if (paragraphs.length === 0) return "";
  const small = block.size === "sm";
  const tone = block.tone ?? "default";
  const color = tone === "strong" ? INK : tone === "muted" ? MUTED : BODY;
  const cls = tone === "strong" ? "em-text" : tone === "muted" ? "em-muted" : "em-body";
  const weight = tone === "strong" ? "600" : "400";
  return paragraphs
    .map(
      (paragraph, index) =>
        `<p class="${cls}" style="margin:${index === 0 ? 0 : 12}px 0 0;font-family:${FONT};font-size:${small ? 13 : 15}px;line-height:${small ? 1.5 : 1.6};font-weight:${weight};color:${color};">${lines(paragraph)}</p>`,
    )
    .join("");
}

function box(inner: string, padding = "18px 20px"): string {
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-box" bgcolor="${BOX}" style="width:100%;background-color:${BOX};border:1px solid ${BORDER};border-radius:10px;border-collapse:separate;">` +
    `<tr><td style="padding:${padding};">${inner}</td></tr></table>`
  );
}

function badgeHtml(badge: { text: string; tone?: EmailTone }): string {
  const key = badge.tone ?? "neutral";
  const tone = TONES[key];
  return `<span class="em-badge-${key}" style="display:inline-block;padding:2px 10px;border-radius:999px;border:1px solid ${tone.border};background-color:${tone.background};color:${tone.text};font-family:${FONT};font-size:12px;line-height:18px;font-weight:600;white-space:nowrap;">${esc(badge.text)}</span>`;
}

function summaryBlock(block: EmailSummaryBlock, theme: Theme): string {
  const title = filled(block.title);
  if (!title) return "";
  const toned = block.tone && block.tone !== "neutral" ? block.tone : null;
  const eyebrowColor = toned ? TONES[toned].text : theme.colors.accentText;
  const parts = [
    filled(block.eyebrow)
      ? `<div class="${toned ? `em-tone-${toned}` : "em-eyebrow"}" style="font-family:${FONT};font-size:12px;line-height:16px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${eyebrowColor};">${esc(filled(block.eyebrow))}</div>`
      : "",
    `<div class="em-text" style="margin-top:${filled(block.eyebrow) ? 6 : 0}px;font-family:${FONT};font-size:17px;line-height:1.4;font-weight:600;color:${INK};">${keepHyphenated(esc(title))}</div>`,
    filled(block.amount)
      ? `<div class="em-text" style="margin-top:10px;font-family:${FONT};font-size:28px;line-height:1.2;font-weight:700;color:${INK};">${esc(filled(block.amount))}</div>`
      : "",
    filled(block.caption)
      ? `<div class="em-muted" style="margin-top:4px;font-family:${FONT};font-size:13px;line-height:1.5;color:${MUTED};">${lines(filled(block.caption))}</div>`
      : "",
  ];
  return box(parts.join(""), "20px 20px");
}

function detailRowsHtml(rows: readonly EmailDetailRow[], theme: Theme, labelWidth = 104): string {
  const kept = rows.filter((row) => filled(row.value) !== "");
  return kept
    .map((row, index) => {
      const href = emailHref(row.href);
      const value = href
        ? `<a href="${esc(href)}" class="em-link" style="color:${theme.colors.accentText};text-decoration:underline;">${esc(filled(row.value))}</a>`
        : lines(filled(row.value));
      const border = index === 0 ? "" : `border-top:1px solid ${RULE};`;
      return (
        `<tr><td class="em-muted em-rule" valign="top" style="width:${labelWidth}px;padding:8px 12px 8px 0;${border}font-family:${FONT};font-size:13px;line-height:1.5;color:${MUTED};vertical-align:top;">${esc(row.label)}</td>` +
        `<td class="em-text em-rule" valign="top" style="padding:8px 0;${border}font-family:${FONT};font-size:14px;line-height:1.5;color:${INK};vertical-align:top;word-break:break-word;">${value}</td></tr>`
      );
    })
    .join("");
}

function sectionTitle(text: string): string {
  return `<div class="em-muted" style="margin:0 0 6px;font-family:${FONT};font-size:12px;line-height:16px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${MUTED};">${esc(text)}</div>`;
}

function detailsBlock(block: EmailDetailsBlock, theme: Theme): string {
  const rows = detailRowsHtml(block.rows, theme);
  if (!rows) return "";
  return box(
    (filled(block.title) ? sectionTitle(filled(block.title)) : "") +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">${rows}</table>`,
    "14px 20px",
  );
}

function itemsBlock(block: EmailItemsBlock, theme: Theme): string {
  const parts: string[] = [];
  const title = filled(block.title);
  if (title || block.badge) {
    parts.push(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;"><tr>` +
        `<td class="em-text" style="font-family:${FONT};font-size:16px;line-height:1.4;font-weight:700;color:${INK};vertical-align:middle;">${keepHyphenated(esc(title))}</td>` +
        (block.badge && filled(block.badge.text) ? `<td align="right" style="vertical-align:middle;padding-left:8px;">${badgeHtml(block.badge)}</td>` : "") +
        `</tr></table>`,
    );
  }
  const meta = (block.meta ?? []).filter((row) => filled(row.value) !== "");
  if (meta.length > 0) {
    parts.push(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin-top:${title ? 8 : 0}px;">` +
        meta
          .map(
            (row) =>
              `<tr><td class="em-muted" style="width:104px;padding:2px 12px 2px 0;font-family:${FONT};font-size:13px;line-height:1.5;color:${MUTED};vertical-align:top;">${esc(row.label)}</td>` +
              `<td class="em-text" style="padding:2px 0;font-family:${FONT};font-size:13px;line-height:1.5;color:${INK};vertical-align:top;">${esc(filled(row.value))}</td></tr>`,
          )
          .join("") +
        `</table>`,
    );
  }
  if (block.rows.length > 0) {
    const rows = block.rows
      .map((row, index) => {
        const small = [...(row.details ?? []).map(filled).filter(Boolean)];
        const quantity = row.quantity === null || row.quantity === undefined ? "" : String(row.quantity).trim();
        const each = filled(row.unitAmount);
        if (quantity) small.push(each && quantity !== "1" ? `${quantity} × ${each}` : `Qty ${quantity}`);
        const border = index === 0 ? "" : `border-top:1px solid ${RULE};`;
        return (
          `<tr><td class="em-rule" valign="top" style="padding:12px 12px 12px 0;${border}vertical-align:top;">` +
          `<div class="em-text" style="font-family:${FONT};font-size:14px;line-height:1.45;font-weight:600;color:${INK};word-break:break-word;">${esc(filled(row.name))}</div>` +
          small
            .map((line) => `<div class="em-muted" style="margin-top:2px;font-family:${FONT};font-size:13px;line-height:1.45;color:${MUTED};word-break:break-word;">${esc(line)}</div>`)
            .join("") +
          `</td><td class="em-text em-rule" align="right" valign="top" style="padding:12px 0;${border}vertical-align:top;text-align:right;white-space:nowrap;font-family:${FONT};font-size:14px;line-height:1.45;font-weight:600;color:${INK};">${esc(filled(row.amount))}</td></tr>`
        );
      })
      .join("");
    parts.push(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-rule" style="width:100%;margin-top:14px;border-top:1px solid ${BORDER};">${rows}</table>`,
    );
  }
  const totals = (block.totals ?? []).filter((row) => filled(row.value) !== "");
  if (totals.length > 0) {
    parts.push(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-rule" style="width:100%;border-top:1px solid ${BORDER};">` +
        totals
          .map((row) => {
            const strong = row.strong === true;
            const pad = strong ? "12px 0 2px" : "6px 0";
            const border = strong ? `border-top:1px solid ${BORDER};` : "";
            const size = strong ? 18 : 14;
            const labelColor = strong ? INK : BODY;
            return (
              `<tr><td class="${strong ? "em-text" : "em-body"} em-rule" style="padding:${pad};${border}font-family:${FONT};font-size:${strong ? 15 : 14}px;line-height:1.5;font-weight:${strong ? 700 : 400};color:${labelColor};">${esc(row.label)}</td>` +
              `<td class="em-text em-rule" align="right" style="padding:${pad};${border}text-align:right;white-space:nowrap;font-family:${FONT};font-size:${size}px;line-height:1.4;font-weight:${strong ? 700 : 500};color:${INK};">${esc(filled(row.value))}</td></tr>`
            );
          })
          .join("") +
        `</table>`,
    );
  }
  const notes = (block.notes ?? []).map(filled).filter(Boolean);
  if (notes.length > 0) {
    parts.push(
      notes
        .map((note) => `<p class="em-muted" style="margin:12px 0 0;font-family:${FONT};font-size:13px;line-height:1.5;color:${MUTED};">${lines(note)}</p>`)
        .join(""),
    );
  }
  if (parts.length === 0) return "";
  return box(parts.join(""), "18px 20px 16px");
}

function noteBlock(block: EmailNoteBlock, theme: Theme): string {
  const text = filled(block.text);
  if (!text) return "";
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;"><tr>` +
    `<td class="em-bar" style="border-left:3px solid ${theme.colors.accent};padding:2px 0 2px 14px;">` +
    (filled(block.label) ? sectionTitle(filled(block.label)) : "") +
    `<div class="em-text" style="font-family:${FONT};font-size:15px;line-height:1.6;color:${INK};">${lines(text)}</div>` +
    `</td></tr></table>`
  );
}

function buttonBlock(block: EmailButtonBlock, theme: Theme): string {
  const href = emailHref(block.url);
  const label = filled(block.label);
  if (!href || !label) return "";
  const { accent, onAccent, accentText } = theme.colors;
  const safeHref = esc(href);
  const width = Math.max(180, Math.round(label.length * 8.5 + 56));
  const button =
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="em-btn" style="border-collapse:separate;"><tr>` +
    `<td align="center" bgcolor="${accent}" class="em-btn-fill" style="border-radius:8px;background-color:${accent};">` +
    `<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${safeHref}" style="height:44px;v-text-anchor:middle;width:${width}px;" arcsize="18%" stroke="f" fillcolor="${accent}"><w:anchorlock/><center style="color:${onAccent};font-family:Arial,sans-serif;font-size:15px;font-weight:bold;">${esc(label)}</center></v:roundrect><![endif]-->` +
    `<!--[if !mso]><!--><a href="${safeHref}" target="_blank" rel="noopener" class="em-btn-text" style="display:inline-block;padding:12px 26px;font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;color:${onAccent};text-decoration:none;border-radius:8px;mso-hide:all;">${esc(label)}</a><!--<![endif]-->` +
    `</td></tr></table>`;
  const secondaryHref = block.secondary ? emailHref(block.secondary.url) : null;
  const secondary =
    secondaryHref && block.secondary && filled(block.secondary.label)
      ? `<p style="margin:14px 0 0;font-family:${FONT};font-size:13px;line-height:1.5;"><a href="${esc(secondaryHref)}" class="em-link" style="color:${accentText};text-decoration:underline;">${esc(filled(block.secondary.label))}</a></p>`
      : "";
  const caption = filled(block.caption)
    ? `<p class="em-muted" style="margin:12px 0 0;font-family:${FONT};font-size:13px;line-height:1.5;color:${MUTED};">${lines(filled(block.caption))}</p>`
    : "";
  return button + secondary + caption;
}

function blockHtml(block: EmailBlock, theme: Theme): string {
  switch (block.type) {
    case "text":
      return textBlock(block);
    case "summary":
      return summaryBlock(block, theme);
    case "details":
      return detailsBlock(block, theme);
    case "items":
      return itemsBlock(block, theme);
    case "note":
      return noteBlock(block, theme);
    case "button":
      return buttonBlock(block, theme);
    case "divider":
      return `<div class="em-rule" style="height:1px;line-height:1px;font-size:0;border-top:1px solid ${RULE};">&nbsp;</div>`;
    default:
      return "";
  }
}

/**
 * The logo's cell. Known size: written at the size it is drawn, for every
 * client. Unknown: kept within 40 by 240 px in its own shape by CSS, and
 * hidden from Outlook for Windows, which ignores that CSS (a 1200 px upload
 * would push the email wider than the screen); there the name stands alone.
 * A WebP logo is hidden from Outlook for Windows either way.
 */
function logoCellHtml(brand: EmailBrand, name: string): string {
  const logo = httpsImage(brand.logoUrl);
  if (!logo) return "";
  const size = emailLogoSize(brand.logoWidth, brand.logoHeight);
  const alt = esc(name ? `${name} logo` : "Logo");
  const plain = "border:0;outline:none;text-decoration:none;";
  const img = size
    ? `<img src="${esc(logo)}" alt="${alt}" width="${size.width}" height="${size.height}" style="display:block;width:${size.width}px;height:${size.height}px;${plain}">`
    : `<img src="${esc(logo)}" alt="${alt}" height="${EMAIL_LOGO_HEIGHT}" style="display:block;width:auto;height:auto;max-width:${EMAIL_LOGO_MAX_WIDTH}px;max-height:${EMAIL_LOGO_HEIGHT}px;${plain}">`;
  const cell = `<td style="padding-right:12px;vertical-align:middle;">${img}</td>`;
  return size && !isWebp(logo) ? cell : `<!--[if !mso]><!-->${cell}<!--<![endif]-->`;
}

function headerHtml(brand: EmailBrand, theme: Theme): string {
  const name = filled(brand.name);
  const logoCell = logoCellHtml(brand, name);
  return (
    `<tr><td class="em-accent" height="4" bgcolor="${theme.colors.accent}" style="height:4px;line-height:4px;font-size:0;background-color:${theme.colors.accent};">&nbsp;</td></tr>` +
    `<tr><td class="em-pad" style="padding:26px ${PAD}px 0;">` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${logoCell}` +
    (name ? `<td class="em-text" style="vertical-align:middle;font-family:${FONT};font-size:17px;line-height:1.3;font-weight:700;color:${INK};">${esc(name)}</td>` : "") +
    `</tr></table></td></tr>`
  );
}

function footerHtml(brand: EmailBrand, footer: EmailFooter | null | undefined): string {
  const name = filled(footer?.name) || filled(brand.name);
  const address = filled(footer?.address);
  const phone = filled(footer?.phone);
  const email = filled(footer?.email);
  const note = filled(footer?.note);
  const link = (href: string, text: string) =>
    `<a href="${esc(href)}" class="em-foot-link" style="color:${BODY};text-decoration:underline;">${esc(text)}</a>`;
  const contact = [
    phone ? (telHref(phone) ? link(telHref(phone) as string, phone) : esc(phone)) : "",
    email ? (mailtoHref(email) ? link(mailtoHref(email) as string, email) : esc(email)) : "",
  ].filter(Boolean);
  const rows = [
    name ? `<span class="em-text" style="color:${BODY};font-weight:600;">${esc(name)}</span>` : "",
    address ? lines(address) : "",
    contact.join(" &nbsp;&middot;&nbsp; "),
    note ? lines(note) : "",
  ].filter(Boolean);
  if (rows.length === 0) return "";
  return (
    `<tr><td class="em-pad em-muted" align="center" style="padding:20px ${PAD}px 8px;font-family:${FONT};font-size:12px;line-height:1.6;color:${MUTED};text-align:center;">` +
    rows.join("<br>") +
    `</td></tr>`
  );
}

/** The `<style>` block: only additions (narrow screens, dark mode, Outlook.com's dark mode). */
function styleBlock(theme: Theme): string {
  const darkButton = theme.buttonFailsInDark ? `.em-btn-fill{background-color:${DARK.ink} !important;}.em-btn-text{color:${INK} !important;}` : "";
  const darkText = theme.textFailsInDark ? `.em-link{color:${DARK.ink} !important;}.em-eyebrow{color:${DARK.body} !important;}` : "";
  // The tones, readable on the dark card: a heading's color, a badge's fill.
  const darkTones =
    `.em-tone-success{color:#47cd89 !important;}.em-tone-warning{color:#fdb022 !important;}.em-tone-danger{color:#f97066 !important;}` +
    `.em-badge-neutral{background-color:#2a303c !important;border-color:#3b4352 !important;color:${DARK.body} !important;}` +
    `.em-badge-success{background-color:#053321 !important;border-color:#085d3a !important;color:#75e0a7 !important;}` +
    `.em-badge-warning{background-color:#4e1d09 !important;border-color:#93370d !important;color:#fec84b !important;}` +
    `.em-badge-danger{background-color:#55160c !important;border-color:#912018 !important;color:#fda29b !important;}`;
  const dark =
    `.em-bg{background-color:${DARK.page} !important;}` +
    `.em-card{background-color:${DARK.card} !important;border-color:${DARK.border} !important;}` +
    `.em-box{background-color:${DARK.box} !important;border-color:${DARK.border} !important;}` +
    `.em-text{color:${DARK.ink} !important;}` +
    `.em-body{color:${DARK.body} !important;}` +
    `.em-muted{color:${DARK.muted} !important;}` +
    `.em-rule{border-color:${DARK.rule} !important;}` +
    `.em-foot-link{color:${DARK.body} !important;}` +
    darkButton +
    darkText +
    darkTones;
  return (
    `<style>\n` +
    `:root{color-scheme:light dark;supported-color-schemes:light dark;}\n` +
    `body,table,td,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}\n` +
    `table,td{mso-table-lspace:0pt;mso-table-rspace:0pt;}\n` +
    `img{-ms-interpolation-mode:bicubic;}\n` +
    `a[x-apple-data-detectors]{color:inherit !important;text-decoration:none !important;}\n` +
    `@media (max-width:480px){.em-pad{padding-left:20px !important;padding-right:20px !important;}.em-outer{padding:12px 8px !important;}` +
    `.em-btn{width:100% !important;}.em-btn-text{display:block !important;text-align:center !important;}}\n` +
    `@media (prefers-color-scheme:dark){${dark}}\n` +
    // Outlook.com's dark mode rewrites colors and marks what it rewrote.
    `[data-ogsc] .em-text{color:${DARK.ink} !important;}[data-ogsc] .em-body{color:${DARK.body} !important;}[data-ogsc] .em-muted{color:${DARK.muted} !important;}` +
    `[data-ogsb] .em-bg{background-color:${DARK.page} !important;}[data-ogsb] .em-card{background-color:${DARK.card} !important;}[data-ogsb] .em-box{background-color:${DARK.box} !important;}\n` +
    `</style>`
  );
}

const LANG = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

/**
 * The whole HTML document for one email: a complete `<!DOCTYPE html>` page to
 * send as the HTML part. Pure and synchronous; never throws on odd input (an
 * unknown block type, a bad color, a link that fails the check is left out or
 * falls back to the default).
 */
export function renderEmailDocument(doc: EmailDocument): string {
  const colors = emailBrandColors(doc.brand.color);
  const theme: Theme = {
    colors,
    buttonFailsInDark: contrastRatio(colors.accent, DARK.card) < 2,
    textFailsInDark: contrastRatio(colors.accentText, DARK.card) < 4.5,
  };
  const lang = typeof doc.lang === "string" && LANG.test(doc.lang.trim()) ? doc.lang.trim() : "en";
  const body = doc.blocks
    .map((block) => blockHtml(block, theme))
    .filter((html) => html !== "")
    .map((html, index) => `<tr><td class="em-pad" style="padding:${index === 0 ? 24 : 20}px ${PAD}px 0;">${html}</td></tr>`)
    .join("\n");
  const preheader = filled(doc.preheader);
  // Fills the preview after the preheader, so the client doesn't pull in the first words of the body.
  const preheaderFill = "&#847;&zwnj;&nbsp;".repeat(40);
  return (
    `<!DOCTYPE html>\n` +
    `<html lang="${esc(lang)}" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">\n` +
    `<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n` +
    `<meta http-equiv="X-UA-Compatible" content="IE=edge">\n<meta name="x-apple-disable-message-reformatting">\n` +
    `<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">\n` +
    `<meta name="color-scheme" content="light dark">\n<meta name="supported-color-schemes" content="light dark">\n` +
    `<title>${esc(filled(doc.title))}</title>\n` +
    `<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->\n` +
    `${styleBlock(theme)}\n</head>\n` +
    `<body class="em-bg" style="margin:0;padding:0;width:100%;background-color:${PAGE};">\n` +
    (preheader
      ? `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;color:${PAGE};mso-hide:all;">${esc(preheader)}${preheaderFill}</div>\n`
      : "") +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-bg" bgcolor="${PAGE}" style="width:100%;background-color:${PAGE};">\n` +
    `<tr><td align="center" class="em-outer" style="padding:32px 12px;">\n` +
    `<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" align="center"><tr><td><![endif]-->\n` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;">\n` +
    `<tr><td>\n` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-card" bgcolor="${CARD}" style="width:100%;background-color:${CARD};border:1px solid ${BORDER};border-radius:12px;overflow:hidden;border-collapse:separate;">\n` +
    headerHtml(doc.brand, theme) +
    `\n${body}\n` +
    `<tr><td style="padding:0 0 32px;font-size:0;line-height:0;">&nbsp;</td></tr>\n` +
    `</table>\n</td></tr>\n` +
    footerHtml(doc.brand, doc.footer) +
    `\n</table>\n<!--[if mso]></td></tr></table><![endif]-->\n</td></tr>\n</table>\n</body>\n</html>\n`
  );
}
