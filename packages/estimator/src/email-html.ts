/**
 * The estimate emails, designed (0.11) — the HTML part of all seven, built on
 * comms' shared frame (`renderEmailDocument`): the business's logo and name
 * under a bar of its color, a short greeting and one plain line, THE QUOTE
 * itself (its number and dates, every line with what it rests on, the
 * discount, subtotal, tax and a bold total, the monthly lines and the terms),
 * one button where the text email has a raw link, and a footer with the
 * business's address, phone and email. The office's emails open with a
 * summary card (who, what, the total), then the customer's details, the lines
 * and a button into the app.
 *
 * Pure: everything it shows is handed in. The comms listener (comms.ts)
 * gathers it — the variables the text email uses, the customer's quote as
 * its page shows it (`peekQuote`), the links — and hands comms a renderer
 * (`SendInput.html`) that calls this with the template as stored.
 *
 * THE TEXT EMAIL IS UNCHANGED. The plain-text part is still the template an
 * owner edits in Messages, with the link in full. When an owner HAS edited a
 * template, the HTML keeps their words (`ownerWords`, with the link lines
 * taken out: the button carries the link): what they wrote before the link
 * in place of the designed opening, then the quote and the button, then what
 * they wrote after it (a sign-off reads under the quote, not over it).
 *
 * THE NUMBER IS THE ONE THE SUBJECT SHOWS. The quote card's title, the
 * office's summary and the preview line take the number from the variables
 * the text was rendered with (`vars.estimateNumber`), not from the stored
 * row: a host that shows its numbers differently from how they are stored
 * (a dealer's "Q-2026-0001" over the stored "EST-2026-0001") maps them in the
 * event and the variables, and the HTML follows.
 *
 * WHAT A CUSTOMER TYPED IS NEVER A LINK, here as in the text (review ADV-8):
 * the name, phone, address and notes arrive as the variables already made
 * them (one line, link-shaped text broken), and every line's name and details
 * are broken the same way before comms escapes them. The only links are the
 * button, the secondary link, and mailto:/tel: links built from the
 * business's own contact details and the customer's checked email and phone.
 */

import {
  mailtoHref,
  renderEmailDocument,
  telHref,
  type EmailBlock,
  type EmailDetailRow,
  type EmailItemsBlock,
  type EmailTone,
  type EmailTotalRow,
} from "@adminigloo/comms";
import { pct } from "./build.js";
import type { EstimatorTemplateKey } from "./comms.js";
import { firstTermWords } from "./estimate-rules.js";
import { formatMoney, type EstimatorSettings } from "./settings.js";
import { forEmail } from "./text.js";
import type { EstimateSnapshot, PublicQuote, PublicQuoteRecurring } from "./wire.js";

/** A lead's lines and range, as the text email words them (`estimatorEmailParts`). */
export interface EstimateLeadWords {
  readonly lines: ReadonlyArray<{ readonly name: string; readonly details: readonly string[]; readonly amount: string }>;
  /** "$6,473 – $7,146", or "Priced on the call". */
  readonly range: string;
  /** What the range leaves out or adds ("Plus 7.25% sales tax."), or null. */
  readonly rangeNote: string | null;
  /** The monthly terms and the starter (the customer's copy: its public words), then what the range assumed. */
  readonly notes: readonly string[];
}

export type EstimatorStaffNoticeKind = "Quote accepted" | "Quote declined" | "Quote expired";

export interface EstimatorEmailHtmlInput {
  readonly key: EstimatorTemplateKey;
  /** The subject as sent: the document's title. */
  readonly subject: string;
  /** With the company's basics (name, logo, color, contact, address). */
  readonly settings: EstimatorSettings;
  readonly locale: string;
  /** The text email's variables (`estimatorEmailVars`), for this audience. */
  readonly vars: Readonly<Record<string, string>>;
  readonly estimate: EstimateSnapshot;
  /** The customer's quote as its page shows it; null for a lead, or when it couldn't be read (the snapshot stands in). */
  readonly quote: PublicQuote | null;
  readonly lead: EstimateLeadWords;
  readonly links: { readonly quote: string | null; readonly admin: string | null; readonly book: string | null };
  /** The office notice's kind (`quote_staff_notice`); null otherwise. */
  readonly notice: EstimatorStaffNoticeKind | null;
  /** The customer's note on an answer, as typed (made safe here). */
  readonly responseNote: string | null;
  /** An owner's edited template, rendered with its link lines taken out and split at the link; null for the default words. */
  readonly ownerWords: EstimatorOwnerWords | null;
}

/**
 * An owner's own words for the designed email (`estimatorOwnerWords`): what
 * they wrote before the template's link, which opens the email, and what they
 * wrote after it (a sign-off), which closes it under the quote and the button.
 * Either may be "".
 */
export interface EstimatorOwnerWords {
  readonly opening: string;
  readonly closing: string;
}

const LINK_FREE_QUOTE_LINE = "Use the link in our earlier email to see it, or reply to this one.";

/**
 * The most quote lines an email lists; the rest are counted ("And 12 more
 * lines…") and the total still covers them. Each line is about 1.3 KB of
 * inline-styled HTML, and Gmail cuts an email off past 102 KB ("[Message
 * clipped]"), hiding the button with it.
 */
export const MAX_EMAIL_LINES = 40;

/** A stored value as the HTML may print it: one line, link-shaped text broken. */
const safe = (value: string | null | undefined): string => forEmail(value ?? "", "customer");
/** A variable's value, without the staff emails' "—" for unknown. */
const known = (value: string | undefined): string => (value && value !== "—" ? value : "");

/**
 * The quote's number as the subject and the text show it: the variable, which
 * a host may have mapped ("Q-" over a stored "EST-"), else the stored one.
 */
const shownNumber = (vars: Readonly<Record<string, string>>, stored: string): string => known(vars.estimateNumber).trim() || stored;

function longDate(iso: string | null | undefined, settings: EstimatorSettings, locale: string): string {
  if (!iso) return "";
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(locale, { month: "long", day: "numeric", year: "numeric", timeZone: settings.timeZone }).format(instant);
  } catch {
    return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(instant);
  }
}

/**
 * The customer's quote from the event's snapshot, for when the quote page's
 * own view couldn't be read: the same lines (less the zero adjustments the
 * snapshot keeps for its range), the totals, the business's terms. No monthly
 * lines (their price on a quote is decided where the page reads it).
 */
export function quoteFromSnapshot(estimate: EstimateSnapshot, settings: EstimatorSettings): PublicQuote {
  return {
    status: estimate.status === "approved" || estimate.status === "converted" ? "accepted" : estimate.status === "rejected" ? "declined" : estimate.status === "expired" ? "expired" : "open",
    version: estimate.quoteSequence,
    estimateId: estimate.id,
    number: estimate.number,
    businessName: settings.businessName,
    contactEmail: settings.contactEmail,
    contactPhone: settings.contactPhone,
    brandColor: settings.brandColor,
    currency: estimate.currency,
    locale: settings.locale,
    timeZone: settings.timeZone,
    customerName: estimate.customerName,
    jobAddress: estimate.jobAddress,
    message: estimate.quoteMessage,
    footer: settings.quoteFooter,
    sentAt: estimate.sentAt,
    validUntil: estimate.validUntil,
    respondedAt: estimate.respondedAt,
    responseName: estimate.responseName,
    lines: estimate.lines
      .filter((line) => !(line.kind && line.total === 0))
      .map((line) => ({
        description: line.description,
        details: [...(line.inputsSummary ? [line.inputsSummary] : []), ...line.options],
        quantity: line.quantity,
        total: line.total,
        ...(line.kind ? { kind: line.kind } : {}),
      })),
    subtotal: estimate.subtotal,
    discount: estimate.discount,
    taxRateBp: estimate.taxRateBp,
    taxAmount: estimate.taxAmount,
    total: estimate.total,
    canRespond: false,
    logoUrl: settings.logoUrl ?? null,
    ...(estimate.starter ? { starter: estimate.starter } : {}),
  };
}

/** One monthly line's small print, as the quote page words it. */
function recurringDetails(line: PublicQuoteRecurring): string[] {
  const out: string[] = [];
  if (typeof line.units === "number" && line.unit) out.push(`${line.units} ${line.units === 1 ? line.unit.one : line.unit.many}`);
  const hours = line.includedChangeHours;
  if (typeof hours === "number" && hours > 0) out.push(`${hours} hour${hours === 1 ? "" : "s"} of changes included a month`);
  out.push(line.required === "yes" ? `Required for ${firstTermWords(line.termMonths)}, then month to month` : "Optional");
  return out;
}

const BADGES: Record<PublicQuote["status"], { text: string; tone: EmailTone } | null> = {
  open: null,
  accepted: { text: "Accepted", tone: "success" },
  declined: { text: "Declined", tone: "danger" },
  expired: { text: "Expired", tone: "warning" },
  updating: { text: "Being updated", tone: "neutral" },
};

/** The quote card, and the monthly card under it when the quote has monthly lines. */
function quoteCards(input: EstimatorEmailHtmlInput, quote: PublicQuote, options: { badge: boolean; staff: boolean }): EmailBlock[] {
  const { settings, locale } = input;
  const money = (cents: number) => formatMoney(cents, { currency: quote.currency || settings.currency, locale });
  const accepted = quote.status === "accepted";
  const meta = [
    { label: "Date", value: longDate(quote.sentAt, settings, locale) },
    accepted
      ? { label: "Accepted", value: longDate(quote.respondedAt, settings, locale) }
      : { label: quote.status === "expired" ? "Expired" : "Valid until", value: longDate(quote.validUntil, settings, locale) },
    // The office's emails have the address in the customer's card.
    { label: "Job site", value: options.staff ? "" : known(input.vars.address) },
  ];
  const totals: EmailTotalRow[] = [];
  const showSubtotal = quote.discount > 0 || quote.taxAmount > 0 || quote.subtotal !== quote.total;
  if (showSubtotal) totals.push({ label: "Subtotal", value: money(quote.subtotal) });
  if (quote.discount > 0) totals.push({ label: "Discount", value: `−${money(quote.discount)}` });
  if (quote.taxRateBp > 0 || quote.taxAmount > 0) totals.push({ label: `Sales tax (${pct(quote.taxRateBp)})`, value: money(quote.taxAmount) });
  totals.push({ label: "Total", value: money(quote.total), strong: true });
  const shown = quote.lines.slice(0, MAX_EMAIL_LINES);
  const more = quote.lines.length - shown.length;
  const card: EmailItemsBlock = {
    type: "items",
    title: `Quote ${shownNumber(input.vars, quote.number)}`,
    badge: options.badge ? BADGES[quote.status] : null,
    meta,
    rows: shown.map((line) => ({
      name: safe(line.description),
      details: [
        ...(line.kind === "modifier" ? ["On the feature work"] : line.kind === "minimum" ? ["Brings the price up to the minimum"] : []),
        ...line.details.map(safe),
      ],
      quantity: line.kind ? null : line.quantity,
      // "2 × $200.00": what the amount is for, when one costs a whole number of cents.
      unitAmount:
        !line.kind && Number.isInteger(line.quantity) && line.quantity > 1 && line.total % line.quantity === 0
          ? money(line.total / line.quantity)
          : null,
      amount: money(line.total),
    })),
    totals,
    notes: [
      ...(more > 0 ? [`And ${more} more line${more === 1 ? "" : "s"}, on the quote itself. The total is for every line.`] : []),
      ...(quote.starter ? [safe(quote.starter)] : []),
      ...(quote.footer ? [quote.footer] : []),
    ],
  };
  const blocks: EmailBlock[] = [card];
  if (quote.recurring && quote.recurring.length > 0) {
    const monthly = quote.monthly ?? quote.recurring.reduce((sum, line) => sum + line.monthly, 0);
    blocks.push({
      type: "items",
      title: "Every month",
      rows: quote.recurring.map((line) => ({ name: safe(line.label), details: recurringDetails(line), amount: money(line.monthly) })),
      totals: [{ label: "Per month", value: money(monthly), strong: true }],
      notes: ["Billed monthly, and not part of the total above."],
    });
  }
  return blocks;
}

/** The lead's card: its lines as ranges, the range as the total. */
function leadCard(input: EstimatorEmailHtmlInput, staff: boolean): EmailItemsBlock {
  const { vars, lead, estimate, settings, locale } = input;
  const notes = staff
    ? [lead.rangeNote, vars.rangeWhyLine, vars.readingLine, vars.correctionLine, vars.photoLine, ...lead.notes]
    : [lead.rangeNote, ...lead.notes];
  return {
    type: "items",
    title: `Estimate ${shownNumber(vars, estimate.number)}`,
    meta: [
      { label: "Date", value: longDate(estimate.createdAt, settings, locale) },
      { label: "Job site", value: staff ? "" : known(vars.address) },
    ],
    rows: lead.lines.slice(0, MAX_EMAIL_LINES).map((line) => ({ name: line.name, details: line.details, amount: line.amount })),
    totals: [{ label: "Estimate", value: lead.range, strong: true }],
    notes: [
      ...(lead.lines.length > MAX_EMAIL_LINES ? [`And ${lead.lines.length - MAX_EMAIL_LINES} more, in the estimate. The range is for every line.`] : []),
      ...notes,
    ]
      .map((note) => note ?? "")
      .filter((note) => note.trim() !== ""),
  };
}

/** The customer, for the office: name, email (mailto:), phone (tel:), address, notes. */
function customerDetails(vars: Readonly<Record<string, string>>, withNotes: boolean): EmailBlock {
  const email = known(vars.customerEmail);
  const phone = known(vars.customerPhone);
  const rows: EmailDetailRow[] = [
    { label: "Name", value: known(vars.customerName) },
    { label: "Email", value: email, href: mailtoHref(email) },
    { label: "Phone", value: phone, href: telHref(phone) },
    { label: "Address", value: known(vars.address) },
    ...(withNotes ? [{ label: "Notes", value: known(vars.notes) }] : []),
  ];
  return { type: "details", title: "Customer", rows };
}

/** The business's way to be reached, as a button: an email when it has one, else a call. */
function contactButton(settings: EstimatorSettings, label: string, subject: string): EmailBlock | null {
  const mail = mailtoHref(settings.contactEmail);
  if (mail) return { type: "button", label, url: `${mail}?subject=${encodeURIComponent(subject)}` };
  const phone = settings.contactPhone?.trim();
  const tel = telHref(phone);
  return tel && phone ? { type: "button", label: `Call ${phone}`, url: tel } : null;
}

function greeting(vars: Readonly<Record<string, string>>): EmailBlock {
  return { type: "text", text: `Hi ${vars.firstName || "there"},`, tone: "strong" };
}

/** The opening: the owner's own words when they edited the template, else the designed lines. */
function opening(input: EstimatorEmailHtmlInput, designed: EmailBlock[]): EmailBlock[] {
  return input.ownerWords !== null ? [{ type: "text", text: input.ownerWords.opening }] : designed;
}

/** What the owner wrote after the template's link (a sign-off): last, under the quote and the button. */
function closing(input: EstimatorEmailHtmlInput): EmailBlock[] {
  const words = input.ownerWords?.closing.trim() ?? "";
  return words ? [{ type: "text", text: words }] : [];
}

/**
 * A quote's total in a sentence (the preview line, the opening line): the
 * amount alone, written by the same formatter, from the same quote, as the
 * card's bold total (the card shows the tax). Without a quote, the text's.
 */
function sentenceTotal(input: EstimatorEmailHtmlInput, quote: PublicQuote | null): string {
  return quote ? formatMoney(quote.total, { currency: quote.currency || input.settings.currency, locale: input.locale }) : (input.vars.totalText ?? "");
}

function preheaderFor(input: EstimatorEmailHtmlInput, quote: PublicQuote | null): string {
  const { vars, key } = input;
  // 0.11.0: the card's amount, never the text's variable, so the inbox's
  // preview line writes "$5,000.00" exactly as the card under it does.
  const total = sentenceTotal(input, quote);
  const valid = vars.validUntilText ? ` Good until ${vars.validUntilText}.` : "";
  switch (key) {
    case "estimate_lead_customer":
      return `Your estimate ${vars.estimateNumber}: ${input.lead.range}.`;
    case "estimate_lead_staff":
      return `${known(vars.customerName) || "A customer"} asked for an estimate: ${input.lead.range}.`;
    case "quote_sent":
      return `Quote ${vars.estimateNumber} for ${total}.${valid}`;
    case "quote_follow_up":
      return `Your quote ${vars.estimateNumber} for ${total} is still open.${valid}`;
    case "quote_accepted_customer":
      return `You accepted quote ${vars.estimateNumber} for ${total}.`;
    case "quote_expired_customer":
      return `Quote ${vars.estimateNumber} expired${vars.validUntilText ? ` on ${vars.validUntilText}` : ""}.`;
    case "quote_staff_notice": {
      // The headline's words (`vars.headline`), with the card's amount.
      const who = known(vars.customerName) || "A customer";
      const number = shownNumber(vars, quote?.number ?? "");
      switch (input.notice) {
        case "Quote accepted":
          return `${who} accepted quote ${number} for ${total}. Next: schedule the work.`;
        case "Quote declined":
          return `${who} declined quote ${number}.`;
        case "Quote expired":
          return `Quote ${number} for ${who} expired without an answer. Call them if you'd still like the work.`;
        default:
          return vars.headline || `Quote ${number}`;
      }
    }
  }
}

function blocksFor(input: EstimatorEmailHtmlInput, quote: PublicQuote | null): EmailBlock[] {
  const { key, vars, links, settings } = input;
  const reviewButton = (): EmailBlock =>
    links.quote
      ? { type: "button", label: "Review and accept", url: links.quote, caption: "No account needed. You can accept or decline online." }
      : { type: "text", text: LINK_FREE_QUOTE_LINE, tone: "muted" };
  const staff = key === "estimate_lead_staff" || key === "quote_staff_notice";
  const cards = (badge: boolean) => (quote ? quoteCards(input, quote, { badge, staff }) : []);
  // The total in a sentence: the amount alone (the card under it shows the tax).
  const total = sentenceTotal(input, quote);
  switch (key) {
    case "quote_sent":
      return [
        ...opening(input, [greeting(vars), { type: "text", text: vars.messageLine || "Here's your quote for the work we talked about." }]),
        ...cards(false),
        reviewButton(),
      ];
    case "quote_follow_up":
      return [
        ...opening(input, [
          greeting(vars),
          {
            type: "text",
            text: `Just checking in on the quote we sent${vars.sentDateText ? ` on ${vars.sentDateText}` : ""}.${vars.validUntilText ? ` It's good until ${vars.validUntilText}.` : ""}`,
          },
        ]),
        ...cards(false),
        reviewButton(),
      ];
    case "quote_accepted_customer": {
      const next: EmailBlock | null = links.book
        ? {
            type: "button",
            label: "Pick a time for the work",
            url: links.book,
            ...(links.quote ? { secondary: { label: "View or print your quote", url: links.quote } } : {}),
          }
        : links.quote
          ? { type: "button", label: "View or print your quote", url: links.quote }
          : null;
      return [
        ...opening(input, [
          greeting(vars),
          {
            type: "text",
            text: `Thanks for accepting our quote for ${total}. ${links.book ? "The next step is to pick a time for the work." : "We'll be in touch soon to schedule the work."}`,
          },
        ]),
        ...cards(true),
        ...(next ? [next] : []),
      ];
    }
    case "quote_expired_customer": {
      const ask = contactButton(settings, "Ask for an updated quote", `An updated quote (${vars.estimateNumber})`);
      return [
        ...opening(input, [
          greeting(vars),
          {
            type: "text",
            text: `The quote we sent for ${total} expired${vars.validUntilText ? ` on ${vars.validUntilText}` : ""}. Prices can change, so if you'd still like the work, get in touch and we'll send you an updated one.`,
          },
        ]),
        ...cards(true),
        ...(ask ? [ask] : []),
      ];
    }
    case "estimate_lead_customer":
      return [
        ...opening(input, [greeting(vars), { type: "text", text: "Thanks for asking. Here's the estimate you saw on our website." }]),
        leadCard(input, false),
        // The card's title is the reference; no second line repeating it.
        {
          type: "text",
          text: "This is a ballpark from what you told us. We'll confirm the price once we've seen the job, and we'll be in touch soon.",
          tone: "muted",
        },
      ];
    case "estimate_lead_staff": {
      const who = known(vars.customerName) || "A customer";
      return [
        ...opening(input, [
          { type: "summary", eyebrow: "New lead", title: `${who} asked for an estimate on your website.`, amount: input.lead.range, caption: input.lead.rangeNote },
        ]),
        customerDetails(vars, true),
        leadCard(input, true),
        links.admin
          ? { type: "button", label: "Open the estimate", url: links.admin }
          : { type: "text", text: "Open it in your estimates.", tone: "muted" },
      ];
    }
    case "quote_staff_notice": {
      const who = known(vars.customerName) || "A customer";
      const number = shownNumber(vars, quote?.number ?? "");
      const notice = input.notice;
      const summary: EmailBlock = {
        type: "summary",
        eyebrow: notice ?? "Quote update",
        tone: notice === "Quote accepted" ? "success" : notice === "Quote declined" ? "danger" : notice === "Quote expired" ? "warning" : "neutral",
        title:
          notice === "Quote accepted"
            ? `${who} accepted quote ${number}.`
            : notice === "Quote declined"
              ? `${who} declined quote ${number}.`
              : notice === "Quote expired"
                ? `Quote ${number} for ${who} expired without an answer.`
                : `Quote ${number} for ${who} has changed.`,
        amount: total,
        caption:
          notice === "Quote accepted" ? "Next: schedule the work." : notice === "Quote expired" ? "Call them if you'd still like the work." : null,
      };
      const note = safe(input.responseNote).trim();
      return [
        ...opening(input, [summary]),
        ...(note ? [{ type: "note", label: "Their note", text: note } as EmailBlock] : []),
        customerDetails(vars, false),
        ...cards(true),
        links.admin
          ? { type: "button", label: "Open the quote", url: links.admin }
          : { type: "text", text: "Open it in your estimates.", tone: "muted" },
      ];
    }
  }
}

/** Which emails are about a quote (and show the quote card); the two lead emails show the estimate. */
export function isQuoteEmail(key: EstimatorTemplateKey): boolean {
  return key !== "estimate_lead_customer" && key !== "estimate_lead_staff";
}

/** The HTML part of one estimate email. Pure; never throws on odd data (a missing date or link is left out). */
export function estimatorEmailHtml(input: EstimatorEmailHtmlInput): string {
  const { settings } = input;
  const quote = isQuoteEmail(input.key) ? (input.quote ?? quoteFromSnapshot(input.estimate, settings)) : null;
  const name = settings.businessName.trim();
  // The office's own emails: the business's name alone (its own address and phone tell it nothing).
  const staff = input.key === "estimate_lead_staff" || input.key === "quote_staff_notice";
  return renderEmailDocument({
    title: input.subject,
    preheader: preheaderFor(input, quote),
    lang: input.locale,
    brand: { name, logoUrl: settings.logoUrl, logoWidth: settings.logoWidth ?? null, logoHeight: settings.logoHeight ?? null, color: settings.brandColor },
    blocks: [...blocksFor(input, quote), ...closing(input)],
    footer: staff
      ? { name }
      : {
          name,
          address: settings.businessAddress ?? null,
          phone: settings.contactPhone,
          email: settings.contactEmail,
        },
  });
}
