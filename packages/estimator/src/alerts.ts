import type { EstimatorEvent } from "./events.js";
import type { PhotoDayState } from "./photo-log.js";
import { formatMoney } from "./settings.js";

/**
 * Alerts (Tenancy 2b-1, contract 10.1): what the estimator tells the bell.
 *
 * STRUCTURAL, NO NOTIFICATIONS IMPORT (2a D4). The shapes are the contract's
 * 3.2 and 3.3, declared here and package-prefixed, so a host passes
 * `estimatorAlertKinds` to `defineAlertRegistry` and the drafts from
 * `estimatorAlertsFor` to `alerts.notify`, and the estimator never loads
 * @adminigloo/notifications.
 *
 * THE WORDS ARE THE ESTIMATOR'S (D3): titles, bodies and dedupe keys are
 * written here, by the package that knows the fact, so a wording fix reaches
 * every project by npm.
 *
 * ONE DECISION FOR THE ALERT AND THE OFFICE EMAIL (D6, 3.4). Which event the
 * office hears about, under which kind and key, is `estimatorOfficeNotice`,
 * and BOTH the mapper and the comms listener (`./comms`) ask it, so the
 * office email's claim always finds the rows the mapper wrote: a lead is
 * never emailed twice, nor lost between two halves that disagreed.
 *
 * PURE. The event's snapshot has everything (the lines, the range, the
 * customer), so the mapper reads no table.
 */

// ---- shapes (contract 3.2 / 3.3, package-prefixed) --------------------------

export type EstimatorAlertChannel = "in_app" | "email";

export interface EstimatorAlertKind {
  /** Permanent. /^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*){1,3}$/, at most 64 characters. */
  readonly key: string;
  /** What a person sees in Alert settings, a plain phrase. */
  readonly label: string;
  readonly description?: string;
  /** The heading it is listed under. */
  readonly category: string;
  readonly audience: {
    /** Only active members holding this may receive it (D4). */
    readonly permission: string;
    /** The routing group whose chosen people get it (default: the owner). Absent: everyone holding `permission`. */
    readonly routing?: string;
    /** People assigned to the record who hold this also get it (crew). */
    readonly assigned?: { readonly permission: string };
  };
  /** For someone who never chose. */
  readonly defaultChannel: EstimatorAlertChannel;
  /** false: never emailed, and the choice isn't offered. Default true. */
  readonly email?: boolean;
  /** "producer": the package sends its own office email for it (D6). Default "notifications". */
  readonly emailBy?: "notifications" | "producer";
  /** Order inside its category. Default 100. */
  readonly order?: number;
}

export interface EstimatorAlertRouting {
  /** /^[a-z][a-z0-9-]{1,31}$/. Permanent (stored). */
  readonly key: string;
  readonly label: string;
  readonly description?: string;
  /** Who may be chosen for it: members holding this. */
  readonly permission: string;
  readonly order?: number;
}

export interface EstimatorAlertKinds {
  readonly kinds: readonly EstimatorAlertKind[];
  readonly routings: readonly EstimatorAlertRouting[];
}

export interface EstimatorAlertDraft {
  readonly tenantId: string;
  /** A registered kind key. */
  readonly kind: string;
  /** One line, 1–200 characters, plain text: no CR, LF, U+2028 or U+2029 (it becomes an email Subject; D18). */
  readonly title: string;
  /** At most 2000 characters, plain text, may have line breaks; null = none. */
  readonly body: string | null;
  /** Where it opens: a path on this site; null = nothing to open. */
  readonly href: string | null;
  /** Where it opens for someone reached ONLY through `assigned`. Default `href`. */
  readonly assignedHref?: string | null;
  /** D7: from the durable fact; 1–200 characters. */
  readonly dedupeKey: string;
  /** What it is about. */
  readonly subject: { readonly type: string; readonly id: string } | null;
  /** Who caused it; never alerted about it. null for a customer or the system. */
  readonly actorUserId: string | null;
  /** For kinds with `audience.assigned`: who is on the record (as text). */
  readonly assignedUserIds?: readonly string[];
  /** Where a reply to the email copy goes (the customer, on a lead: 2a review T2A-BO-12). */
  readonly replyTo?: string | null;
}

// ---- the fragment -------------------------------------------------------------

/** The record every estimator alert is about (`subject.type`), and the file record type (files.ts). */
export const ESTIMATOR_ESTIMATE_SUBJECT = "estimator.estimate";

export type EstimatorAlertKindKey = "estimator.lead" | "estimator.quote.accepted" | "estimator.quote.declined" | "estimator.quote.expired";

const ESTIMATES = "estimates";
const CATEGORY = "Estimates";

/**
 * The estimator's alert kinds and its one routing group (contract 10.1).
 *
 * All four are new work or a sale won or lost, so all default to "In the app
 * and by email", to the "estimates" group (the owner until someone else is
 * chosen, D4). All four already have the estimator's own office email (2a's
 * `estimate_lead_staff` and `quote_staff_notice`: the lines, the range, the
 * customer's details, a reply that reaches the customer), so they are
 * `emailBy: "producer"`: notifications writes the in-app rows and the comms
 * listener sends the one email (D6).
 */
export const estimatorAlertKinds: EstimatorAlertKinds = Object.freeze({
  kinds: Object.freeze([
    Object.freeze({
      key: "estimator.lead",
      label: "Someone asks for an estimate",
      category: CATEGORY,
      audience: Object.freeze({ permission: "estimator.view", routing: ESTIMATES }),
      defaultChannel: "email",
      emailBy: "producer",
      order: 10,
    }),
    Object.freeze({
      key: "estimator.quote.accepted",
      label: "A customer accepts a quote",
      category: CATEGORY,
      audience: Object.freeze({ permission: "estimator.view", routing: ESTIMATES }),
      defaultChannel: "email",
      emailBy: "producer",
      order: 20,
    }),
    Object.freeze({
      key: "estimator.quote.declined",
      label: "A customer declines a quote",
      category: CATEGORY,
      audience: Object.freeze({ permission: "estimator.view", routing: ESTIMATES }),
      defaultChannel: "email",
      emailBy: "producer",
      order: 30,
    }),
    Object.freeze({
      key: "estimator.quote.expired",
      label: "A quote lapses unanswered",
      category: CATEGORY,
      audience: Object.freeze({ permission: "estimator.view", routing: ESTIMATES }),
      defaultChannel: "email",
      emailBy: "producer",
      order: 40,
    }),
  ] satisfies EstimatorAlertKind[]),
  routings: Object.freeze([
    Object.freeze({
      key: ESTIMATES,
      label: "New estimate requests and quote answers",
      description: "Someone asking for an estimate, and customers accepting, declining or letting a quote lapse.",
      permission: "estimator.view",
      order: 10,
    }),
  ] satisfies EstimatorAlertRouting[]),
});

// ---- the shared decision (D6, 3.4) --------------------------------------------

export interface EstimatorOfficeNoticeSpec {
  /** The alert kind this fact is (contract 10.1). */
  readonly kind: EstimatorAlertKindKey;
  /** D7: from the durable fact, never from the event's id. */
  readonly dedupeKey: string;
  /** The office email 2a sends for it. */
  readonly templateKey: "estimate_lead_staff" | "quote_staff_notice";
}

/**
 * The office email an event warrants, with its alert kind and dedupe key, or
 * null. THE ONE PLACE this is decided (see the module comment). Never for a
 * change staff made themselves: a lead staff typed in, a quote staff marked
 * accepted. A quote that lapses is one whoever ran the sweep (a lost sale).
 *
 * CONTRACT: 10.1's table says a lead "(actor customer)"; the comms listener
 * has always sent the lead notice for any lead staff didn't make (2a), and
 * the two must agree, so "not staff" decides here. Every lead the package
 * writes today comes from a customer, so the two readings are the same.
 *
 * A lead is one per estimate; an answer carries the quote's sequence, so a
 * customer who accepts a revised quote is a new fact, and the same answer
 * delivered twice is not.
 */
export function estimatorOfficeNotice(event: EstimatorEvent): EstimatorOfficeNoticeSpec | null {
  const id = event.estimateId;
  const sequence = event.data.estimate.quoteSequence;
  switch (event.type) {
    case "lead.received":
      return event.actor.type === "staff" ? null : { kind: "estimator.lead", dedupeKey: `estimator.lead:${id}`, templateKey: "estimate_lead_staff" };
    case "quote.accepted":
      return event.actor.type === "customer"
        ? { kind: "estimator.quote.accepted", dedupeKey: `estimator.quote.accepted:${id}:${sequence}`, templateKey: "quote_staff_notice" }
        : null;
    case "quote.declined":
      return event.actor.type === "customer"
        ? { kind: "estimator.quote.declined", dedupeKey: `estimator.quote.declined:${id}:${sequence}`, templateKey: "quote_staff_notice" }
        : null;
    case "quote.expired":
      return { kind: "estimator.quote.expired", dedupeKey: `estimator.quote.expired:${id}:${sequence}`, templateKey: "quote_staff_notice" };
    default:
      return null;
  }
}

// ---- helpers -------------------------------------------------------------------

/** Every control character and Unicode line separator becomes a space; runs collapse (a title is one line, D18). */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
function oneLine(value: string | null | undefined): string {
  return (value ?? "").replace(CONTROL, " ").replace(/\s{2,}/g, " ").trim();
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function titleOf(text: string): string {
  return clip(oneLine(text), 200);
}

function bodyOf(lines: ReadonlyArray<string | null | undefined>): string | null {
  const text = lines.filter((line): line is string => typeof line === "string" && line.trim() !== "").join("\n");
  return text ? clip(text, 2000) : null;
}

/** "Pat Rivera", or "a customer" / "A customer" at the start of a sentence. */
function customerWord(name: string | null | undefined, start: boolean): string {
  return oneLine(name) || (start ? "A customer" : "a customer");
}

/** An href pattern with {id} filled, URL-encoded (2a 7.10's rule). */
export function fillEstimateHref(pattern: string, id: string): string {
  return pattern.split("{id}").join(encodeURIComponent(id));
}

/**
 * The lead's price IN THE OFFICE EMAIL'S OWN FORM (review BO-3): "$480 –
 * $620", or "$59" when low equals high, before tax and in whole units, as
 * the customer saw it ("Estimate: $59, plus 7.25% sales tax.") and as the
 * office email's subject says it ("New lead: Pat Rivera, $59 (…)"); then
 * " + tax" when tax applies. The bell once said "$63.10" (the total, tax in)
 * for the lead the inbox called "$59": one lead, two prices.
 *
 * CONTRACT: 10.1 says "or the total when low equals high". The total is the
 * one figure neither the customer nor the office email showed, so the
 * pre-tax figure is used, the email's. A lead with no price yet (every line
 * "priced after a look", the range and total 0) reads "no price yet" rather
 * than "$0", which would look like a free job.
 */
export function formatEstimateRange(
  estimate: {
    readonly rangeLow: number;
    readonly rangeHigh: number;
    readonly total: number;
    readonly currency: string;
    readonly taxRateBp?: number;
  },
  locale: string,
): string {
  const money = { currency: estimate.currency || "USD", locale };
  if (estimate.rangeLow === 0 && estimate.rangeHigh === 0 && estimate.total === 0) return "no price yet";
  const whole = (cents: number) => formatMoney(cents, money, true);
  // The same text as comms.ts's `rangeText` (the office email's subject).
  const range = estimate.rangeLow === estimate.rangeHigh ? whole(estimate.rangeLow) : `${whole(estimate.rangeLow)} – ${whole(estimate.rangeHigh)}`;
  return (estimate.taxRateBp ?? 0) > 0 ? `${range} + tax` : range;
}

/** At most this many lines are listed in a lead's body; the rest are "and N more". */
const LEAD_LINES = 3;

// ---- the mapper ------------------------------------------------------------------

export interface EstimatorAlertsForOptions {
  /** Where an estimate opens: a pattern with {id}, e.g. "/app/estimates/{id}". */
  readonly hrefs: { readonly estimate: string };
  /** The business's locale (its settings'), for money. Default "en-US". */
  readonly locale?: string;
}

/**
 * The estimator's event → alert drafts (contract 10.1). An alert is written
 * exactly when the comms listener writes an office email
 * (`estimatorOfficeNotice`), and nothing else: staff-made changes alert
 * nobody, and a view, a send, a revision or a conversion is the office's own
 * doing.
 */
export function estimatorAlertsFor(event: EstimatorEvent, options: EstimatorAlertsForOptions): readonly EstimatorAlertDraft[] {
  const spec = estimatorOfficeNotice(event);
  if (!spec) return [];
  const locale = options.locale ?? "en-US";
  const estimate = event.data.estimate;
  const money = { currency: estimate.currency || "USD", locale };
  const number = oneLine(estimate.number);
  const base = {
    tenantId: event.tenantId,
    kind: spec.kind,
    href: fillEstimateHref(options.hrefs.estimate, estimate.id),
    dedupeKey: spec.dedupeKey,
    subject: { type: ESTIMATOR_ESTIMATE_SUBJECT, id: estimate.id },
    actorUserId: null,
    replyTo: estimate.customerEmail?.trim() || null,
  } as const;
  const note = oneLine(event.data.note);

  switch (spec.kind) {
    case "estimator.lead": {
      const lines = estimate.lines.slice(0, LEAD_LINES).map((line) => `${oneLine(line.description) || "Item"} × ${line.quantity}`);
      const more = estimate.lines.length - LEAD_LINES;
      const address = oneLine(estimate.jobAddress);
      const phone = oneLine(estimate.customerPhone);
      // The estimate's number, as the office email's subject carries it, so
      // the bell and the inbox are easy to match up (review BO-3).
      const reference = number ? ` (${number})` : "";
      return [
        {
          ...base,
          title: titleOf(`New estimate request: ${customerWord(estimate.customerName, false)}, ${formatEstimateRange(estimate, locale)}${reference}`),
          body: bodyOf([...lines, more > 0 ? `and ${more} more` : null, address || null, phone ? `Phone: ${phone}` : null]),
        },
      ];
    }
    case "estimator.quote.accepted":
      return [
        {
          ...base,
          title: titleOf(`${customerWord(estimate.customerName, true)} accepted quote ${number} (${formatMoney(estimate.total, money)})`),
          body: note ? bodyOf([`Their note: ${note}`]) : null,
        },
      ];
    case "estimator.quote.declined":
      return [
        {
          ...base,
          title: titleOf(`${customerWord(estimate.customerName, true)} declined quote ${number}`),
          body: note ? bodyOf([`Their note: ${note}`]) : null,
        },
      ];
    case "estimator.quote.expired":
      return [
        {
          ...base,
          title: titleOf(`Quote ${number} for ${customerWord(estimate.customerName, false)} lapsed unanswered`),
          body: null,
        },
      ];
    default:
      return [];
  }
}

// ---- photo reading: spend and unusual traffic (0.8) ---------------------------

/** The three photo-reading alerts. Permanent: stored on every alert row and every person's choice. */
export type EstimatorPhotoAlertKindKey = "estimator.photos.near-budget" | "estimator.photos.budget-spent" | "estimator.photos.unusual";

/** Who hears about photo spend: the people who may see what the work costs. */
export const ESTIMATOR_PHOTO_ALERT_PERMISSION = "estimator.costs.view";
/** The share of a day's budget that raises "near the budget". */
export const PHOTO_NEAR_BUDGET_SHARE = 0.8;
/** One network refused by a daily limit this many times in a UTC day is unusual. */
export const UNUSUAL_REFUSALS_PER_NETWORK = 3;
/** This many refused photo requests in a UTC day (in the alert's scope) is unusual. */
export const UNUSUAL_REFUSALS_TOTAL = 20;

const PHOTOS_CATEGORY = "Photo estimates";

/**
 * The photo-reading alert kinds, a fragment of their own (an install that
 * reads no photos never lists them): in the bell by default, to everyone
 * holding `estimator.costs.view`; each person may also take them by email.
 * Pass beside `estimatorAlertKinds` to `defineAlertRegistry`, and the drafts
 * from `estimatorPhotoAlertsFor` (or `checkPhotoAlerts`) to `alerts.notify`.
 */
export const estimatorPhotoAlertKinds: EstimatorAlertKinds = Object.freeze({
  kinds: Object.freeze([
    Object.freeze({
      key: "estimator.photos.near-budget",
      label: "Photo estimates near the daily budget",
      description: "Reading customers' photos has used 80% of today's budget.",
      category: PHOTOS_CATEGORY,
      audience: Object.freeze({ permission: ESTIMATOR_PHOTO_ALERT_PERMISSION }),
      defaultChannel: "in_app",
      order: 10,
    }),
    Object.freeze({
      key: "estimator.photos.budget-spent",
      label: "Photo estimates hit the daily budget",
      description: "Photo reading stopped for the day. Customers type the count instead until midnight UTC.",
      category: PHOTOS_CATEGORY,
      audience: Object.freeze({ permission: ESTIMATOR_PHOTO_ALERT_PERMISSION }),
      defaultChannel: "in_app",
      order: 20,
    }),
    Object.freeze({
      key: "estimator.photos.unusual",
      label: "Unusual photo estimate traffic",
      description: `One network refused ${UNUSUAL_REFUSALS_PER_NETWORK} or more times in a day, or ${UNUSUAL_REFUSALS_TOTAL} or more refused photo requests.`,
      category: PHOTOS_CATEGORY,
      audience: Object.freeze({ permission: ESTIMATOR_PHOTO_ALERT_PERMISSION }),
      defaultChannel: "in_app",
      order: 30,
    }),
  ] satisfies EstimatorAlertKind[]),
  routings: Object.freeze([] as EstimatorAlertRouting[]),
});

export interface EstimatorPhotoAlertsOptions {
  /** The tenant the alerts are written to: the business itself, or the site operator's for a site-wide state. Default: the state's one tenant. */
  readonly tenantId?: string;
  /** Where they open (the photo-estimates screen), or null. */
  readonly href: string | null;
  /** A business's name in the words of a state over several. Default its id. */
  readonly label?: (tenantId: string) => string;
  /** Default PHOTO_NEAR_BUDGET_SHARE (0.8). */
  readonly nearShare?: number;
  /** Default UNUSUAL_REFUSALS_PER_NETWORK (3). */
  readonly unusualPerNetwork?: number;
  /** Default UNUSUAL_REFUSALS_TOTAL (20). */
  readonly unusualTotal?: number;
}

/** Micro-dollars as cents with one decimal: "2.6". */
export function photoCentsText(micros: number): string {
  const cents = micros / 10_000;
  return Number.isInteger(cents) ? String(cents) : cents.toFixed(1);
}

function percentOf(part: number, whole: number): number {
  return whole > 0 ? Math.floor((part / whole) * 100) : 0;
}

function listWords(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/**
 * The photo alerts today's numbers call for (`photoDayState`), each keyed by
 * its kind, its scope and the UTC day, so `alerts.notify` writes each at
 * most once a day per person however often this runs (D7). Empty when
 * nothing has crossed. PURE.
 *
 *   near the budget  today's spend is 80% of the cap, or (over several
 *                    businesses) one business's spend is 80% of its own
 *   budget spent     a business that has read photos today can't afford
 *                    another reading (its spend plus one reading's worst
 *                    case passes its budget), or the package said `paused`
 *   unusual          one network refused by a daily limit 3+ times, or 20+
 *                    refused requests in the scope
 */
export function estimatorPhotoAlertsFor(state: PhotoDayState, options: EstimatorPhotoAlertsOptions): EstimatorAlertDraft[] {
  const many = state.scope !== "tenant";
  const tenantId = options.tenantId ?? (state.scope === "tenant" ? state.tenants[0]?.tenantId : undefined);
  if (!tenantId) return [];
  const label = (id: string) => oneLine(options.label?.(id)) || id;
  const near = options.nearShare ?? PHOTO_NEAR_BUDGET_SHARE;
  const scopeTag = state.scope === "all" ? "site" : state.scope === "tenants" ? "group" : (state.tenants[0]?.tenantId ?? tenantId);
  const key = (kind: EstimatorPhotoAlertKindKey) => clip(`${kind}:${scopeTag}:${state.day}`, 200);
  const base = { tenantId, href: options.href, subject: { type: "estimator.photos", id: state.day }, actorUserId: null } as const;
  const active = state.tenants.filter((t) => t.readings > 0 || t.spentMicros > 0);
  const lines = many ? active.slice(0, 5).map((t) => `${label(t.tenantId)}: ${photoCentsText(t.spentMicros)} of ${photoCentsText(t.budgetMicros)} cents.`) : [];
  const whole = `${photoCentsText(state.spentMicros)} of ${photoCentsText(state.capMicros)} cents spent on photo reading today.`;
  const drafts: EstimatorAlertDraft[] = [];

  // 1. Near the budget.
  const share = state.capMicros > 0 ? state.spentMicros / state.capMicros : 0;
  const busiest = [...active].sort((a, b) => b.spentMicros / Math.max(1, b.budgetMicros) - a.spentMicros / Math.max(1, a.budgetMicros))[0];
  const busiestShare = busiest && busiest.budgetMicros > 0 ? busiest.spentMicros / busiest.budgetMicros : 0;
  if (state.spentMicros > 0 && (share >= near || (many && busiestShare >= near))) {
    const title =
      share >= near || !busiest
        ? `Photo estimates used ${percentOf(state.spentMicros, state.capMicros)}% of today's budget`
        : `${label(busiest.tenantId)} photo estimates used ${percentOf(busiest.spentMicros, busiest.budgetMicros)}% of today's budget`;
    drafts.push({
      ...base,
      kind: "estimator.photos.near-budget",
      title: titleOf(title),
      body: bodyOf([whole, ...lines, "At the budget, customers type the count instead. The budget resets at midnight UTC."]),
      dedupeKey: key("estimator.photos.near-budget"),
    });
  }

  // 2. The budget spent.
  const out = active.filter((t) => t.out);
  const allOut = state.capMicros > 0 && state.spentMicros > 0 && (state.spentMicros >= state.capMicros || (active.length > 0 && out.length === active.length));
  if (out.length > 0 || allOut) {
    const names = listWords(out.map((t) => label(t.tenantId)));
    drafts.push({
      ...base,
      kind: "estimator.photos.budget-spent",
      title: titleOf(!many || allOut ? "Photo estimates hit today's budget" : `Photo estimates hit today's budget for ${names}`),
      body: bodyOf([`${!many || allOut ? "Customers" : `Customers of ${names}`} now type the count instead, until midnight UTC.`, whole, ...lines]),
      dedupeKey: key("estimator.photos.budget-spent"),
    });
  }

  // 3. Unusual traffic.
  const top = state.topRefusedNetwork;
  const networkRule = top !== null && top.refused >= (options.unusualPerNetwork ?? UNUSUAL_REFUSALS_PER_NETWORK);
  const totalRule = state.refused >= (options.unusualTotal ?? UNUSUAL_REFUSALS_TOTAL);
  if (networkRule || totalRule) {
    const said: string[] = [];
    if (top && networkRule) {
      const bots = top.botLike === top.requests ? "all bot-like" : top.botLike === 0 ? "none bot-like" : `${top.botLike} bot-like`;
      const where = many ? ` on ${label(top.tenantId)}` : "";
      said.push(
        `Network ${top.networkKey.slice(0, 11)}${where} was refused ${top.refused} times by a daily limit (${top.requests} requests, ${top.place ?? "place unknown"}, ${bots}).`,
      );
    }
    said.push(`${state.refused} of ${state.requests} photo requests were refused today.`);
    drafts.push({
      ...base,
      kind: "estimator.photos.unusual",
      title: titleOf(networkRule ? "One network keeps hitting the photo limit" : `${state.refused} photo requests refused today`),
      body: bodyOf(said),
      dedupeKey: key("estimator.photos.unusual"),
    });
  }
  return drafts;
}
