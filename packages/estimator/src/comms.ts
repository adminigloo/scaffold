/**
 * @adminigloo/estimator/comms — the emails an estimate deserves, delivered
 * through @adminigloo/comms (an OPTIONAL peer: only this entry imports it, so
 * an app that sends its own mail imports the barrel and never needs comms).
 *
 *   const estimatorComms = createEstimatorCommsListener({ db, senders, quoteUrl, adminEstimateUrl, bookUrl });
 *   createEstimatorHandlers({ …, onEvent: estimatorComms.onEvent });
 *   createEstimatorAdminHandlers({ …, onEvent: estimatorComms.onEvent });
 *   // the comms cron:
 *   try {
 *     await runDueMessages(db, senders, { beforeSend: async (row) => (await estimatorComms.beforeSend(row)) ?? "send" });
 *   } finally {
 *     await estimatorComms.redactSent();
 *   }
 *
 * WHAT GOES OUT, per event (section 7.1 of the 0.3 contract): the customer's
 * copy of their estimate and a new-lead notice to the office; the quote with
 * its link; a follow-up when nobody answers, withdrawn the moment they do; a
 * thank-you with the next step when they accept; a note when it expires; and
 * an office notice when a customer accepts or declines, or a quote lapses.
 *
 * THE QUOTE'S TERMS GO OUT WITH A QUOTE (0.11.0). The customer's copy of a
 * lead is unreviewed: it says the starter in the public words the price card
 * showed (`publicStarter`), never the quote's wording and the change rate it
 * names. The office's notice, and every email about a quote that was sent,
 * keep the quote's wording (`starter`) as before.
 *
 * THE COMMS TENANT IS THE ESTIMATOR TENANT: templates, sends and the queue all
 * use `event.tenantId`.
 *
 * WHO GETS THE OFFICE EMAIL (Tenancy 2b-1, D6). Without `officeRecipients`,
 * 2a's rule exactly: the business's saved `leadNotifyEmails`, else the
 * host's `staffEmails`, through `sendNow`. With it, the host's alerts decide
 * (the one Alert settings screen), each email goes through `deliverNow`, and
 * its outcome is told to `officeSent`, so a failed lead email goes back to
 * the alerts cron instead of being lost (review BO-02).
 *
 * NO KEY SITS IN A TABLE. A quote link is a key to the customer's quote.
 *   - An email sent now gets a freshly minted token; right after the send,
 *     that one `comms_messages` row is rewritten with the token replaced by
 *     ":token". The plaintext sits in the delivery log only between the
 *     insert and that update.
 *   - The follow-up is QUEUED without a link (it sits in `comms_scheduled`
 *     for days). At send time `beforeSend` mints a token and injects the link,
 *     and `redactSent()` — run right after `runDueMessages`, in a `finally` —
 *     scrubs it from the delivery log, and sweeps the recent log for any token
 *     a crashed run left behind.
 */

import {
  cancelScheduled,
  commsMessages,
  commsScheduled,
  commsTemplates,
  // CONTRACT: comms 0.4's `deliverNow(db, input, senders) → { message, retryable }`
  // (contract 12.2), built by the platform builder. The office emails go
  // through it when `officeRecipients` is given (10.2, review BO-02).
  deliverNow,
  enqueueMessage,
  renderTemplate,
  sendNow,
  type BeforeSendResult,
  type CommsSenders,
  type EmailHtmlRenderer,
  type ScheduledRow,
} from "@adminigloo/comms";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { estimatorOfficeNotice } from "./alerts.js";
import { estimatorEmailHtml, isQuoteEmail, type EstimateLeadWords, type EstimatorOwnerWords, type EstimatorStaffNoticeKind } from "./email-html.js";
import { getEstimateDetail, getEstimateRow, staffDetailOf, type EstimateStaffDetail } from "./estimates.js";
import { loadSnapshots, type EstimatorEvent, type EstimatorEventListener } from "./events.js";
import { insertQuoteToken, issueQuoteToken, peekQuote } from "./quotes.js";
import { resolveEstimatorSettings, type EstimatorCompany } from "./company.js";
import { formatMoney, type EstimatorSettings } from "./settings.js";
import { pct } from "./build.js";
import { assumptionForEmail } from "./recipes.js";
import { forEmail, greetingName } from "./text.js";
import type { EstimatorDb } from "./types.js";
import { firstTermWords } from "./estimate-rules.js";
import type { EstimateRecurringWire, EstimateSnapshot, PublicQuote } from "./wire.js";

export type { EstimateStaffDetail } from "./estimates.js";
export { estimatorEmailHtml, isQuoteEmail, quoteFromSnapshot } from "./email-html.js";
export type { EstimateLeadWords, EstimatorEmailHtmlInput, EstimatorOwnerWords, EstimatorStaffNoticeKind } from "./email-html.js";

/**
 * What an office email is the copy of (Tenancy 2b-1, contract 3.4): handed to
 * `officeRecipients` and `officeSent`, so the host's alerts can claim the
 * email of exactly the alert rows the mapper (`estimatorAlertsFor`) wrote.
 * `kind` and `dedupeKey` come from the same function the mapper uses
 * (`estimatorOfficeNotice`).
 */
export interface EstimatorOfficeNotice {
  readonly tenantId: string;
  /** The alert kind this email is the copy of (contract 10.1). */
  readonly kind: string;
  /** The same key the alert mapper writes for this fact (D6, D7). */
  readonly dedupeKey: string;
  readonly eventId: string;
  /** Always [] for the estimator: nobody is assigned to an estimate (3.4). */
  readonly assignedUserIds: readonly string[];
}

/** How one office email ended, per address, as `deliverNow` answered (contract 3.4). */
export interface EstimatorOfficeSendResult {
  readonly to: string;
  readonly status: "sent" | "skipped" | "failed";
  readonly retryable: boolean;
}

/**
 * A send the listener stopped waiting for (`sendTimeoutMs`). Its own name, so
 * an office email that timed out (it may have gone) is told apart from one
 * that failed before anything left: only the second may be retried.
 */
class SendTimedOutError extends Error {
  readonly name = "SendTimedOutError";
}

/** Addresses as a host answered them: strings only, blanks dropped. */
function cleanAddresses(list: readonly unknown[] | null | undefined): string[] {
  return Array.isArray(list) ? list.filter((to): to is string => typeof to === "string" && to.trim() !== "") : [];
}

/** comms' log status, as the three words `officeSent` hears. Anything else is a failure. */
function sendStatus(status: string): EstimatorOfficeSendResult["status"] {
  return status === "sent" || status === "skipped" ? status : "failed";
}

/** The comms `refType` every queued estimate message is tagged with (`refId` = the estimate id). */
export const ESTIMATOR_COMMS_REF_TYPE = "estimator_estimate";

export type EstimatorTemplateKey =
  | "estimate_lead_customer"
  | "estimate_lead_staff"
  | "quote_sent"
  | "quote_follow_up"
  | "quote_accepted_customer"
  | "quote_expired_customer"
  | "quote_staff_notice";

/**
 * The default emails, plain text with `{{variables}}`. They speak as the
 * business and promise nothing the package can't see happen. Inserted once per
 * tenant if absent (`ensureTemplates`), so an owner's edits in the comms admin
 * are never overwritten. A line that is only a variable may render empty (no
 * reading, no corrections); the HTML part folds the blank paragraph away.
 */
export const ESTIMATOR_EMAIL_TEMPLATES: ReadonlyArray<{
  key: EstimatorTemplateKey;
  audience: "customer" | "staff";
  subject: string;
  body: string;
}> = Object.freeze([
  {
    key: "estimate_lead_customer",
    audience: "customer",
    subject: "Your estimate from {{businessName}} ({{estimateNumber}})",
    body: [
      "Hi {{firstName}},",
      "",
      "Thanks for asking. Here's the estimate you saw on our website:",
      "",
      "{{lineSummary}}",
      "",
      "{{estimateLine}}",
      "{{assumptionLine}}",
      "",
      "This is a ballpark from what you told us. We'll confirm the price once we've seen the job, and we'll be in touch soon.",
      "",
      "Your reference: {{estimateNumber}}",
      "",
      "{{contactLine}}",
      "",
      "{{businessName}}",
    ].join("\n"),
  },
  {
    key: "estimate_lead_staff",
    audience: "staff",
    subject: "New lead: {{customerName}}, {{rangeText}} ({{estimateNumber}})",
    body: [
      "{{customerName}} asked for an estimate on your website.",
      "",
      "{{lineSummary}}",
      "",
      "{{estimateLine}}",
      "{{rangeWhyLine}}",
      "{{readingLine}}",
      "{{correctionLine}}",
      "{{photoLine}}",
      "",
      "Who: {{customerName}}",
      "Email: {{customerEmail}}",
      "Phone: {{customerPhone}}",
      "Where: {{address}}",
      "Notes: {{notes}}",
      "",
      "{{adminLine}}",
    ].join("\n"),
  },
  {
    key: "quote_sent",
    audience: "customer",
    subject: "Your quote from {{businessName}} ({{estimateNumber}})",
    body: [
      "Hi {{firstName}},",
      "",
      "{{messageLine}}",
      "",
      "Total: {{totalText}}",
      "Good until: {{validUntilText}}",
      "",
      "{{quoteLine}}",
      "",
      "{{contactLine}}",
      "",
      "{{businessName}}",
    ].join("\n"),
  },
  {
    key: "quote_follow_up",
    audience: "customer",
    subject: "Following up on your quote {{estimateNumber}}",
    body: [
      "Hi {{firstName}},",
      "",
      "Just checking in on the quote we sent on {{sentDateText}} for {{totalText}}. It's good until {{validUntilText}}.",
      "",
      "{{quoteLine}}",
      "",
      "{{contactLine}}",
      "",
      "{{businessName}}",
    ].join("\n"),
  },
  {
    key: "quote_accepted_customer",
    audience: "customer",
    subject: "Thanks, you've accepted quote {{estimateNumber}}",
    body: [
      "Hi {{firstName}},",
      "",
      "Thanks for accepting our quote for {{totalText}}.",
      "",
      "{{nextStepLine}}",
      "",
      "{{quoteLine}}",
      "",
      "{{contactLine}}",
      "",
      "{{businessName}}",
    ].join("\n"),
  },
  {
    key: "quote_expired_customer",
    audience: "customer",
    subject: "Your quote {{estimateNumber}} has expired",
    body: [
      "Hi {{firstName}},",
      "",
      "The quote we sent for {{totalText}} expired on {{validUntilText}}. Prices can change, so if you'd still like the work, get in touch and we'll send you an updated one.",
      "",
      "{{contactLine}}",
      "",
      "{{businessName}}",
    ].join("\n"),
  },
  {
    key: "quote_staff_notice",
    audience: "staff",
    subject: "{{subjectTag}}: {{customerName}}, {{estimateNumber}}",
    body: [
      "{{headline}}",
      "",
      "Total: {{totalText}}",
      "{{responseNoteLine}}",
      "",
      "Who: {{customerName}}",
      "Email: {{customerEmail}}",
      "Phone: {{customerPhone}}",
      "Where: {{address}}",
      "",
      "{{adminLine}}",
    ].join("\n"),
  },
]);

// --- Variables -----------------------------------------------------------------------

export interface EstimatorEmailVarsOptions {
  /** The customer's quote link for THIS message, or null (a lead, a queued follow-up, a staff notice). */
  quoteUrl: string | null;
  /** The estimate in the admin, for staff emails. */
  adminUrl?: string | undefined;
  /** The accepted email's next step ("Pick a time for the work here: …"). */
  bookUrl?: string | null | undefined;
  /** Default: the settings' locale. */
  locale?: string | undefined;
  /** Who reads it. An unknown value is "—" in a staff email and nothing in a customer's. Default "customer". */
  audience?: "customer" | "staff";
  /** What a staff email adds and an event never carries: the photo count, each line's reading and corrections. */
  staffDetail?: EstimateStaffDetail | null;
}

const LINK_FREE_QUOTE_LINE = "Use the link in our earlier email to see it, or reply to this one.";

function contactLineFor(settings: Pick<EstimatorSettings, "contactPhone" | "contactEmail">): string {
  const phone = settings.contactPhone?.trim();
  const email = settings.contactEmail?.trim();
  if (phone && email) return `Questions? Call ${phone} or email ${email}.`;
  if (phone) return `Questions? Call ${phone}.`;
  if (email) return `Questions? Email ${email}.`;
  return "";
}

function longDate(iso: string | null, settings: EstimatorSettings, locale: string): string {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat(locale, { month: "long", day: "numeric", year: "numeric", timeZone: settings.timeZone }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
  }
}

type StaffNoticeKind = "Quote accepted" | "Quote declined" | "Quote expired";

/** The staff notice an event warrants, or null. Never for a change staff made themselves. */
function staffNoticeKind(event: EstimatorEvent): StaffNoticeKind | null {
  if (event.type === "quote.expired") return "Quote expired";
  if (event.actor.type !== "customer") return null;
  if (event.type === "quote.accepted") return "Quote accepted";
  if (event.type === "quote.declined") return "Quote declined";
  return null;
}

/**
 * Every template variable for one event, as strings (pure). Exported for
 * tests and for a host that sends through its own mailer. Every variable any
 * template uses is present (possibly empty), so a send records no missing
 * variables.
 *
 * WHAT A CUSTOMER TYPED IS NEVER A LINK — in ANY email. The name, phone,
 * address and notes come from an anonymous form; the customer's copy goes to
 * an address nobody verified, from the business's domain, and the office's
 * notice is one an attacker can fill with "your account is suspended, sign in
 * at https://…" (review ADV-8). Every value a visitor typed is one line with
 * any link-shaped text broken (`forEmail(…, "customer")`), whoever reads it;
 * staff can still read the address. The line's name is the product's (a
 * visitor can't name a line, review ADV-1) and is treated the same way. The
 * greeting uses the first name only when it looks like one ("there"
 * otherwise).
 */
export function estimatorEmailVars(
  event: EstimatorEvent,
  settings: EstimatorSettings,
  options: EstimatorEmailVarsOptions,
): Record<string, string> {
  return estimatorEmailParts(event, settings, options).vars;
}

/**
 * `estimatorEmailVars`, plus what the designed HTML part shows that a
 * variable can't carry (0.11): a lead's lines, its range and the notes under
 * it, worded exactly as the text email words them. Pure.
 */
export function estimatorEmailParts(
  event: EstimatorEvent,
  settings: EstimatorSettings,
  options: EstimatorEmailVarsOptions,
): { vars: Record<string, string>; lead: EstimateLeadWords } {
  const locale = options.locale ?? settings.locale;
  const money = { currency: event.data.estimate.currency || settings.currency, locale };
  const audience = options.audience === "staff" ? "staff" : "customer";
  const staff = audience === "staff";
  const unknown = staff ? "—" : "";
  // Anything a visitor typed: one line, and never a link, in every email.
  const typed = (value: string | null | undefined): string => forEmail(value ?? "", "customer");
  const estimate = event.data.estimate;
  const customerName = typed(estimate.customerName);
  const who = customerName || "A customer";

  const whole = (cents: number) => formatMoney(cents, money, true);
  const exact = (cents: number) => formatMoney(cents, money);
  const single = estimate.rangeLow === estimate.rangeHigh;
  const rangeText = single ? whole(estimate.rangeLow) : `${whole(estimate.rangeLow)} – ${whole(estimate.rangeHigh)}`;
  const taxed = estimate.taxRateBp > 0;
  // 0.10: a line priced on the call. "part": the range is for the parts
  // priced here, and says so; "all": there's no range yet.
  const onCallNames = estimate.lines.filter((line) => line.onCall).map((line) => typed(line.description));
  const onCallList = onCallNames.length <= 1 ? (onCallNames[0] ?? "") : `${onCallNames.slice(0, -1).join(", ")} and ${onCallNames[onCallNames.length - 1]}`;
  const baseEstimateLine =
    estimate.onCall === "all"
      ? `Estimate: priced on the call${onCallList ? ` (${onCallList})` : ""}.`
      : estimate.onCall === "part"
        ? `Estimate: ${rangeText} for the parts priced here${taxed ? `, plus ${pct(estimate.taxRateBp)} sales tax` : ""}; ${onCallList} ${onCallNames.length === 1 ? "is" : "are"} extra, priced on the call.`
        : taxed
          ? `Estimate: ${rangeText}, plus ${pct(estimate.taxRateBp)} sales tax.`
          : `Estimate: ${rangeText}.`;
  // 0.10: the monthly lines and the starter's terms, only when the estimate has them
  // (the templates are unchanged, so every other email reads as it did). The
  // warranty is the one the estimate's terms kept, never the rules as they are now.
  // A monthly line that waits for a price (`pending`: nothing priced here
  // yet) names no amount: on an estimate priced on the call, the upkeep
  // "follows the price agreed on the call"; otherwise it isn't said.
  // 0.11.0: the starter in the QUOTE's words names the change rate, which is
  // for the office and for a quote a customer was sent (decision 6). A
  // customer's email about an estimate no quote has gone out for (the lead's
  // copy, unreviewed) says the starter in the public words the price card
  // showed them, or nothing when the snapshot has none.
  const starterSentence = staff || estimate.sentAt !== null ? estimate.starter : estimate.publicStarter;
  const termSentences = [
    ...(estimate.recurring ?? []).flatMap((line) =>
      estimate.onCall === "all" || line.pending === true
        ? estimate.onCall === "all" && line.kind === "percent_of_one_time"
          ? [`${line.label} follows the price agreed on the call.`]
          : []
        : [recurringSentence(line, estimate.warrantyDays ?? null, whole, estimate.onCall === "part")],
    ),
    ...(starterSentence ? [starterSentence] : []),
  ];
  const estimateLine = termSentences.length > 0 ? [baseEstimateLine, ...termSentences].join(" ") : baseEstimateLine;
  const totalText = taxed ? `${exact(estimate.total)}, including ${exact(estimate.taxAmount)} sales tax` : exact(estimate.total);

  // 0.10: the minimum is in the range itself, not a line of work.
  const workLines = estimate.lines.filter((line) => line.kind !== "minimum");
  const lineAmount = (line: (typeof workLines)[number]): string =>
    line.included
      ? "no charge"
      : line.onCall
        ? "priced on the call"
        : line.total === 0 && line.lowTotal === 0 && line.highTotal === 0
          ? "priced after a look"
          : line.lowTotal === line.highTotal
            ? whole(line.total)
            : `${whole(line.lowTotal)} – ${whole(line.highTotal)}`;
  const lineSummary = workLines
    .map((line) => {
      let text = `• ${typed(line.description)}`;
      if (line.inputsSummary) text += `: ${line.inputsSummary}`;
      if (line.options.length > 0) text += ` (${line.options.join(", ")})`;
      return `${text}, ${lineAmount(line)}`;
    })
    .join("\n");
  const assumptions: string[] = [];
  // An email has no field to type a height into: "measure one step and enter
  // it" becomes "reply with the height of one step" (review EST-R14).
  for (const line of estimate.lines) {
    const said = line.assumption ? assumptionForEmail(line.assumption) : null;
    if (said && !assumptions.includes(said)) assumptions.push(said);
  }

  const detail = options.staffDetail ?? null;
  const readingLine = staff && detail
    ? detail.lines
        .filter((line) => line.reading)
        .map((line) => `From the photo: ${line.reading?.lines.join(" ")} (${line.reading?.confidence} confidence).`)
        .join("\n")
    : "";
  const corrections = staff && detail ? detail.lines.flatMap((line) => line.corrections) : [];
  const correctionLine =
    corrections.length > 0
      ? `The customer changed: ${corrections.map((c) => `${c.label.toLowerCase()} ${c.from} → ${c.to ?? "nothing"}`).join(", ")}.`
      : "";
  const photoCount = detail?.photoCount ?? estimate.photoCount;
  // Not "attached": the email carries no file; the photos are on the estimate (review EST-R14).
  const photoLine =
    staff && photoCount > 0 ? `${photoCount} photo${photoCount === 1 ? ": see it" : "s: see them"} on the estimate.` : "";
  const rangeWhyLine = staff && !single && estimate.rangeReasons.length > 0 ? `Why it's a range: ${estimate.rangeReasons.join("; ")}.` : "";

  const kind = staffNoticeKind(event);
  const headline =
    kind === "Quote accepted"
      ? `${who} accepted quote ${estimate.number} for ${totalText}. Next: schedule the work.`
      : kind === "Quote declined"
        ? `${who} declined quote ${estimate.number}.`
        : kind === "Quote expired"
          ? `Quote ${estimate.number} for ${who} expired without an answer. Call them if you'd still like the work.`
          : `Quote ${estimate.number} for ${who} has changed.`;
  const note = event.data.note?.trim();

  // The designed email's lead card (0.11): the same lines, amounts and
  // sentences as `lineSummary` and `estimateLine`, split into a card's parts.
  const onCallVerb = onCallNames.length === 1 ? "is" : "are";
  const lead: EstimateLeadWords = {
    lines: workLines.map((line) => ({
      name: typed(line.description),
      details: [...(line.inputsSummary ? [typed(line.inputsSummary)] : []), ...line.options.map(typed)],
      amount: lineAmount(line).replace(/^./, (first) => first.toUpperCase()),
    })),
    range: estimate.onCall === "all" ? "Priced on the call" : rangeText,
    rangeNote:
      estimate.onCall === "all"
        ? onCallList
          ? `${onCallList} ${onCallVerb} priced on the call.`
          : null
        : estimate.onCall === "part"
          ? `For the parts priced here${taxed ? `, plus ${pct(estimate.taxRateBp)} sales tax` : ""}; ${onCallList} ${onCallVerb} extra, priced on the call.`
          : taxed
            ? `Plus ${pct(estimate.taxRateBp)} sales tax.`
            : null,
    notes: [...termSentences, ...(assumptions.length > 0 ? [assumptions.join(" ")] : [])],
  };

  const vars: Record<string, string> = {
    firstName: greetingName(estimate.customerName),
    customerName: customerName || unknown,
    customerEmail: estimate.customerEmail?.trim() || unknown,
    customerPhone: typed(estimate.customerPhone) || unknown,
    address: typed(estimate.jobAddress) || unknown,
    notes: typed(estimate.notes) || unknown,
    businessName: settings.businessName.trim() || unknown,
    estimateNumber: estimate.number,
    rangeText,
    estimateLine,
    totalText,
    lineSummary,
    assumptionLine: assumptions.join(" "),
    rangeWhyLine,
    readingLine,
    correctionLine,
    photoLine,
    adminLine: options.adminUrl ? `Open it: ${options.adminUrl}` : "Open it in your estimates.",
    quoteUrl: options.quoteUrl ?? "",
    // An ACCEPTED quote is not asked about again (review T2A-BO-12): the
    // customer who just said yes reads where to see or print what they
    // accepted, never "accept or decline it here".
    quoteLine: options.quoteUrl
      ? estimate.status === "approved" || estimate.status === "converted"
        ? `See or print the quote you accepted here, no account needed:\n${options.quoteUrl}`
        : `See the details and accept or decline it here, no account needed:\n${options.quoteUrl}`
      : LINK_FREE_QUOTE_LINE,
    validUntilText: longDate(estimate.validUntil, settings, locale),
    sentDateText: longDate(estimate.sentAt, settings, locale),
    messageLine: estimate.quoteMessage?.trim() || "Here's your quote for the work we talked about.",
    nextStepLine: options.bookUrl ? `Pick a time for the work here: ${options.bookUrl}` : "We'll be in touch soon to schedule the work.",
    contactLine: contactLineFor(settings),
    subjectTag: kind ?? "Quote update",
    headline,
    responseNoteLine: note ? `Their note: "${typed(note)}"` : "",
  };
  return { vars, lead };
}

/** A template body as compared: LF line ends, no trailing spaces, no blank edges. */
function comparableBody(body: string): string {
  return body
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trim();
}

const DEFAULT_BODIES: ReadonlyMap<string, string> = new Map(ESTIMATOR_EMAIL_TEMPLATES.map((template) => [template.key, comparableBody(template.body)]));

/** A template line that carries a raw link: where the designed email's button goes. */
const LINK_PLACEHOLDER = /\{\{\s*(?:quoteLine|quoteUrl|adminLine)\s*\}\}/;
/** The same, counting the accepted email's next step when it carries the booking link. */
const LINK_OR_BOOKING_PLACEHOLDER = /\{\{\s*(?:quoteLine|quoteUrl|adminLine|nextStepLine)\s*\}\}/;

/**
 * The owner's own words for the designed email (0.11), or null when the
 * template is still the default this package inserted (`ensureTemplates`).
 * An owner who edited an estimate email in Messages sees their words in the
 * HTML part too: the template rendered with the lines that carry a raw link
 * taken out (`quoteLine`, `adminLine`, `quoteUrl`, and the next step when it
 * is the booking link), because the designed email's button carries the
 * link. Split at the first of those lines: the words before it open the
 * email, the words after it (a sign-off) close it, under the quote and the
 * button. A template with no link line opens with all of it. Pure.
 */
export function estimatorOwnerWords(
  key: EstimatorTemplateKey,
  templateBody: string,
  vars: Readonly<Record<string, string>>,
  links: { readonly book: string | null },
): EstimatorOwnerWords | null {
  if (DEFAULT_BODIES.get(key) === comparableBody(templateBody)) return null;
  const linkFree: Record<string, string> = {
    ...vars,
    quoteUrl: "",
    quoteLine: "",
    adminLine: "",
    // The booking link is the button ("Pick a time for the work").
    nextStepLine: links.book ? "" : (vars.nextStepLine ?? ""),
  };
  const body = templateBody.replace(/\r\n?/g, "\n");
  const at = body.search(links.book ? LINK_OR_BOOKING_PLACEHOLDER : LINK_PLACEHOLDER);
  const words = (part: string) =>
    renderTemplate(part, linkFree)
      .replace(/[ \t]+$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  return at < 0 ? { opening: words(body), closing: "" } : { opening: words(body.slice(0, at)), closing: words(body.slice(at)) };
}

/**
 * The variables a send's subject and text were finally rendered with (comms
 * 0.7's `EmailHtmlContext.vars`), over the ones this listener built: a queued
 * follow-up's are merged by comms, and a host may map them in its own
 * `beforeSend` wrapper (a dealer's "Q-" numbers). The HTML part reads these,
 * so it says what the text says. Numbers become text; null and undefined, "".
 */
function varsAsSent(built: Readonly<Record<string, string>>, sent: Readonly<Record<string, unknown>> | undefined): Record<string, string> {
  const out: Record<string, string> = { ...built };
  if (!sent || typeof sent !== "object") return out;
  for (const [key, value] of Object.entries(sent)) {
    if (typeof value === "string") out[key] = value;
    else if (typeof value === "number" && Number.isFinite(value)) out[key] = String(value);
    else if (value === null || value === undefined) out[key] = "";
  }
  return out;
}

/**
 * One monthly line in words (0.10): "Care plan after the 30-day warranty:
 * $250 – $500/mo, 1–2 hours of changes included; declinable after the
 * warranty." A first term required below a price reads "required for the
 * first year if the final price is under $8,000", the same words as the price
 * card and a starter's `{upkeepTerm}`. `forParts`: the estimate has a line
 * priced on the call, so the amount is for the parts priced here.
 */
export function recurringSentence(line: EstimateRecurringWire, warrantyDays: number | null, whole: (cents: number) => string, forParts = false): string {
  const span = line.monthlyLow === line.monthlyHigh ? whole(line.monthlyLow) : `${whole(line.monthlyLow)} – ${whole(line.monthlyHigh)}`;
  const warranty = warrantyDays !== null && warrantyDays > 0 ? ` after the ${warrantyDays}-day warranty` : "";
  if (line.kind === "per_unit_monthly") {
    const units = line.units ?? 1;
    const unit = line.unit ? (units === 1 ? line.unit.one : line.unit.many) : null;
    return `${line.label}: ${span}/mo${unit ? ` (${units} ${unit})` : ""}.`;
  }
  const hours = line.includedChangeHours;
  const hoursText = hours
    ? `, ${hours.low === hours.high ? hours.low : `${hours.low}–${hours.high}`} hour${hours.high === 1 ? "" : "s"} of changes included`
    : "";
  const first = firstTermWords(line.termMonths);
  const declinable = warranty ? "declinable after the warranty" : "month to month";
  const term =
    line.required === "yes"
      ? `required for ${first}, then month to month`
      : line.required === "if_under" && line.requiredBelowCents !== null
        ? `required for ${first} if the final price is under ${whole(line.requiredBelowCents)}`
        : declinable;
  return `${line.label}${warranty}${forParts ? ", for the parts priced here" : ""}: ${span}/mo${hoursText}; ${term}.`;
}

// --- When follow-ups can actually go out --------------------------------------------------

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * HOUR_MS;

/** When the comms cron runs: once a day at a UTC time, or every N minutes (scheduling's `reminderRuns`). */
export type FollowUpRuns = { dailyAtUtc: string } | { everyMinutes: number };

/**
 * COPIED FROM @adminigloo/scheduling's comms.ts (`lastRunAtOrBefore`); change
 * both or neither. The last run of the comms cron at or before `instant`: a
 * follow-up due at 16:00Z on a cron that runs at 14:00Z goes out at 14:00Z the
 * same day (a little early) rather than the next day.
 */
export function lastRunAtOrBefore(instant: Date, runs: FollowUpRuns): Date {
  if ("everyMinutes" in runs) {
    const step = Math.max(1, Math.trunc(runs.everyMinutes)) * MINUTE_MS;
    return new Date(Math.floor(instant.getTime() / step) * step);
  }
  const match = /^(\d{1,2}):(\d{2})$/.exec(runs.dailyAtUtc.trim());
  if (!match) return instant;
  const sameDay = Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth(), instant.getUTCDate(), Number(match[1]), Number(match[2]));
  return new Date(sameDay <= instant.getTime() ? sameDay : sameDay - DAY_MS);
}

/** When a quote's follow-up goes: `sentAt + followUpDays`, on the last cron run at or before it. */
export function followUpSendAt(sentAt: Date, followUpDays: number, runs?: FollowUpRuns): Date {
  const target = new Date(sentAt.getTime() + followUpDays * DAY_MS);
  return runs ? lastRunAtOrBefore(target, runs) : target;
}

// --- The listener ----------------------------------------------------------------------------

export interface EstimatorCommsOptions {
  /** The comms tables live in the same database as the estimates. */
  db: EstimatorDb;
  senders: CommsSenders;
  /** The customer's quote page for a token. May be async (Tenancy 2a: the host looks the company's web address up). */
  quoteUrl: (token: string, tenantId: string) => string | Promise<string>;
  /** The estimate in the admin, in staff emails. May be async. */
  adminEstimateUrl?: (estimateId: string, tenantId: string) => string | Promise<string>;
  /** The accepted email's next step (scheduling's booking page with the estimate). May be async. */
  bookUrl?: (estimate: EstimateSnapshot, tenantId: string) => string | null | Promise<string | null>;
  /**
   * Who gets staff emails when the business saved no `leadNotifyEmails`. A
   * function answers per tenant (Tenancy 2a, D8: each company's own inbox,
   * never the platform owner's address), called once per event that sends a
   * staff email.
   */
  staffEmails?: readonly string[] | ((tenantId: string) => readonly string[] | Promise<readonly string[]>);
  /**
   * Who gets each office email (a new lead, a quote answered or lapsed), when
   * the host routes them through its alerts (Tenancy 2b-1, D6): the ONE place
   * an owner chose who hears about new work. When given it decides: the
   * saved `leadNotifyEmails` are not read, and `[]` sends no office email
   * (the people chose the app only, or the email was already claimed: the
   * same event handed over twice is never two emails for one lead). A throw
   * is reported (step "office-recipients") and the listener falls back to
   * `staffEmails` (the host's business address) so the office still hears
   * (review BO-02).
   *
   * Each office email then goes through comms' `deliverNow` (not `sendNow`),
   * keeping 2a's template, variables, reply-to and idempotency key, so its
   * outcome can be told to `officeSent`.
   */
  officeRecipients?: (notice: EstimatorOfficeNotice) => readonly string[] | Promise<readonly string[]>;
  /**
   * Told, per address, how each office email ended, after `deliverNow`
   * answered: the host turns a `failed` and retryable one back into an alert
   * email the alerts cron sends (`alerts.releaseClaim`). NOT told about a send
   * that hit `sendTimeoutMs` (it may have gone): that is reported (step
   * "office-timeout"). Awaited inside its own step: a throw is reported (step
   * "office-sent") and changes nothing. Only used with `officeRecipients`.
   */
  officeSent?: (notice: EstimatorOfficeNotice, result: EstimatorOfficeSendResult) => void | Promise<void>;
  /**
   * The business as its customers know it, from the host's company profile
   * (Tenancy 2a, D5): settings are read through `resolveEstimatorSettings`,
   * so `{{businessName}}`, the contact lines and every date are the company's.
   */
  company?: (tenantId: string) => EstimatorCompany | null | Promise<EstimatorCompany | null>;
  /** Default: the settings' locale. */
  locale?: string;
  /** Queue a follow-up after each sent quote. Default true (and `followUpDays` > 0). */
  followUps?: boolean;
  /** When the comms cron runs (`{ dailyAtUtc: "14:00" }`, `{ everyMinutes: 15 }`). Default: the exact instant. */
  followUpRuns?: FollowUpRuns;
  /** Longest a single send may hold up the request that caused it, in ms. Default 10000; 0 waits for ever. */
  sendTimeoutMs?: number;
  now?: () => Date;
  /** Told about each step that failed. The listener never throws. Default `console.error`. */
  onError?: (error: unknown, context: { estimateId: string; eventId?: string; step: string }) => void;
}

export interface EstimatorCommsListener {
  /** Hand to the handlers' (or any writer's) `onEvent`. Never throws. */
  onEvent: EstimatorEventListener;
  /** For `runDueMessages`' `beforeSend`: null → not an estimator row (decide it yourself, usually "send"). */
  beforeSend(row: ScheduledRow): Promise<BeforeSendResult | null>;
  /** Run right after `runDueMessages`, in a `finally`: scrubs every quote link from the delivery log. */
  redactSent(): Promise<number>;
  /** Insert the seven templates for a tenant if absent; returns how many were added. */
  ensureTemplates(tenantId: string): Promise<number>;
  /** Check the comms tables are there, at startup or in a health check: a plain sentence when they aren't. */
  verify(): Promise<void>;
}

/** What a host sees when the comms migration never ran. */
export const COMMS_TABLES_MISSING =
  "The @adminigloo/comms tables (comms_templates, comms_messages, comms_scheduled) aren't in this database, so no estimate email can be sent. Generate and run the comms migration beside the estimator one (see the estimator README).";

function isMissingTable(error: unknown): boolean {
  const text = error instanceof Error ? `${error.message} ${String((error as { cause?: unknown }).cause ?? "")}` : String(error);
  return /comms_(templates|messages|scheduled)/.test(text) && /does not exist|no such table|undefined table/i.test(text);
}

/** A quote token as it appears in a link: 43 base64url characters, alone. (UUIDv7 ids are 36 with dashes: never matched.) */
const TOKEN_IN_TEXT = "(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])";
/** How far back `redactSent` sweeps the delivery log for a link a crashed run left behind. */
const SWEEP_DAYS = 14;

/**
 * The comms wiring for estimate events: which email goes to whom, the
 * follow-up queue, and the key-free delivery log. Each step — the withdrawal,
 * each send, the queueing — runs in its own try/catch and reports through
 * `onError`, so one failure doesn't stop the others and `onEvent` never
 * rejects. The follow-up is WITHDRAWN FIRST, before any send.
 */
export function createEstimatorCommsListener(options: EstimatorCommsOptions): EstimatorCommsListener {
  const { db } = options;
  const ensured = new Set<string>();
  const minted: Array<{ tenantId: string; scheduledId: string; token: string }> = [];
  const clock = () => options.now?.() ?? new Date();
  const timeoutMs = options.sendTimeoutMs ?? 10_000;
  const templateKeys = ESTIMATOR_EMAIL_TEMPLATES.map((template) => template.key);

  const report = (error: unknown, context: { estimateId: string; eventId?: string; step: string }) => {
    try {
      if (options.onError) options.onError(error, context);
      else console.error("[@adminigloo/estimator/comms] an email step failed", context, error);
    } catch {
      /* a broken reporter must not break the listener */
    }
  };
  const step = async (name: string, estimateId: string, eventId: string | undefined, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      report(error, { estimateId, ...(eventId ? { eventId } : {}), step: name });
    }
  };
  /** A send that may take no longer than `timeoutMs`; a late one finishes in the background. */
  const bounded = <T>(work: Promise<T>, label: string): Promise<T> => {
    if (!(timeoutMs > 0)) return work;
    work.catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new SendTimedOutError(`${label} took longer than ${timeoutMs} ms; left to finish in the background`)), timeoutMs);
    });
    return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
  };

  async function ensureTemplates(tenantId: string): Promise<number> {
    let added: Array<{ id: string }>;
    try {
      added = (await db
        .insert(commsTemplates)
        .values(
          ESTIMATOR_EMAIL_TEMPLATES.map((template) => ({
            tenantId,
            key: template.key,
            channel: "email",
            subject: template.subject,
            body: template.body,
          })),
        )
        .onConflictDoNothing({ target: [commsTemplates.tenantId, commsTemplates.key] })
        .returning({ id: commsTemplates.id })) as Array<{ id: string }>;
    } catch (error) {
      if (isMissingTable(error)) throw new Error(COMMS_TABLES_MISSING, { cause: error });
      throw error;
    }
    ensured.add(tenantId);
    return added.length;
  }

  async function verify(): Promise<void> {
    try {
      await db.select({ id: commsTemplates.id }).from(commsTemplates).limit(1);
      await db.select({ id: commsMessages.id }).from(commsMessages).limit(1);
      await db.select({ id: commsScheduled.id }).from(commsScheduled).limit(1);
    } catch (error) {
      throw new Error(isMissingTable(error) ? COMMS_TABLES_MISSING : `The comms tables couldn't be read: ${String(error)}`, { cause: error });
    }
  }

  /** Replace the exact token with ":token" in one delivery-log row. */
  async function redactMessage(tenantId: string, messageId: string, token: string): Promise<void> {
    await db
      .update(commsMessages)
      .set({
        subject: sql`replace(${commsMessages.subject}, ${token}, ':token')`,
        body: sql`replace(${commsMessages.body}, ${token}, ':token')`,
      })
      .where(and(eq(commsMessages.tenantId, tenantId), eq(commsMessages.id, messageId)));
  }

  /**
   * The per-tenant links (Tenancy 2a). A link function that throws is
   * reported (step "links") and its line folds away; the email still goes.
   * CONTRACT: null is how a host says "no such page", so only a throw is
   * reported.
   */
  const bookUrlFor = async (estimate: EstimateSnapshot, tenantId: string, eventId?: string): Promise<string | null> => {
    if (!options.bookUrl) return null;
    try {
      const url = await options.bookUrl(estimate, tenantId);
      return typeof url === "string" && url.trim() !== "" ? url : null;
    } catch (error) {
      report(error, { estimateId: estimate.id, ...(eventId ? { eventId } : {}), step: "links" });
      return null;
    }
  };
  const quoteLinkFor = async (token: string, tenantId: string, estimateId: string, eventId?: string): Promise<string | null> => {
    try {
      const url = await options.quoteUrl(token, tenantId);
      return typeof url === "string" && url.trim() !== "" ? url : null;
    } catch (error) {
      report(error, { estimateId, ...(eventId ? { eventId } : {}), step: "links" });
      return null;
    }
  };
  const adminUrlFor = async (event: EstimatorEvent): Promise<string | undefined> => {
    if (!options.adminEstimateUrl) return undefined;
    try {
      const url = await options.adminEstimateUrl(event.estimateId, event.tenantId);
      return typeof url === "string" && url.trim() !== "" ? url : undefined;
    } catch (error) {
      report(error, { estimateId: event.estimateId, eventId: event.id, step: "links" });
      return undefined;
    }
  };
  /** Settings with the company's basics (Tenancy 2a). */
  const settingsFor = (tenantId: string, context: { estimateId: string; eventId?: string }): Promise<EstimatorSettings> =>
    resolveEstimatorSettings(db, tenantId, {
      ...(options.company ? { company: options.company } : {}),
      onError: (error) => report(error, { ...context, step: "company" }),
    });
  /** The host's own office addresses (2a's `staffEmails`, per tenant when a function). */
  const hostStaffEmails = async (event: EstimatorEvent): Promise<string[]> => {
    const fallback = options.staffEmails;
    if (typeof fallback !== "function") return cleanAddresses(fallback ?? []);
    try {
      return cleanAddresses(await fallback(event.tenantId));
    } catch (error) {
      report(error, { estimateId: event.estimateId, eventId: event.id, step: "staff-emails" });
      return [];
    }
  };
  /** The office's addresses (2a): the business's saved ones, else the host's. */
  const staffRecipients = async (event: EstimatorEvent, settings: EstimatorSettings): Promise<string[]> => {
    if (settings.leadNotifyEmails.length > 0) return [...settings.leadNotifyEmails];
    return hostStaffEmails(event);
  };

  /**
   * The customer's quote as its page shows it, for the designed email (0.11).
   * A failure is reported (step "quote-view") and the email's HTML falls back
   * to the event's snapshot of the quote.
   */
  const quoteViewFor = async (tenantId: string, estimateId: string, settings: EstimatorSettings, context: { estimateId: string; eventId?: string }) => {
    try {
      return await peekQuote(db, tenantId, estimateId, clock(), settings);
    } catch (error) {
      report(error, { ...context, step: "quote-view" });
      return null;
    }
  };

  /**
   * The designed HTML part (0.11), as the renderer comms calls once the
   * template is rendered (`SendInput.html`). A throw is reported (step
   * "html:<template>") and comms sends the text as escaped paragraphs.
   */
  const htmlFor = (
    templateKey: EstimatorTemplateKey,
    estimate: EstimateSnapshot,
    settings: EstimatorSettings,
    parts: { vars: Record<string, string>; lead: EstimateLeadWords },
    extra: {
      quote: PublicQuote | null;
      links: { quote: string | null; admin: string | null; book: string | null };
      notice: EstimatorStaffNoticeKind | null;
      responseNote: string | null;
    },
    context: { estimateId: string; eventId?: string },
  ): EmailHtmlRenderer => (sent) => {
    try {
      // The variables as the text went (a host's mapped number included), not this listener's copy.
      const vars = varsAsSent(parts.vars, sent.vars);
      return estimatorEmailHtml({
        key: templateKey,
        subject: sent.subject,
        settings,
        locale: options.locale ?? settings.locale,
        vars,
        estimate,
        quote: extra.quote,
        lead: parts.lead,
        links: extra.links,
        notice: extra.notice,
        responseNote: extra.responseNote,
        ownerWords: estimatorOwnerWords(templateKey, sent.template.body, vars, extra.links),
      });
    } catch (error) {
      report(error, { ...context, step: `html:${templateKey}` });
      return null;
    }
  };

  async function sendCustomer(event: EstimatorEvent, settings: EstimatorSettings, templateKey: EstimatorTemplateKey, withLink: boolean) {
    const estimate = event.data.estimate;
    if (!event.data.notify || !estimate.customerEmail) return;
    await step(`send:${templateKey}`, estimate.id, event.id, async () => {
      let token: string | null = null;
      if (withLink) token = await issueQuoteToken(db, event.tenantId, estimate.id);
      const quoteUrl = token ? await quoteLinkFor(token, event.tenantId, estimate.id, event.id) : null;
      const bookUrl = await bookUrlFor(estimate, event.tenantId, event.id);
      const parts = estimatorEmailParts(event, settings, { quoteUrl, bookUrl, locale: options.locale });
      const context = { estimateId: estimate.id, eventId: event.id };
      const quote = isQuoteEmail(templateKey) ? await quoteViewFor(event.tenantId, estimate.id, settings, context) : null;
      const message = await bounded(
        sendNow(
          db,
          {
            tenantId: event.tenantId,
            to: estimate.customerEmail as string,
            templateKey,
            vars: parts.vars,
            idempotencyKey: `estimate:${estimate.id}:${event.id}:customer`,
            html: htmlFor(
              templateKey,
              estimate,
              settings,
              parts,
              { quote, links: { quote: quoteUrl, admin: null, book: bookUrl }, notice: null, responseNote: null },
              context,
            ),
          },
          options.senders,
        ),
        `the ${templateKey} email`,
      );
      if (token && message?.id) await redactMessage(event.tenantId, message.id, token);
    });
  }

  async function staffDetail(event: EstimatorEvent): Promise<EstimateStaffDetail | null> {
    try {
      const detail = await getEstimateDetail(db, event.tenantId, event.estimateId, { includeCosts: false, now: clock() });
      return detail ? staffDetailOf(detail) : null;
    } catch (error) {
      report(error, { estimateId: event.estimateId, eventId: event.id, step: "staff-detail" });
      return null;
    }
  }

  async function sendStaff(event: EstimatorEvent, settings: EstimatorSettings, templateKey: EstimatorTemplateKey) {
    // Tenancy 2b-1: the decision is `estimatorOfficeNotice`, shared with the
    // alert mapper (alerts.ts), so the alert and this email are written for
    // the same events under the same kind and key (contract 3.4). It is 2a's
    // rule exactly: never a lead staff made, an answer only from a customer,
    // a lapsed quote always.
    const spec = estimatorOfficeNotice(event);
    if (!spec) return;
    const context = { estimateId: event.estimateId, eventId: event.id };
    const routed = typeof options.officeRecipients === "function";
    // `notice` stays set only while the addresses came from the host's alerts
    // (the claim). The fallback addresses after a throw were claimed by
    // nobody, so their outcome is told to nobody: releasing a claim for them
    // could re-send an alert email the first delivery of this same event
    // already sent (two emails are worse than a late one).
    let notice: EstimatorOfficeNotice | null = null;
    let recipients: string[];
    if (routed) {
      notice = { tenantId: event.tenantId, kind: spec.kind, dedupeKey: spec.dedupeKey, eventId: event.id, assignedUserIds: [] };
      try {
        recipients = cleanAddresses(await options.officeRecipients!(notice));
      } catch (error) {
        report(error, { ...context, step: "office-recipients" });
        notice = null;
        recipients = await hostStaffEmails(event);
      }
    } else {
      recipients = await staffRecipients(event, settings);
    }
    if (recipients.length === 0) return;
    const adminUrl = await adminUrlFor(event);
    const parts = estimatorEmailParts(event, settings, {
      quoteUrl: null,
      adminUrl,
      locale: options.locale,
      audience: "staff",
      staffDetail: await staffDetail(event),
    });
    const vars = parts.vars;
    const quote = isQuoteEmail(templateKey) ? await quoteViewFor(event.tenantId, event.estimateId, settings, context) : null;
    const html = htmlFor(
      templateKey,
      event.data.estimate,
      settings,
      parts,
      { quote, links: { quote: null, admin: adminUrl ?? null, book: null }, notice: staffNoticeKind(event), responseNote: event.data.note ?? null },
      context,
    );
    const input = (to: string, index: number) => ({
      tenantId: event.tenantId,
      to,
      templateKey,
      vars,
      html,
      idempotencyKey: `estimate:${event.estimateId}:${event.id}:staff:${index}`,
      // Reply on a lead notice reaches the CUSTOMER, not the office's own
      // address (review T2A-BO-12). No address: the business's.
      ...(event.data.estimate.customerEmail ? { replyTo: event.data.estimate.customerEmail } : {}),
    });
    // Side by side: five office addresses behind a slow mail server must not
    // add up to minutes on the customer's request.
    if (!routed) {
      // 2a's path, exactly: no alerts on this host.
      await Promise.all(
        recipients.map((to, index) =>
          step(`send:${templateKey}`, event.estimateId, event.id, () => bounded(sendNow(db, input(to, index), options.senders), "the office email")),
        ),
      );
      return;
    }
    await Promise.all(
      recipients.map(async (to, index) => {
        let outcome: { message: { status: string }; retryable: boolean };
        try {
          outcome = await bounded(deliverNow(db, input(to, index), options.senders), "the office email");
        } catch (error) {
          // A send we stopped waiting for may still go: it is NOT handed to
          // `officeSent`, so it is never released for a second copy.
          report(error, { ...context, step: error instanceof SendTimedOutError ? "office-timeout" : `send:${templateKey}` });
          return;
        }
        const told = notice;
        if (!told || !options.officeSent) return;
        await step("office-sent", event.estimateId, event.id, async () => {
          await options.officeSent!(told, { to, status: sendStatus(outcome.message.status), retryable: outcome.retryable });
        });
      }),
    );
  }

  async function withdrawFollowUp(event: EstimatorEvent) {
    await step("withdraw", event.estimateId, event.id, () =>
      cancelScheduled(db, { tenantId: event.tenantId, refType: ESTIMATOR_COMMS_REF_TYPE, refId: event.estimateId }),
    );
  }

  /**
   * Queue the follow-up for a quote just sent, at `sentAt + followUpDays`
   * (on the cron run before it), when that is before the quote expires and
   * more than an hour away. LINK-FREE: this row sits in a table for days;
   * `beforeSend` renders it again from the quote as it is then, with a fresh
   * link. The dedupe key carries the quote's sequence, which `beforeSend`
   * checks, so a follow-up for a revised quote never goes.
   */
  async function queueFollowUp(event: EstimatorEvent, settings: EstimatorSettings) {
    const estimate = event.data.estimate;
    if (options.followUps === false || settings.followUpDays <= 0) return;
    if (!estimate.customerEmail || !estimate.sentAt || !estimate.validUntil) return;
    const sendAt = followUpSendAt(new Date(estimate.sentAt), settings.followUpDays, options.followUpRuns);
    const validUntil = new Date(estimate.validUntil);
    if (sendAt.getTime() >= validUntil.getTime()) return;
    if (sendAt.getTime() <= clock().getTime() + HOUR_MS) return;
    await step("queue:quote_follow_up", estimate.id, event.id, () =>
      enqueueMessage(db, {
        tenantId: event.tenantId,
        to: estimate.customerEmail as string,
        templateKey: "quote_follow_up",
        channel: "email",
        vars: estimatorEmailVars(event, settings, { quoteUrl: null, locale: options.locale }),
        sendAt,
        expiresAt: validUntil,
        refType: ESTIMATOR_COMMS_REF_TYPE,
        refId: estimate.id,
        dedupeKey: `estimate:${estimate.id}:followup:${estimate.quoteSequence}`,
        // The listener has already judged the timing on its own clock, and
        // comms measures the expiry on that same clock, not the machine's.
        skipIfPast: false,
      }, { now: clock() }),
    );
  }

  async function onEvent(event: EstimatorEvent): Promise<void> {
    try {
      let settings: EstimatorSettings;
      try {
        settings = await settingsFor(event.tenantId, { estimateId: event.estimateId, eventId: event.id });
      } catch (error) {
        report(error, { estimateId: event.estimateId, eventId: event.id, step: "settings" });
        return;
      }
      if (!ensured.has(event.tenantId)) {
        await step("templates", event.estimateId, event.id, () => ensureTemplates(event.tenantId));
      }
      switch (event.type) {
        case "lead.received":
          await sendCustomer(event, settings, "estimate_lead_customer", false);
          await sendStaff(event, settings, "estimate_lead_staff");
          return;
        case "quote.sent":
          if (event.data.via === "resend") {
            // The follow-up already queued stays: same quote, same sequence.
            await sendCustomer(event, settings, "quote_sent", true);
            return;
          }
          await withdrawFollowUp(event);
          await sendCustomer(event, settings, "quote_sent", true);
          await queueFollowUp(event, settings);
          return;
        case "quote.viewed":
          return;
        case "quote.accepted":
          await withdrawFollowUp(event);
          await sendCustomer(event, settings, "quote_accepted_customer", true);
          await sendStaff(event, settings, "quote_staff_notice");
          return;
        case "quote.declined":
          await withdrawFollowUp(event);
          await sendStaff(event, settings, "quote_staff_notice");
          return;
        case "quote.expired":
          await withdrawFollowUp(event);
          await sendCustomer(event, settings, "quote_expired_customer", false);
          await sendStaff(event, settings, "quote_staff_notice");
          return;
        case "quote.revised":
        case "estimate.converted":
          await withdrawFollowUp(event);
          return;
      }
    } catch (error) {
      report(error, { estimateId: event.estimateId, eventId: event.id, step: "event" });
    }
  }

  /**
   * At send time, re-check a queued follow-up against the quote — still
   * there, still waiting for an answer, still the same version (the dedupe
   * key's sequence), not past its date, still with an email — and render it
   * again from the quote AS IT IS NOW, with a fresh link. The withdrawal on
   * every answer is the first line; this is the backstop.
   */
  async function beforeSend(row: ScheduledRow): Promise<BeforeSendResult | null> {
    if (row.refType !== ESTIMATOR_COMMS_REF_TYPE) return null;
    if (!row.refId) return { skip: true, reason: "the follow-up names no estimate" };
    const estimate = await getEstimateRow(db, row.tenantId, row.refId);
    if (!estimate) return { skip: true, reason: "the estimate no longer exists" };
    if (estimate.status !== "sent" && estimate.status !== "viewed") {
      return {
        skip: true,
        reason: estimate.status === "approved" || estimate.status === "rejected" || estimate.status === "converted"
          ? "the customer has answered"
          : `the quote is ${estimate.status}`,
      };
    }
    const queuedFor = /:followup:(\d+)$/.exec(row.dedupeKey ?? "");
    if (queuedFor && Number(queuedFor[1]) !== estimate.quoteSequence) {
      return { skip: true, reason: "the quote was revised since this was queued" };
    }
    const now = clock();
    if (!estimate.validUntil || estimate.validUntil.getTime() <= now.getTime()) return { skip: true, reason: "the quote has expired" };
    if (!estimate.customerEmail) return { skip: true, reason: "the quote has no email address any more" };
    const settings = await settingsFor(row.tenantId, { estimateId: estimate.id });
    // A follow-up is a quote.sent: its monthly lines are judged at the price the quote charges.
    const snapshot = (await loadSnapshots(db, row.tenantId, [estimate.id], { atSentPrice: true })).get(estimate.id);
    if (!snapshot) return { skip: true, reason: "the estimate no longer exists" };
    const token = await insertQuoteToken(db, row.tenantId, estimate.id, estimate.quoteSequence);
    minted.push({ tenantId: row.tenantId, scheduledId: row.id, token });
    const quoteUrl = await quoteLinkFor(token, row.tenantId, estimate.id);
    const parts = estimatorEmailParts(
      {
        id: row.id,
        type: "quote.sent",
        tenantId: row.tenantId,
        estimateId: estimate.id,
        occurredAt: now.toISOString(),
        actor: { type: "system", id: null },
        data: { estimate: snapshot, notify: true },
      },
      settings,
      { quoteUrl, locale: options.locale },
    );
    const context = { estimateId: estimate.id };
    const quote = await quoteViewFor(row.tenantId, estimate.id, settings, context);
    const html = htmlFor(
      "quote_follow_up",
      snapshot,
      settings,
      parts,
      { quote, links: { quote: quoteUrl, admin: null, book: null }, notice: null, responseNote: null },
      context,
    );
    return { to: estimate.customerEmail, vars: parts.vars, html };
  }

  /**
   * Scrub every quote link from the delivery log, and return how many rows
   * changed: each link `beforeSend` minted in this process (exact replace),
   * then a SWEEP of the last two weeks of estimator emails for anything shaped
   * like a token, whatever process minted it — so the scrub never depends on
   * this process's memory surviving a crash.
   */
  async function redactSent(): Promise<number> {
    const work = minted.splice(0, minted.length);
    let changed = 0;
    for (const item of work) {
      try {
        const rows = (await db
          .update(commsMessages)
          .set({
            subject: sql`replace(${commsMessages.subject}, ${item.token}, ':token')`,
            body: sql`replace(${commsMessages.body}, ${item.token}, ':token')`,
          })
          .where(
            and(
              eq(commsMessages.tenantId, item.tenantId),
              eq(commsMessages.scheduledId, item.scheduledId),
              sql`(position(${item.token} in ${commsMessages.body}) > 0 or position(${item.token} in coalesce(${commsMessages.subject}, '')) > 0)`,
            ),
          )
          .returning({ id: commsMessages.id })) as Array<{ id: string }>;
        changed += rows.length;
      } catch (error) {
        minted.push(item);
        report(error, { estimateId: "", step: "redact" });
      }
    }
    try {
      const swept = (await db
        .update(commsMessages)
        .set({
          subject: sql`regexp_replace(${commsMessages.subject}, ${TOKEN_IN_TEXT}, ':token', 'g')`,
          body: sql`regexp_replace(${commsMessages.body}, ${TOKEN_IN_TEXT}, ':token', 'g')`,
        })
        .where(
          and(
            inArray(commsMessages.templateKey, templateKeys),
            gt(commsMessages.createdAt, sql`now() - make_interval(days => ${SWEEP_DAYS}::int)`),
            sql`(${commsMessages.body} ~ ${TOKEN_IN_TEXT} or coalesce(${commsMessages.subject}, '') ~ ${TOKEN_IN_TEXT})`,
          ),
        )
        .returning({ id: commsMessages.id })) as Array<{ id: string }>;
      changed += swept.length;
    } catch (error) {
      report(error, { estimateId: "", step: "redact-sweep" });
    }
    return changed;
  }

  return { onEvent, beforeSend, redactSent, ensureTemplates, verify };
}
