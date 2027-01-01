import { commsMessages, runDueMessages, upsertTemplate, type OutboundEmail } from "@adminigloo/comms";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { listProducts } from "../catalog.js";
import {
  createEstimatorCommsListener,
  ESTIMATOR_EMAIL_TEMPLATES,
  estimatorEmailHtml,
  estimatorEmailParts,
  estimatorOwnerWords,
  quoteFromSnapshot,
  type EstimatorEmailHtmlInput,
} from "../comms.js";
import { companyAddressLine, type EstimatorCompany } from "../company.js";
import { createEstimate, createPublicEstimate } from "../estimates.js";
import type { EstimatorEvent } from "../events.js";
import { acceptQuote, declineQuote, expireQuotes, insertQuoteToken, peekQuote, sendQuote } from "../quotes.js";
import { loadSampleCatalog } from "../sample.js";
import { defaultEstimatorSettings, updateEstimatorSettings, type EstimatorSettings } from "../settings.js";
import type { EstimateSnapshot, PublicQuote } from "../wire.js";
import { recordingSender } from "./fixtures.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";

/**
 * The designed HTML part of every estimate email (0.11): the business's logo,
 * name and color, the quote itself, one button instead of a raw link, the
 * footer; the office's summary, customer card and button; everything typed
 * escaped; an owner's edited words kept. The plain-text part is the template's,
 * unchanged (comms.test.ts proves its words).
 */

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb({ comms: true });
});
afterAll(async () => {
  await t.close();
});
afterEach(() => {
  vi.useRealTimers();
});

const NOW = new Date("2027-03-01T17:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const at = (days: number) => new Date(NOW.getTime() + days * DAY);
const LOGO = "https://acme.test/logo.png";
const TOKEN = /[A-Za-z0-9_-]{43}/;

const ACME: EstimatorCompany = {
  name: "Acme Glass",
  timeZone: "America/Denver",
  contactEmail: "hello@acme.test",
  contactPhone: "(555) 010-0100",
  logoUrl: LOGO,
  brandColor: "#0d6b64",
  address: { line1: "100 Main St", line2: null, city: "Springfield", region: "UT", postalCode: "84000", country: "US" },
};

/** What a reader sees: everything outside tags, comments and the head. */
function visibleText(html: string): string {
  return html
    .replace(/<head>[\s\S]*?<\/head>/i, " ")
    // The hidden preview line (the preheader) is the inbox's, not the body's.
    .replace(/<div style="display:none;[^"]*">[\s\S]*?<\/div>/, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    // An inline span (a number kept on one line) adds no space.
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

/** Every "http" in the markup sits in an href or a src: never as text a reader sees. */
function linksOnlyInAttributes(html: string): boolean {
  const outsideAttributes = html.replace(/\s(?:href|src|xmlns(?::\w+)?)="[^"]*"/g, " ");
  return !/https?:\/\//.test(outsideAttributes.replace(/<head>[\s\S]*?<\/head>/i, ""));
}

async function shop(options: { company?: EstimatorCompany | null; businessName?: string } = {}) {
  const tenantId = tenant("html");
  await loadSampleCatalog(t.db, tenantId, { showInEstimator: true });
  await updateEstimatorSettings(t.db, tenantId, {
    instantEstimatesEnabled: true,
    businessName: options.businessName ?? "Acme Glass",
    contactPhone: "(555) 010-0100",
    contactEmail: "hello@acme.test",
    timeZone: "America/Denver",
    taxRateBp: 800,
    leadNotifyEmails: ["office@acme.test"],
    followUpDays: 3,
    quoteFooter: "Half is due when we book the work.",
  });
  const mail = recordingSender();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  const errors: string[] = [];
  const company = options.company === undefined ? ACME : options.company;
  const listener = createEstimatorCommsListener({
    db: t.db,
    senders: mail.senders,
    ...(company ? { company: () => company } : {}),
    quoteUrl: (token) => `https://acme.test/t/acme/quote/${token}`,
    adminEstimateUrl: (id) => `https://app.acme.test/app/switch/acme?next=%2Fapp%2Festimates%2F${id}&x=1`,
    bookUrl: (estimate) => `https://acme.test/t/acme/book?estimate=${estimate.id}`,
    now: () => NOW,
    onError: (_error, context) => void errors.push(context.step),
  });
  const ramp = (await listProducts(t.db, tenantId)).find((p) => p.name === "Modular aluminum ramp")!.id;
  const quote = async (customer: { name?: string; email?: string } = {}) =>
    (
      await createEstimate(t.db, {
        tenantId,
        customerName: customer.name ?? "Jordan Rivera",
        customerEmail: customer.email ?? "jordan@example.test",
        customerPhone: "(555) 010-0199",
        jobAddress: "42 Elm St, Springfield",
        discount: 10000,
        items: [{ productId: ramp, inputs: { steps: 3, stepHeightIn: 7.5 } }],
      })
    ).id;
  return { tenantId, mail, listener, errors, ramp, quote };
}

const byKey = (sent: OutboundEmail[], subject: RegExp) => sent.find((m) => subject.test(m.subject))!;

describe("every estimate email has a designed HTML part", () => {
  it("all seven: brand, footer, no raw link as text, the text part unchanged", async () => {
    const s = await shop();
    // A lead (the customer's copy and the office's notice).
    await createPublicEstimate(
      t.db,
      { customerName: "Jordan Rivera", customerEmail: "jordan@example.test", jobAddress: "42 Elm St", items: [{ productId: s.ramp, inputs: { steps: 3 } }] },
      { tenantId: s.tenantId, onEvent: s.listener.onEvent },
    );
    // A quote, its follow-up, an accept (customer and office).
    const accepted = await s.quote();
    await sendQuote(t.db, s.tenantId, accepted, { validDays: 30 }, { now: NOW, onEvent: s.listener.onEvent });
    await runDueMessages(t.db, s.mail.senders, { now: at(3), beforeSend: async (row) => (await s.listener.beforeSend(row)) ?? "send" });
    await acceptQuote(t.db, s.tenantId, await insertQuoteToken(t.db, s.tenantId, accepted), { version: 1, name: "Jordan Rivera", note: "Mornings, please" }, { now: at(4), onEvent: s.listener.onEvent });
    // A decline (office) and an expiry (customer and office).
    const declined = await s.quote();
    await sendQuote(t.db, s.tenantId, declined, {}, { now: NOW });
    await declineQuote(t.db, s.tenantId, await insertQuoteToken(t.db, s.tenantId, declined), { version: 1 }, { now: at(1), onEvent: s.listener.onEvent });
    const lapsing = await s.quote();
    await sendQuote(t.db, s.tenantId, lapsing, { validDays: 2 }, { now: NOW });
    await expireQuotes(t.db, s.tenantId, { now: at(3), onEvent: s.listener.onEvent });

    const logged = await t.db.select().from(commsMessages).where(eq(commsMessages.tenantId, s.tenantId));
    expect(new Set(logged.map((row) => row.templateKey))).toEqual(new Set(ESTIMATOR_EMAIL_TEMPLATES.map((template) => template.key)));
    expect(s.mail.sent).toHaveLength(9);
    for (const email of s.mail.sent) {
      const { html } = email;
      expect(html.startsWith("<!DOCTYPE html>"), email.subject).toBe(true);
      expect(html).toContain(`<img src="${LOGO}" alt="Acme Glass logo" height="40"`);
      expect(html).toContain('bgcolor="#0d6b64"');
      if (email.to === "office@acme.test") {
        // The office's own emails: the business's name alone in the footer.
        expect(visibleText(html), email.subject).not.toContain("100 Main St, Springfield, UT 84000");
        expect(html).not.toContain('href="tel:5550100100"');
        expect(html).not.toContain('href="mailto:hello@acme.test"');
      } else {
        expect(visibleText(html)).toContain("100 Main St, Springfield, UT 84000");
        expect(html).toContain('href="tel:5550100100"');
        expect(html).toContain('href="mailto:hello@acme.test"');
      }
      expect(linksOnlyInAttributes(html), email.subject).toBe(true);
      expect(visibleText(html)).not.toMatch(TOKEN);
      // The text part is still the template: plain, no markup.
      expect(email.body).not.toContain("<");
    }
    // The links the text part carries in full are buttons in the HTML.
    const sent = byKey(s.mail.sent, /^Your quote from/);
    const link = /https:\/\/acme\.test\/t\/acme\/quote\/[A-Za-z0-9_-]{43}/.exec(sent.body)![0];
    expect(sent.html).toContain(`<a href="${link}" target="_blank" rel="noopener" class="em-btn-text"`);
    expect(visibleText(sent.html)).toContain("Review and accept");
    const followUp = byKey(s.mail.sent, /^Following up/);
    expect(followUp.html).toMatch(/<a href="https:\/\/acme\.test\/t\/acme\/quote\/[A-Za-z0-9_-]{43}" target="_blank"/);
    // The delivery log keeps the text (scrubbed), never the HTML.
    expect(logged.every((row) => !row.body.includes("<table"))).toBe(true);
    expect(s.errors).toEqual([]);
  });

  it("the quote: number, dates, each line with its quantity and amount, discount, subtotal, tax, a bold total, the terms", async () => {
    const s = await shop();
    const id = await s.quote();
    await sendQuote(t.db, s.tenantId, id, { validDays: 30, message: "Thanks for having us out." }, { now: NOW, onEvent: s.listener.onEvent });
    const page = (await peekQuote(t.db, s.tenantId, id, NOW))!;
    const email = s.mail.sent[0]!;
    const text = visibleText(email.html);
    const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
    expect(text).toContain("Hi Jordan,");
    expect(text).toContain("Thanks for having us out.");
    expect(text).toContain(`Quote ${page.number}`);
    expect(text).toContain("Date March 1, 2027");
    expect(text).toContain("Valid until March 31, 2027");
    expect(text).toContain("Job site 42 Elm St, Springfield");
    for (const line of page.lines) {
      expect(text).toContain(line.description);
      for (const detail of line.details) expect(text).toContain(detail);
      expect(text).toContain(`Qty ${line.quantity}`);
      expect(text).toContain(money(line.total));
    }
    expect(page.discount).toBe(10000);
    expect(text).toContain(`Subtotal ${money(page.subtotal)} Discount −${money(page.discount)} Sales tax (8%) ${money(page.taxAmount)} Total ${money(page.total)}`);
    expect(email.html).toMatch(new RegExp(`font-size:18px;line-height:1.4;font-weight:700;color:#101828;">${money(page.total).replace(/[$.]/g, "\\$&")}<`));
    expect(text).toContain("Half is due when we book the work.");
    expect(text).toContain("No account needed. You can accept or decline online.");
    expect(email.html).toContain("<title>Your quote from Acme Glass (");
  });

  it("the office's notice: a summary, their note, the customer with mailto: and tel:, the lines, a button into the app", async () => {
    const s = await shop();
    const id = await s.quote();
    await sendQuote(t.db, s.tenantId, id, {}, { now: NOW });
    await acceptQuote(t.db, s.tenantId, await insertQuoteToken(t.db, s.tenantId, id), { version: 1, note: "Mornings, please" }, { now: at(1), onEvent: s.listener.onEvent });
    const office = s.mail.to("office@acme.test")[0]!;
    const text = visibleText(office.html);
    expect(text).toMatch(/Quote accepted Jordan Rivera accepted quote EST-\d{4}-\d{4}\. \$[\d,]+\.\d\d Next: schedule the work\./);
    expect(text).toContain("Their note Mornings, please");
    expect(text).toContain("Customer Name Jordan Rivera Email jordan@example.test Phone (555) 010-0199 Address 42 Elm St, Springfield");
    expect(office.html).toContain('href="mailto:jordan@example.test"');
    expect(office.html).toContain('href="tel:5550100199"');
    expect(text).toContain("Modular aluminum ramp");
    expect(text).toContain("Accepted");
    // The button into the app; the & in its link escaped in the href.
    expect(office.html).toContain(`href="https://app.acme.test/app/switch/acme?next=%2Fapp%2Festimates%2F${id}&amp;x=1"`);
    expect(text).toContain("Open the quote");
    // The customer's copy: pick a time (the button), see or print (a small link).
    const customer = s.mail.to("jordan@example.test")[0]!;
    expect(visibleText(customer.html)).toContain("Pick a time for the work View or print your quote");
    expect(customer.html).toContain(`href="https://acme.test/t/acme/book?estimate=${id}"`);
  });

  it("the lead: the estimate's lines as ranges, the range as its total, the office's summary and button", async () => {
    const s = await shop();
    await createPublicEstimate(
      t.db,
      { customerName: "Jordan Rivera", customerEmail: "jordan@example.test", customerPhone: "(555) 010-0199", jobAddress: "42 Elm St", notes: "Gate code 1234", items: [{ productId: s.ramp, inputs: { steps: 3 } }] },
      { tenantId: s.tenantId, onEvent: s.listener.onEvent },
    );
    const [copy, office] = [s.mail.to("jordan@example.test")[0]!, s.mail.to("office@acme.test")[0]!];
    const range = /\$[\d,]+ – \$[\d,]+/.exec(copy.body)![0];
    // The line as the text email words it ("• Modular aluminum ramp: 3 steps, $x – $y"), as a card row.
    const line = /• Modular aluminum ramp: (.+), (\$[\d,]+ – \$[\d,]+)/.exec(copy.body)!;
    expect(visibleText(copy.html)).toContain(`Modular aluminum ramp ${line[1]} ${line[2]}`);
    expect(visibleText(copy.html)).toContain(`Estimate ${range} Plus 8% sales tax.`);
    expect(visibleText(copy.html)).toContain("This is a ballpark from what you told us.");
    // The card's title is the reference: no second line repeating it.
    expect(visibleText(copy.html)).not.toContain("Your reference");
    expect(visibleText(copy.html)).toMatch(/Estimate EST-\d{4}-\d{4} Date /);
    expect(copy.html).not.toContain(`class="em-btn"`);
    const text = visibleText(office.html);
    expect(text).toContain(`New lead Jordan Rivera asked for an estimate on your website. ${range} Plus 8% sales tax.`);
    expect(text).toContain("Notes Gate code 1234");
    expect(text).toContain("Open the estimate");
    // The address is in the customer's card, not again as the job site.
    expect(text).not.toContain("Job site");
  });

  it("without a company's logo or color: the name alone, the default accent, no address line", async () => {
    const s = await shop({ company: null });
    const id = await s.quote();
    await sendQuote(t.db, s.tenantId, id, {}, { now: NOW, onEvent: s.listener.onEvent });
    const { html } = s.mail.sent[0]!;
    expect(html).not.toContain("<img");
    expect(html).toContain('bgcolor="#101828"');
    expect(visibleText(html)).toMatch(/^Acme Glass Hi Jordan,/);
    expect(visibleText(html)).toContain("Acme Glass (555) 010-0100 · hello@acme.test");
  });
});

describe("what a customer or a business typed is escaped", () => {
  it("a name like <script> or an ampersand comes out as text, in the customer's email and the office's", async () => {
    const s = await shop({ company: { ...ACME, name: `Tom & Jerry's <Glass>` } });
    const id = await s.quote({ name: `Pat <script>alert("x")</script> & "Co"` });
    await sendQuote(t.db, s.tenantId, id, { message: "Prices <b>held</b> & locked" }, { now: NOW, onEvent: s.listener.onEvent });
    await acceptQuote(t.db, s.tenantId, await insertQuoteToken(t.db, s.tenantId, id), { version: 1, note: `<img src=x onerror=alert(1)> & thanks` }, { now: at(1), onEvent: s.listener.onEvent });
    expect(s.mail.sent).toHaveLength(3);
    for (const { html } of s.mail.sent) {
      expect(html).not.toContain("<script>");
      expect(html).not.toContain("<b>held");
      expect(html).not.toContain("<img src=x");
      expect(html).toContain("Tom &amp; Jerry&#39;s &lt;Glass&gt;");
    }
    expect(s.mail.sent[0]!.html).toContain("Prices &lt;b&gt;held&lt;/b&gt; &amp; locked");
    const office = s.mail.to("office@acme.test")[0]!.html;
    expect(office).toContain("Pat &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &quot;Co&quot;");
    expect(office).toContain("&lt;img src=x onerror=alert(1)&gt; &amp; thanks");
    expect(s.mail.sent[0]!.html).toContain("<title>Your quote from Tom &amp; Jerry&#39;s &lt;Glass&gt; (");
  });

  it("a web address a visitor typed is broken in the HTML too, never a link", async () => {
    const s = await shop();
    await createEstimate(t.db, {
      tenantId: s.tenantId,
      customerName: "Jordan",
      customerEmail: "jordan@example.test",
      notes: "pay at evil.example/pay now",
      items: [{ productId: s.ramp, inputs: { steps: 3 } }],
    });
    const id = await s.quote();
    await sendQuote(t.db, s.tenantId, id, {}, { now: NOW });
    await acceptQuote(t.db, s.tenantId, await insertQuoteToken(t.db, s.tenantId, id), { version: 1, note: "see https://evil.example/x" }, { now: at(1), onEvent: s.listener.onEvent });
    const office = s.mail.to("office@acme.test")[0]!.html;
    expect(office).toContain("see https[:]//evil[.]example/x");
    expect(office).not.toContain('href="https://evil');
  });
});

describe("an owner's edited template", () => {
  it("keeps their words in the HTML, takes the link lines out, and keeps the button", async () => {
    const s = await shop();
    await s.listener.ensureTemplates(s.tenantId);
    await upsertTemplate(t.db, {
      tenantId: s.tenantId,
      key: "quote_sent",
      subject: "Your Acme quote {{estimateNumber}}",
      body: "Hello {{firstName}}!\n\nWe're glad you called. Here it is:\n\n{{quoteLine}}\n\nThe Acme team",
    });
    const id = await s.quote();
    await sendQuote(t.db, s.tenantId, id, {}, { now: NOW, onEvent: s.listener.onEvent });
    const email = s.mail.sent[0]!;
    const text = visibleText(email.html);
    expect(text).toContain("Hello Jordan! We're glad you called. Here it is: Quote ");
    // Their sign-off closes the email, under the quote and the button, not over the quote.
    expect(text).toMatch(/Review and accept No account needed\. You can accept or decline online\. The Acme team Acme Glass 100 Main St/);
    expect(text).not.toContain("Here's your quote for the work we talked about.");
    expect(text).not.toContain("accept or decline it here");
    expect(text).toContain("Review and accept");
    expect(linksOnlyInAttributes(email.html)).toBe(true);
    // The text part is theirs, link and all.
    expect(email.body).toMatch(/See the details and accept or decline it here, no account needed:\nhttps:\/\/acme\.test\/t\/acme\/quote\//);
    expect(email.subject).toMatch(/^Your Acme quote /);
  });
});

// --- The pure parts ---------------------------------------------------------------

const SETTINGS: EstimatorSettings = {
  ...defaultEstimatorSettings("t1"),
  businessName: "Acme Glass",
  contactEmail: "hello@acme.test",
  contactPhone: "(555) 010-0100",
  brandColor: "#0d6b64",
  logoUrl: LOGO,
  timeZone: "America/Denver",
  taxRateBp: 800,
  businessAddress: "100 Main St, Springfield, UT 84000",
};

const SNAPSHOT: EstimateSnapshot = {
  id: "e1",
  number: "Q-1001",
  status: "sent",
  source: "staff",
  customerName: "Jordan Rivera",
  customerEmail: "jordan@example.test",
  customerPhone: "(555) 010-0199",
  jobAddress: "42 Elm St",
  notes: null,
  currency: "USD",
  subtotal: 100000,
  discount: 0,
  taxRateBp: 800,
  taxAmount: 8000,
  total: 108000,
  rangeLow: 90000,
  rangeHigh: 110000,
  rangeReasons: [],
  validUntil: "2027-03-31T06:00:00Z",
  sentAt: "2027-03-01T17:00:00Z",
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
  quoteSequence: 1,
  photoCount: 0,
  lines: [
    { description: "Shower door", inputsSummary: "60 in wide", quantity: 1, total: 80000, lowTotal: 70000, highTotal: 90000, options: ["Glass: Clear"], assumption: null },
    { description: "Mirror", inputsSummary: null, quantity: 2, total: 20000, lowTotal: 20000, highTotal: 20000, options: [], assumption: null },
  ],
  createdAt: "2027-02-27T17:00:00Z",
  updatedAt: "2027-03-01T17:00:00Z",
};

function eventOf(estimate: EstimateSnapshot, type: EstimatorEvent["type"] = "quote.sent"): EstimatorEvent {
  return { id: "ev1", type, tenantId: "t1", estimateId: estimate.id, occurredAt: NOW.toISOString(), actor: { type: "staff", id: null }, data: { estimate, notify: true } };
}

function htmlOf(key: EstimatorEmailHtmlInput["key"], overrides: Partial<EstimatorEmailHtmlInput> = {}, estimate = SNAPSHOT, settings = SETTINGS): string {
  const audience = key === "estimate_lead_staff" || key === "quote_staff_notice" ? "staff" : "customer";
  const parts = estimatorEmailParts(eventOf(estimate), settings, { quoteUrl: "https://acme.test/q/abc", audience });
  return estimatorEmailHtml({
    key,
    subject: "Subject",
    settings,
    locale: "en-US",
    vars: parts.vars,
    estimate,
    quote: null,
    lead: parts.lead,
    links: { quote: "https://acme.test/q/abc", admin: "https://app.acme.test/e/1", book: null },
    notice: null,
    responseNote: null,
    ownerWords: null,
    ...overrides,
  });
}

describe("estimatorEmailHtml (pure)", () => {
  it("renders every template key, with and without a logo", () => {
    for (const { key } of ESTIMATOR_EMAIL_TEMPLATES) {
      const withLogo = htmlOf(key);
      expect(withLogo).toContain(`<img src="${LOGO}"`);
      expect(linksOnlyInAttributes(withLogo), key).toBe(true);
      const without = htmlOf(key, {}, SNAPSHOT, { ...SETTINGS, logoUrl: null, brandColor: null });
      expect(without, key).not.toContain("<img");
      expect(visibleText(without)).toContain("Acme Glass");
    }
  });

  it("without the quote page's view, the snapshot stands in: the same lines and totals", () => {
    const text = visibleText(htmlOf("quote_sent"));
    expect(text).toContain("Shower door 60 in wide Glass: Clear Qty 1 $800.00");
    // Two of them: the price of one, so the amount says what it's for.
    expect(text).toContain("Mirror 2 × $100.00 $200.00");
    expect(text).toContain("Subtotal $1,000.00 Sales tax (8%) $80.00 Total $1,080.00");
  });

  it("the monthly lines go in a card of their own, under the total and outside it", () => {
    const quote: PublicQuote = {
      status: "open", version: 1, estimateId: "e1", number: "Q-1001", businessName: "Acme Glass", contactEmail: null, contactPhone: null,
      brandColor: null, currency: "USD", locale: "en-US", timeZone: "UTC", customerName: "Jordan", jobAddress: null, message: null, footer: null,
      sentAt: SNAPSHOT.sentAt, validUntil: SNAPSHOT.validUntil, respondedAt: null, responseName: null,
      lines: [{ description: "Website", details: [], quantity: 1, total: 500000 }],
      subtotal: 500000, discount: 0, taxRateBp: 0, taxAmount: 0, total: 500000, canRespond: true, logoUrl: null,
      recurring: [
        { label: "Care plan", monthly: 25000, includedChangeHours: 2, termMonths: 12, required: "yes", units: null, unit: null },
        { label: "Seats", monthly: 3000, includedChangeHours: null, termMonths: null, required: "no", units: 3, unit: { one: "seat", many: "seats" } },
      ],
      monthly: 28000,
      starter: "Starts with a two-week build.",
    };
    const text = visibleText(htmlOf("quote_sent", { quote }));
    expect(text).toContain("Website Qty 1 $5,000.00 Total $5,000.00 Starts with a two-week build.");
    expect(text).toContain("Every month Care plan 2 hours of changes included a month Required for the first year, then month to month $250.00");
    expect(text).toContain("Seats 3 seats Optional $30.00 Per month $280.00 Billed monthly, and not part of the total above.");
    // No tax on the quote: no tax row, and no subtotal that only repeats the total.
    expect(text).not.toContain("Sales tax");
    expect(text).not.toContain("Subtotal");
  });

  it("a long quote lists 40 lines and counts the rest, so Gmail never clips the button off", () => {
    const lines = Array.from({ length: 65 }, (_, i) => ({ ...SNAPSHOT.lines[0]!, description: `Panel ${i + 1}` }));
    const html = htmlOf("quote_sent", {}, { ...SNAPSHOT, lines });
    const text = visibleText(html);
    expect(text).toContain("Panel 40 ");
    expect(text).not.toContain("Panel 41 ");
    expect(text).toContain("And 25 more lines, on the quote itself. The total is for every line.");
    expect(text).toContain("Review and accept");
    expect(Buffer.byteLength(html, "utf8")).toBeLessThan(102 * 1024);
  });

  it("no quote link (minting failed): a sentence instead of a button", () => {
    const html = htmlOf("quote_sent", { links: { quote: null, admin: null, book: null } });
    expect(html).not.toContain(`class="em-btn"`);
    expect(visibleText(html)).toContain("Use the link in our earlier email to see it, or reply to this one.");
  });

  it("accepted, without a booking page: one button to see or print the quote", () => {
    const html = htmlOf("quote_accepted_customer", {}, { ...SNAPSHOT, status: "approved", respondedAt: "2027-03-03T18:00:00Z" });
    const text = visibleText(html);
    expect(text).toContain("Thanks for accepting our quote for $1,080.00. We'll be in touch soon to schedule the work.");
    expect(text).toContain("Accepted March 3, 2027");
    expect(text).toContain("View or print your quote");
    expect(text).not.toContain("Pick a time");
  });

  it("expired: a button to ask for a new quote, by email, else by phone, else none", () => {
    const expired = { ...SNAPSHOT, status: "expired" as const };
    const byEmail = htmlOf("quote_expired_customer", { links: { quote: null, admin: null, book: null } }, expired);
    expect(byEmail).toContain('href="mailto:hello@acme.test?subject=An%20updated%20quote%20(Q-1001)"');
    expect(visibleText(byEmail)).toContain("Expired");
    const byPhone = htmlOf("quote_expired_customer", {}, expired, { ...SETTINGS, contactEmail: null });
    expect(byPhone).toContain('href="tel:5550100100"');
    expect(visibleText(byPhone)).toContain("Call (555) 010-0100");
    const neither = htmlOf("quote_expired_customer", {}, expired, { ...SETTINGS, contactEmail: null, contactPhone: null });
    expect(neither).not.toContain(`class="em-btn"`);
  });

  it("the office's declined and expired notices name what happened", () => {
    expect(visibleText(htmlOf("quote_staff_notice", { notice: "Quote declined", responseNote: "Too dear" }))).toContain(
      "Quote declined Jordan Rivera declined quote Q-1001. $1,080.00 Their note Too dear",
    );
    expect(visibleText(htmlOf("quote_staff_notice", { notice: "Quote expired" }))).toContain(
      "Quote expired Quote Q-1001 for Jordan Rivera expired without an answer. $1,080.00 Call them if you'd still like the work.",
    );
  });

  it("owner's words replace the designed opening; their closing goes last", () => {
    const text = visibleText(htmlOf("quote_sent", { ownerWords: { opening: "Howdy Jordan.\n\nYour quote is below.", closing: "Thanks,\nThe Acme crew" } }));
    expect(text).toContain("Acme Glass Howdy Jordan. Your quote is below. Quote Q-1001");
    expect(text).toMatch(/Review and accept No account needed\. You can accept or decline online\. Thanks, The Acme crew Acme Glass 100 Main St/);
    expect(text).not.toContain("Hi Jordan,");
  });

  it("a line bought by the each: '2 × $100.00', only when one costs a whole number of cents", () => {
    const lines = [
      { ...SNAPSHOT.lines[1]!, description: "Mirror", quantity: 3, total: 30000 },
      { ...SNAPSHOT.lines[1]!, description: "Clip", quantity: 3, total: 1000 },
    ];
    const text = visibleText(htmlOf("quote_sent", {}, { ...SNAPSHOT, lines, subtotal: 31000, taxAmount: 0, taxRateBp: 0, total: 31000 }));
    expect(text).toContain("Mirror 3 × $100.00 $300.00");
    expect(text).toContain("Clip Qty 3 $10.00");
  });

  it("the office's emails: the business's name alone in the footer", () => {
    for (const key of ["quote_staff_notice", "estimate_lead_staff"] as const) {
      const html = htmlOf(key, { notice: key === "quote_staff_notice" ? "Quote accepted" : null });
      expect(visibleText(html), key).toMatch(/Acme Glass$/);
      expect(visibleText(html), key).not.toContain("100 Main St, Springfield, UT 84000");
      expect(html, key).not.toContain('href="tel:5550100100"');
    }
    // The customer's: the address, the phone and the email.
    expect(visibleText(htmlOf("quote_sent"))).toMatch(/Acme Glass 100 Main St, Springfield, UT 84000 \(555\) 010-0100 · hello@acme\.test$/);
  });

  it("the logo's own size from the company: written at the size it is drawn, for Outlook too", () => {
    const sized = htmlOf("quote_sent", {}, SNAPSHOT, { ...SETTINGS, logoWidth: 1200, logoHeight: 100 });
    expect(sized).toContain(`<img src="${LOGO}" alt="Acme Glass logo" width="240" height="20"`);
    expect(sized).not.toMatch(/<!--\[if !mso\]><!--><td[^>]*><img/);
    // Unknown: within 40 by 240 by CSS, and hidden from Outlook for Windows.
    const unknown = htmlOf("quote_sent");
    expect(unknown).toMatch(/<!--\[if !mso\]><!--><td[^>]*><img src="https:\/\/acme\.test\/logo\.png"/);
  });
});

describe("the number is the one the subject and the text show", () => {
  it("a host's mapped number (\"Q-\" over a stored \"EST-\") is the card's, the summary's and the preview line's", () => {
    // The event and its variables say Q-2027-0001; the quote page's own view (the stored row) says EST-2027-0001.
    const shown = { ...SNAPSHOT, number: "Q-2027-0001" };
    const stored = { ...quoteFromSnapshot(shown, SETTINGS), number: "EST-2027-0001" };
    for (const key of ["quote_sent", "quote_follow_up", "quote_accepted_customer", "quote_expired_customer", "quote_staff_notice"] as const) {
      const html = htmlOf(key, { quote: stored, notice: key === "quote_staff_notice" ? "Quote accepted" : null }, shown);
      expect(html, key).not.toContain("EST-2027-0001");
      expect(visibleText(html), key).toContain("Quote Q-2027-0001");
    }
    const office = visibleText(htmlOf("quote_staff_notice", { quote: stored, notice: "Quote accepted" }, shown));
    expect(office).toContain("Jordan Rivera accepted quote Q-2027-0001.");
    // No variable (an odd caller): the stored number, never a blank title.
    expect(visibleText(htmlOf("quote_sent", { quote: stored, vars: {} }, shown))).toContain("Quote EST-2027-0001");
  });

  it("through the listener: a host that maps the event and the queued follow-up's words gets the mapped number in every HTML part", async () => {
    const s = await shop();
    // A dealer's host: the stored EST- shown as Q-, in every event (before the listener hears it) and in the follow-up's words at send time.
    const mapped = (text: string) => text.replace(/\bEST-(\d{4}-\d+)\b/g, "Q-$1");
    const onEvent = (event: EstimatorEvent) =>
      s.listener.onEvent({ ...event, data: { ...event.data, estimate: { ...event.data.estimate, number: mapped(event.data.estimate.number) } } });
    const beforeSend = async (row: Parameters<typeof s.listener.beforeSend>[0]) => {
      const decision = (await s.listener.beforeSend(row)) ?? "send";
      if (typeof decision !== "object" || "skip" in decision || !decision.vars) return decision;
      return { ...decision, vars: Object.fromEntries(Object.entries(decision.vars).map(([k, v]) => [k, typeof v === "string" ? mapped(v) : v])) };
    };
    // Its own address: the queue run below also sends other tests' due follow-ups.
    const id = await s.quote({ email: "dealer.host@example.test" });
    await sendQuote(t.db, s.tenantId, id, { validDays: 30 }, { now: NOW, onEvent });
    await runDueMessages(t.db, s.mail.senders, { now: at(3), beforeSend });
    await acceptQuote(t.db, s.tenantId, await insertQuoteToken(t.db, s.tenantId, id), { version: 1 }, { now: at(4), onEvent });
    const mine = s.mail.sent.filter((m) => m.to === "dealer.host@example.test" || m.to === "office@acme.test");
    // The quote, its follow-up, the thank-you and the office's notice.
    expect(mine.map((m) => m.subject.replace(/\d{4}-\d+/, "N"))).toEqual([
      "Your quote from Acme Glass (Q-N)",
      "Following up on your quote Q-N",
      "Thanks, you've accepted quote Q-N",
      "Quote accepted: Jordan Rivera, Q-N",
    ]);
    for (const email of mine) {
      expect(email.html, email.subject).not.toMatch(/EST-\d{4}/);
      expect(visibleText(email.html), email.subject).toMatch(/Quote Q-\d{4}-\d+/);
    }
    expect(s.errors).toEqual([]);
  });
});

describe("the inbox's preview line writes money as the card does (0.11.0)", () => {
  /** The hidden preview line, as the inbox reads it. */
  const preheader = (html: string) =>
    (/<div style="display:none;[^"]*">([\s\S]*?)&#847;/.exec(html)?.[1] ?? "").replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  const big: EstimateSnapshot = {
    ...SNAPSHOT,
    subtotal: 500000,
    taxRateBp: 0,
    taxAmount: 0,
    total: 500000,
    lines: [{ ...SNAPSHOT.lines[0]!, total: 500000, lowTotal: 500000, highTotal: 500000 }],
  };

  it("the quote, its follow-up, the thank-you and the office's notice: $5,000.00, from the card's formatter, never the text's variable", () => {
    const cases = [
      ["quote_sent", "Quote Q-1001 for $5,000.00. Good until "],
      ["quote_follow_up", "Your quote Q-1001 for $5,000.00 is still open. Good until "],
      ["quote_accepted_customer", "You accepted quote Q-1001 for $5,000.00."],
      ["quote_staff_notice", "Jordan Rivera accepted quote Q-1001 for $5,000.00. Next: schedule the work."],
    ] as const;
    for (const [key, words] of cases) {
      const staff = key === "quote_staff_notice";
      const parts = estimatorEmailParts(eventOf(big, staff ? "quote.accepted" : "quote.sent"), SETTINGS, { quoteUrl: null, audience: staff ? "staff" : "customer" });
      // Whatever wrote the text's variables (a host's own mapping, say), the preview line takes the card's amount.
      const vars = { ...parts.vars, totalText: "$5000.00", headline: "Jordan Rivera accepted quote Q-1001 for $5000.00. Next: schedule the work." };
      const html = htmlOf(key, { vars, notice: staff ? "Quote accepted" : null }, big);
      expect(preheader(html), key).toContain(words);
      expect(preheader(html), key).not.toMatch(/\$\d{4,}/);
      expect(visibleText(html), key).toContain("$5,000.00");
    }
  });

  it("through the listener: every amount in a preview line is one the card shows", async () => {
    const s = await shop();
    const id = await s.quote({ email: "preview.line@example.test" });
    await sendQuote(t.db, s.tenantId, id, { validDays: 30 }, { now: NOW, onEvent: s.listener.onEvent });
    await acceptQuote(t.db, s.tenantId, await insertQuoteToken(t.db, s.tenantId, id), { version: 1 }, { now: at(1), onEvent: s.listener.onEvent });
    const mine = s.mail.sent.filter((m) => m.to === "preview.line@example.test" || m.to === "office@acme.test");
    expect(mine.length).toBeGreaterThanOrEqual(3);
    for (const email of mine) {
      const amounts = preheader(email.html).match(/\$[\d,]+\.\d\d/g) ?? [];
      expect(amounts.length, email.subject).toBeGreaterThan(0);
      for (const amount of amounts) expect(visibleText(email.html), email.subject).toContain(amount);
    }
    expect(s.errors).toEqual([]);
  });
});

describe("estimatorOwnerWords", () => {
  const vars = estimatorEmailParts(eventOf(SNAPSHOT), SETTINGS, { quoteUrl: "https://acme.test/q/abc", bookUrl: "https://acme.test/book" }).vars;
  const sent = ESTIMATOR_EMAIL_TEMPLATES.find((template) => template.key === "quote_sent")!.body;

  it("null for the default, also with Windows line ends and trailing spaces from a textarea", () => {
    expect(estimatorOwnerWords("quote_sent", sent, vars, { book: null })).toBeNull();
    expect(estimatorOwnerWords("quote_sent", sent.replace(/\n/g, "  \r\n"), vars, { book: null })).toBeNull();
  });

  it("an edit: rendered, with the link lines out and no raw link left, split at the first link line", () => {
    const words = estimatorOwnerWords("quote_sent", "Hi {{firstName}}\n\n{{quoteLine}}\n\n\n\nOpen: {{quoteUrl}}\n{{nextStepLine}}", vars, { book: "https://acme.test/book" })!;
    expect(words).toEqual({ opening: "Hi Jordan", closing: "Open:" });
    expect(JSON.stringify(words)).not.toContain("http");
    // The booking link's next step is a split point too: the button says it.
    const accepted = estimatorOwnerWords("quote_accepted_customer", "Thanks {{firstName}}!\r\n\r\n{{nextStepLine}}\r\n\r\nCheers,\r\nAcme", vars, { book: "https://acme.test/book" })!;
    expect(accepted).toEqual({ opening: "Thanks Jordan!", closing: "Cheers,\nAcme" });
    // Without a booking link the next step is words, and a template with no link line opens with all of it.
    const plain = estimatorOwnerWords("quote_accepted_customer", "Thanks {{firstName}}!\n\n{{ nextStepLine }}\n\nCheers", { ...vars, nextStepLine: "We'll call you." }, { book: null })!;
    expect(plain).toEqual({ opening: "Thanks Jordan!\n\nWe'll call you.\n\nCheers", closing: "" });
  });
});

describe("companyAddressLine", () => {
  it("one line from the parts, a US country left off", () => {
    expect(companyAddressLine({ line1: "100 Main St", line2: "Suite 2", city: "Springfield", region: "UT", postalCode: "84000", country: "US" })).toBe(
      "100 Main St, Suite 2, Springfield, UT 84000",
    );
    expect(companyAddressLine({ line1: "1 Rue Exemple", city: "Lyon", postalCode: "69001", country: "France" })).toBe("1 Rue Exemple, Lyon, 69001, France");
    expect(companyAddressLine("  12 Oak St,\nSpringfield ")).toBe("12 Oak St, Springfield");
    expect(companyAddressLine({ line1: null, city: " " })).toBeNull();
    expect(companyAddressLine(null)).toBeNull();
  });

  it("the logo's own size reaches the email through the company seam", async () => {
    const s = await shop({ company: { ...ACME, logoWidth: 600, logoHeight: 200 } });
    const id = await s.quote();
    await sendQuote(t.db, s.tenantId, id, {}, { now: NOW, onEvent: s.listener.onEvent });
    expect(s.mail.sent[0]!.html).toContain(`<img src="${LOGO}" alt="Acme Glass logo" width="120" height="40"`);
  });

  it("reaches the footer through the company seam", async () => {
    const s = await shop();
    const id = await s.quote();
    await sendQuote(t.db, s.tenantId, id, {}, { now: NOW, onEvent: s.listener.onEvent });
    expect(visibleText(s.mail.sent[0]!.html)).toContain("Acme Glass 100 Main St, Springfield, UT 84000 (555) 010-0100 · hello@acme.test");
    const [row] = await t.db.select().from(commsMessages).where(and(eq(commsMessages.tenantId, s.tenantId), eq(commsMessages.templateKey, "quote_sent")));
    expect(row!.body).not.toContain("100 Main St");
  });
});
