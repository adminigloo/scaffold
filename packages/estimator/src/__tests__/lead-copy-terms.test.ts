import { commsMessages } from "@adminigloo/comms";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createEstimatorCommsListener,
  ESTIMATOR_EMAIL_TEMPLATES,
  estimatorEmailHtml,
  estimatorEmailParts,
  isQuoteEmail,
  type EstimatorEmailHtmlInput,
} from "../comms.js";
import { estimateStarter } from "../estimate-lines.js";
import { createEstimatorAdminHandlers, createEstimatorHandlers, loadCatalog, type EstimatorEvent, type PublicQuote } from "../index.js";
import { issueQuoteToken } from "../quotes.js";
import { estimatorEstimateItems, estimatorEstimates } from "../schema.js";
import { defaultEstimatorSettings, updateEstimatorSettings, type EstimatorSettings } from "../settings.js";
import type { EstimateItemRow, EstimateRow } from "../types.js";
import type { EstimateSnapshot } from "../wire.js";
import { readJson, recordingSender } from "./fixtures.js";
import { createTestDb, type TestDb } from "./pglite.js";
import {
  CALENDAR,
  GALLERY,
  SOFTWARE_STUDIO_CATALOG,
  STARTER_PUBLIC_FILLED,
  STARTER_QUOTE_FILLED,
  STUDIO_IDS,
  STUDIO_SETTINGS,
  STUDIO_TENANT,
  studioRules,
} from "./software-studio-book.js";

/**
 * THE QUOTE'S TERMS GO OUT WITH A QUOTE (0.11.0). A starter's quote wording
 * names the change rate, which is for the office and for a quote staff send,
 * never for the automatic copy of a lead nobody has reviewed. Up to 0.11.0
 * the customer's copy carried it (the text since 0.10, the designed card
 * since 0.11). The customer's copy now says the starter in the public words
 * the price card showed; the office's notice and a sent quote keep the
 * quote's wording. Every figure here is made up (the studio book's change
 * rate is $120 an hour).
 */

const NOW = new Date("2026-12-30T17:00:00Z");
const PUBLIC = "https://studio.test/api/estimator";
const ADMIN = "https://studio.test/api/admin/estimator/v1/admin";
const CUSTOMER = "pat@example.test";
const OFFICE = "office@harborlane.test";

/** What a reader sees: everything outside tags, comments, the head and the hidden preview line. */
function visibleText(html: string): string {
  return html
    .replace(/<head>[\s\S]*?<\/head>/i, " ")
    .replace(/<div style="display:none;[^"]*">[\s\S]*?<\/div>/, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/?span\b[^>]*>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#847;|&zwnj;/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&middot;/g, "·")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** Every trace of a quote's terms in a text a customer reads: the wording, its rate, an hourly price. */
function termsIn(text: string, terms: { wording: string; rate: RegExp }, where: string): string[] {
  const found: string[] = [];
  if (text.includes(terms.wording)) found.push(`${where}: the quote's wording`);
  // Any sentence of it the public wording doesn't share.
  for (const sentence of terms.wording.split(/(?<=\.)\s+/)) {
    if (sentence.length > 20 && text.includes(sentence)) found.push(`${where}: "${sentence}"`);
  }
  if (terms.rate.test(text)) found.push(`${where}: the change rate`);
  if (/an hour|per hour|\/hr\b/i.test(text)) found.push(`${where}: an hourly price`);
  return found;
}

const STUDIO_TERMS = { wording: STARTER_QUOTE_FILLED, rate: /\$120(?![\d,])/ };

// --- Through the listener: the public submit, the emails as sent ----------------------------------

let t: TestDb;
const mail = recordingSender();
const errors: string[] = [];
let publicApi: ReturnType<typeof createEstimatorHandlers>;
let adminApi: ReturnType<typeof createEstimatorAdminHandlers>;
let estimateId = "";

function post(url: string, body: unknown): Request {
  return new Request(url, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) });
}

beforeAll(async () => {
  t = await createTestDb({ comms: true });
  await loadCatalog(t.db, STUDIO_TENANT, SOFTWARE_STUDIO_CATALOG, {
    ids: STUDIO_IDS,
    showInEstimator: true,
    settings: STUDIO_SETTINGS,
    estimateRules: studioRules(),
    now: NOW,
  });
  await updateEstimatorSettings(t.db, STUDIO_TENANT, { leadNotifyEmails: [OFFICE] });
  const listener = createEstimatorCommsListener({
    db: t.db,
    senders: mail.senders,
    quoteUrl: (token) => `https://studio.test/quote/${token}`,
    adminEstimateUrl: (id) => `https://app.studio.test/estimates/${id}`,
    now: () => NOW,
    onError: (_error, context) => void errors.push(context.step),
  });
  const onEvent = (event: EstimatorEvent) => listener.onEvent(event);
  publicApi = createEstimatorHandlers({ db: t.db, tenantId: STUDIO_TENANT, now: () => NOW, emailsEnabled: true, onEvent });
  adminApi = createEstimatorAdminHandlers({ db: t.db, tenantId: STUDIO_TENANT, authorize: () => ({ userId: "owner" }), now: () => NOW, onEvent });
  // A starter: two features on the stock tier, for the business's own use.
  const res = await publicApi.handle(
    post(`${PUBLIC}/v1/submit`, {
      items: [
        { productId: STUDIO_IDS.product(CALENDAR), inputs: { tier: 0 } },
        { productId: STUDIO_IDS.product(GALLERY), inputs: { tier: 0 } },
      ],
      useType: "internal",
      name: "Pat Lee",
      email: CUSTOMER,
      fillMs: 5000,
    }),
  );
  expect(res.status).toBe(201);
  estimateId = (await readJson<{ estimateId: string }>(res)).estimateId;
});

afterAll(async () => {
  await t.close();
});

describe("a starter lead whose terms name a change rate", () => {
  it("the customer's copy: the public words the price card showed, never the quote's wording or the rate, in the text and the HTML", () => {
    const [copy, ...more] = mail.to(CUSTOMER);
    expect(more).toEqual([]);
    expect(copy!.subject).toMatch(/^Your estimate from Harbor Lane Software/);
    expect(copy!.body).toContain(STARTER_PUBLIC_FILLED);
    expect(visibleText(copy!.html)).toContain(STARTER_PUBLIC_FILLED);
    expect([...termsIn(copy!.body, STUDIO_TERMS, "text"), ...termsIn(visibleText(copy!.html), STUDIO_TERMS, "html")]).toEqual([]);
    // Nor anywhere in the markup (an attribute, the preview line).
    expect(termsIn(copy!.html, STUDIO_TERMS, "markup")).toEqual([]);
    // The monthly line is still said, as the price card says it.
    expect(copy!.body).toContain("Care plan after the 30-day warranty: $250/mo");
    expect(errors).toEqual([]);
  });

  it("the office's notice keeps the quote's wording (what the quote will say), in the text and the HTML", () => {
    const [notice] = mail.to(OFFICE);
    expect(notice!.subject).toMatch(/^New lead: Pat Lee/);
    expect(notice!.body).toContain(STARTER_QUOTE_FILLED);
    expect(visibleText(notice!.html)).toContain(STARTER_QUOTE_FILLED);
  });

  it("every customer-facing lead email is free of the quote's terms, as sent and as logged", async () => {
    const leadKeys = ESTIMATOR_EMAIL_TEMPLATES.filter((template) => template.audience === "customer" && !isQuoteEmail(template.key)).map((template) => template.key);
    expect(leadKeys.length).toBeGreaterThan(0);
    const found: string[] = [];
    for (const key of leadKeys) {
      const logged = await t.db
        .select()
        .from(commsMessages)
        .where(and(eq(commsMessages.tenantId, STUDIO_TENANT), eq(commsMessages.templateKey, key)));
      expect(logged.length, key).toBeGreaterThan(0);
      for (const row of logged) {
        found.push(...termsIn(row.body, STUDIO_TERMS, `${key} (log)`));
        const sent = mail.sent.filter((email) => email.to === row.toAddress && email.subject === row.subject);
        expect(sent.length, key).toBeGreaterThan(0);
        for (const email of sent) found.push(...termsIn(email.body, STUDIO_TERMS, `${key} (text)`), ...termsIn(email.html, STUDIO_TERMS, `${key} (html)`));
      }
    }
    expect(found).toEqual([]);
  });

  it("a stored public wording that names {rate} (written around the rules' check) is never said", async () => {
    const [row] = (await t.db.select().from(estimatorEstimates).where(eq(estimatorEstimates.id, estimateId))) as EstimateRow[];
    const items = (await t.db.select().from(estimatorEstimateItems).where(eq(estimatorEstimateItems.estimateId, estimateId))) as EstimateItemRow[];
    const money = { currency: "USD", locale: "en-US" };
    expect(estimateStarter(row!, items, money, "public")).toBe(STARTER_PUBLIC_FILLED);
    const stored = row!.terms as { starter: Record<string, unknown> };
    const forged = { ...row!, terms: { ...stored, starter: { ...stored.starter, publicWording: "Changes at {rate} an hour." } } };
    expect(estimateStarter(forged, items, money, "public")).toBeNull();
    expect(estimateStarter(forged, items, money, "quote")).toBe(STARTER_QUOTE_FILLED);
  });

  it("the quote staff send still carries its terms: the quote page and the quote email", async () => {
    expect((await adminApi.handle(post(`${ADMIN}/estimates/${estimateId}/send`, {}))).status).toBe(200);
    const quoteEmail = mail.to(CUSTOMER).find((email) => /^Your quote from/.test(email.subject));
    expect(quoteEmail).toBeTruthy();
    expect(visibleText(quoteEmail!.html)).toContain(STARTER_QUOTE_FILLED);
    const token = await issueQuoteToken(t.db, STUDIO_TENANT, estimateId);
    const page = await readJson<{ quote: PublicQuote }>(await publicApi.handle(new Request(`${PUBLIC}/v1/quote/${token}`)));
    expect(page.quote.starter).toBe(STARTER_QUOTE_FILLED);
    expect(errors).toEqual([]);
  });
});

// --- The pure parts: a snapshot whose starter names a rate -------------------------------------------

const SETTINGS: EstimatorSettings = {
  ...defaultEstimatorSettings("t1"),
  businessName: "Acme Builds",
  contactEmail: "hello@acme.test",
  timeZone: "America/Denver",
};

/** Made-up wordings: the quote's names a $95 an hour change rate; the public's names none. */
const QUOTE_WORDING = "Starter build: the stock features, one round of tweaks. Changes beyond that are billed at $95/hr and agreed first.";
const PUBLIC_WORDING = "Starter build, $3,000 flat: the stock features as they come, with one round of tweaks.";
const MADE_UP_TERMS = { wording: QUOTE_WORDING, rate: /\$95(?![\d,])/ };

const LEAD: EstimateSnapshot = {
  id: "e1",
  number: "EST-2027-0001",
  status: "draft",
  source: "public_tool",
  customerName: "Jordan Rivera",
  customerEmail: "jordan@example.test",
  customerPhone: null,
  jobAddress: null,
  notes: null,
  currency: "USD",
  subtotal: 400000,
  discount: 0,
  taxRateBp: 0,
  taxAmount: 0,
  total: 400000,
  rangeLow: 300000,
  rangeHigh: 500000,
  rangeReasons: [],
  validUntil: null,
  sentAt: null,
  viewedAt: null,
  respondedAt: null,
  approvedAt: null,
  rejectedAt: null,
  expiredAt: null,
  convertedAt: null,
  archivedAt: null,
  responseName: null,
  responseNote: null,
  quoteMessage: null,
  quoteSequence: 0,
  photoCount: 0,
  lines: [{ description: "Booking page", inputsSummary: "Stock", quantity: 1, total: 400000, lowTotal: 300000, highTotal: 500000, options: [], assumption: null }],
  createdAt: "2027-03-01T17:00:00Z",
  updatedAt: "2027-03-01T17:00:00Z",
  recurring: [
    {
      ruleId: "upkeep",
      label: "Upkeep",
      kind: "percent_of_one_time",
      monthlyLow: 20000,
      monthly: 20000,
      monthlyHigh: 20000,
      includedChangeHours: { low: 1, high: 1 },
      termMonths: 12,
      required: "yes",
      requiredBelowCents: null,
      units: null,
      unit: null,
    },
  ],
  starter: QUOTE_WORDING,
  publicStarter: PUBLIC_WORDING,
  warrantyDays: 30,
};

function eventOf(estimate: EstimateSnapshot, type: EstimatorEvent["type"]): EstimatorEvent {
  return { id: "ev1", type, tenantId: "t1", estimateId: estimate.id, occurredAt: "2027-03-01T17:00:00Z", actor: { type: "customer", id: null }, data: { estimate, notify: true } };
}

function partsOf(estimate: EstimateSnapshot, audience: "customer" | "staff", type: EstimatorEvent["type"] = "lead.received") {
  return estimatorEmailParts(eventOf(estimate, type), SETTINGS, { quoteUrl: null, audience });
}

function htmlOf(key: EstimatorEmailHtmlInput["key"], estimate: EstimateSnapshot, audience: "customer" | "staff"): string {
  const parts = partsOf(estimate, audience, isQuoteEmail(key) ? "quote.sent" : "lead.received");
  return estimatorEmailHtml({
    key,
    subject: "Subject",
    settings: SETTINGS,
    locale: "en-US",
    vars: parts.vars,
    estimate,
    quote: null,
    lead: parts.lead,
    links: { quote: "https://acme.test/q/abc", admin: "https://app.acme.test/e/1", book: null },
    notice: null,
    responseNote: null,
    ownerWords: null,
  });
}

describe("estimatorEmailParts: the starter a customer reads before a quote", () => {
  it("every variable and every note of the customer's lead is free of the quote's terms; the public words take their place", () => {
    const { vars, lead } = partsOf(LEAD, "customer");
    // Every variable, so an owner's edited template can't bring the terms back either.
    const found = [
      ...Object.entries(vars).flatMap(([name, value]) => termsIn(value, MADE_UP_TERMS, `{{${name}}}`)),
      ...lead.notes.flatMap((note, i) => termsIn(note, MADE_UP_TERMS, `note ${i}`)),
    ];
    expect(found).toEqual([]);
    expect(vars["estimateLine"]).toContain(PUBLIC_WORDING);
    expect(lead.notes).toContain(PUBLIC_WORDING);
    const html = htmlOf("estimate_lead_customer", LEAD, "customer");
    expect(visibleText(html)).toContain(PUBLIC_WORDING);
    expect(termsIn(html, MADE_UP_TERMS, "html")).toEqual([]);
  });

  it("a snapshot with no public words (a host's own, or one built before 0.11.0): no starter sentence at all", () => {
    const { publicStarter: _dropped, ...older } = LEAD;
    const { vars, lead } = partsOf(older, "customer");
    expect(vars["estimateLine"]).toBe("Estimate: $3,000 – $5,000. Upkeep after the 30-day warranty: $200/mo, 1 hour of changes included; required for the first year, then month to month.");
    expect(lead.notes.join(" ")).not.toContain("Starter build");
    expect(termsIn(htmlOf("estimate_lead_customer", older, "customer"), MADE_UP_TERMS, "html")).toEqual([]);
  });

  it("the office's lead notice says the quote's wording, rate included: it is the office's", () => {
    const { vars, lead } = partsOf(LEAD, "staff");
    expect(vars["estimateLine"]).toContain(QUOTE_WORDING);
    expect(lead.notes).toContain(QUOTE_WORDING);
    expect(visibleText(htmlOf("estimate_lead_staff", LEAD, "staff"))).toContain(QUOTE_WORDING);
  });

  it("once a quote is sent, its emails keep the quote's wording, as before", () => {
    const sent: EstimateSnapshot = { ...LEAD, status: "sent", sentAt: "2027-03-02T17:00:00Z", validUntil: "2027-04-01T06:00:00Z", quoteSequence: 1 };
    // The quote card (here from the snapshot) carries the starter in the quote's words.
    for (const key of ["quote_sent", "quote_follow_up", "quote_accepted_customer", "quote_expired_customer"] as const) {
      expect(visibleText(htmlOf(key, sent, "customer")), key).toContain(QUOTE_WORDING);
    }
    expect(partsOf(sent, "customer", "quote.sent").vars["estimateLine"]).toContain(QUOTE_WORDING);
  });
});
