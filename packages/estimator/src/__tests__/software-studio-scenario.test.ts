import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { estimatorEmailVars } from "../comms.js";
import {
  createEstimatorAdminHandlers,
  createEstimatorHandlers,
  getEstimatorSettings,
  issueQuoteToken,
  loadCatalog,
  type CalculateEstimateResponse,
  type EstimateDetail,
  type EstimatorEvent,
  type PublicConfig,
  type PublicQuote,
} from "../index.js";
import { readJson } from "./fixtures.js";
import { createTestDb, type TestDb } from "./pglite.js";
import {
  BASE,
  CALENDAR,
  CARE_PLAN,
  CONNECTIONS,
  DOCS,
  FORMS,
  FRANCHISE,
  GALLERY,
  HOUR,
  LANGUAGES,
  MINIMUM_LABEL,
  NEWSLETTER,
  PORTAL,
  SOFTWARE_STUDIO_CATALOG,
  STARTER_PUBLIC_FILLED,
  STARTER_QUOTE_FILLED,
  STUDIO_IDS,
  STUDIO_SETTINGS,
  STUDIO_TENANT,
  studioRules,
} from "./software-studio-book.js";

/**
 * THREE SAMPLE ESTIMATES, THROUGH THE PACKAGE (0.10). A made-up software
 * studio loads its made-up book (software-studio-book.ts: a $120 hour, a
 * $4,000 minimum, a care plan of 15% a year with a $250 floor, required below
 * $8,000) and each sample goes through the public `calculate-estimate`, the
 * submit, the staff detail, the quote the customer opens and the lead email's
 * variables, on a real Postgres (PGlite), with nothing calling a model.
 *
 * Every cent below is worked out by hand in the comments beside it (hours ×
 * $120, the typical answer the midpoint of each band). A business's own
 * price book is checked against its own sample quotes in its own repo, not
 * here: the kit carries no real price list.
 */

const NOW = new Date("2026-12-30T17:00:00Z");
const PUBLIC = "https://studio.test/api/estimator";
const ADMIN = "https://studio.test/api/admin/estimator";

let t: TestDb;
const events: EstimatorEvent[] = [];
let publicApi: ReturnType<typeof createEstimatorHandlers>;
let adminApi: ReturnType<typeof createEstimatorAdminHandlers>;
const id = (name: string) => STUDIO_IDS.product(name);
/** Hours at the made-up $120 rate, in cents. */
const h = (hours: number) => hours * HOUR;

function post(url: string, body: unknown, method: "POST" | "PUT" = "POST"): Request {
  return new Request(url, { method, headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) });
}

/** Whole dollars, as an estimate prints them: "$4,000–$6,960". */
function dollars(cents: number): string {
  return `$${Math.round(cents / 100).toLocaleString("en-US")}`;
}
function span(low: number, high: number): string {
  return Math.round(low / 100) === Math.round(high / 100) ? dollars(low) : `${dollars(low)}–${dollars(high)}`;
}

/** Nothing staff-only in a public body: no hours, quantities, costs, margins or breakdown, and no "8 h". */
function expectNothingStaffOnly(body: unknown, where: string): void {
  const text = JSON.stringify(body);
  const keys: string[] = [];
  JSON.parse(text, (key, value) => {
    keys.push(key);
    return value;
  });
  for (const forbidden of ["hours", "quantities", "cost", "marginBp", "breakdown"]) expect(keys, `${where}: ${forbidden}`).not.toContain(forbidden);
  expect(text, where).not.toMatch(/\d h\b/);
}

beforeAll(async () => {
  t = await createTestDb();
  await loadCatalog(t.db, STUDIO_TENANT, SOFTWARE_STUDIO_CATALOG, {
    ids: STUDIO_IDS,
    showInEstimator: true,
    settings: STUDIO_SETTINGS,
    estimateRules: studioRules(),
    now: NOW,
  });
  const onEvent = (event: EstimatorEvent) => {
    events.push(event);
  };
  publicApi = createEstimatorHandlers({ db: t.db, tenantId: STUDIO_TENANT, now: () => NOW, emailsEnabled: true, onEvent });
  adminApi = createEstimatorAdminHandlers({ db: t.db, tenantId: STUDIO_TENANT, authorize: () => ({ userId: "owner" }), now: () => NOW, onEvent });
});

afterAll(async () => {
  await t.close();
});

interface Sample {
  name: string;
  body: Record<string, unknown>;
  /** The price card's lines (an included line isn't one of them). */
  lines: Array<[string, number, number]>;
  adjustments: Array<[string, number, number]>;
  labor: [number, number];
  oneTime: [number, number];
  minimumLifted: boolean;
  upkeep: [number, number];
  hours: [number, number];
  required: "yes" | "no" | "if_under";
  /** The point the estimate is saved at, and its care plan there. */
  point: number;
  upkeepAtPoint: number;
  /** The one-time price and care plan as the estimate prints them, whole dollars. */
  printed: { oneTime: string; upkeep: string; upkeepSentence: string };
  starter: boolean;
  licensed: boolean;
  /** The staff detail: every line, an included one at $0. */
  detailOrder: string[];
}

const SAMPLES: Sample[] = [
  {
    name: "1. A small business's first tools, stock",
    body: {
      items: [
        { productId: id(CALENDAR), inputs: { tier: 0 } },
        { productId: id(PORTAL), inputs: { tier: 0 } },
        { productId: id(CONNECTIONS), inputs: { connections: 2 } },
        { productId: id(LANGUAGES), inputs: { languages: 1 } },
      ],
      useType: "internal",
      customerCompanyBand: "one",
    },
    lines: [
      // Stock 3–5–7 h; 7–11–15 h; the foundation 12–24–36 h. Two connections and one language are included ($0).
      [CALENDAR, h(3), h(7)],
      [PORTAL, h(7), h(15)],
      [BASE, h(12), h(36)],
    ],
    adjustments: [],
    // 3 + 7 + 12 = 22 h = $2,640; 7 + 15 + 36 = 58 h = $6,960.
    labor: [264_000, 696_000],
    // The $4,000 minimum lifts the low end; the point (5 + 11 + 24 = 40 h = $4,800) is above it.
    oneTime: [400_000, 696_000],
    minimumLifted: true,
    // 15% a year of $4,000 is $50 a month, of $6,960 $87: both under the $250 floor.
    upkeep: [25_000, 25_000],
    hours: [1, 1],
    // $6,960 is under $8,000 at every end.
    required: "yes",
    point: 480_000,
    upkeepAtPoint: 25_000,
    printed: {
      oneTime: "$4,000–$6,960",
      upkeep: "$250/mo",
      upkeepSentence: "Care plan after the 30-day warranty: $250/mo, 1 hour of changes included; required for the first year, then month to month.",
    },
    starter: true,
    licensed: false,
    detailOrder: [CALENDAR, PORTAL, CONNECTIONS, LANGUAGES, BASE, MINIMUM_LABEL],
  },
  {
    name: "2. A members' club: an event calendar, forms with signatures, a member portal, a newsletter",
    body: {
      items: [
        { productId: id(CALENDAR), inputs: { tier: 1 } },
        { productId: id(FORMS), inputs: { tier: 1, signatures: 1 } },
        { productId: id(PORTAL), inputs: { tier: 0 } },
        { productId: id(NEWSLETTER), inputs: { tier: 0 } },
        { productId: id(CONNECTIONS), inputs: { connections: 3 } },
        { productId: id(LANGUAGES), inputs: { languages: 2 } },
      ],
      modifiers: [{ id: "brand_styling", answer: "yes" }],
      useType: "internal",
      customerCompanyBand: "one",
    },
    lines: [
      [CALENDAR, h(10), h(26)], // tailored 10–18–26 h
      [FORMS, h(36), h(96)], // tailored 26–48–70 h + signatures 10–18–26 h
      [PORTAL, h(7), h(15)], // stock 7–11–15 h
      [NEWSLETTER, h(3), h(9)], // stock 3–6–9 h
      [CONNECTIONS, h(9), h(23)], // 3, 2 included: one at 9–16–23 h
      [LANGUAGES, h(5), h(11)], // 2, 1 included: one at 5–8–11 h
      [BASE, h(12), h(36)],
    ],
    // The features: 56–101–146 h = $6,720 / $12,120 / $17,520; brand styling 10% / 20% / 30% of it.
    adjustments: [["Brand styling", 67_200, 525_600]],
    // $6,720 + $672 + $1,080 + $600 + $1,440 = $10,512; $17,520 + $5,256 + $2,760 + $1,320 + $4,320 = $31,176.
    labor: [1_051_200, 3_117_600],
    oneTime: [1_051_200, 3_117_600],
    minimumLifted: false,
    // 15% a year a month (1.25%): $131.40 → the $250 floor; $389.70 at the high end, $390 in whole dollars (1 floor, 1 hour).
    upkeep: [25_000, 39_000],
    hours: [1, 1],
    // $10,512 is already over $8,000.
    required: "no",
    // $12,120 + $2,424 (20%) + $1,920 + $960 + $2,880 = $20,304; its care plan 1.25% = $253.80, so $254 (owner default A).
    point: 2_030_400,
    upkeepAtPoint: 25_400,
    printed: {
      oneTime: "$10,512–$31,176",
      upkeep: "$250–$390/mo",
      upkeepSentence: "Care plan after the 30-day warranty: $250–$390/mo, 1 hour of changes included; declinable after the warranty.",
    },
    starter: false,
    licensed: false,
    detailOrder: [CALENDAR, FORMS, PORTAL, NEWSLETTER, "Brand styling", CONNECTIONS, LANGUAGES, BASE],
  },
  {
    name: "3. A franchise reselling its knowledge base to 40 client companies",
    body: {
      items: [
        { productId: id(FRANCHISE), inputs: { tier: 1 } },
        { productId: id(DOCS), inputs: { tier: 2 } },
        { productId: id(PORTAL), inputs: { tier: 1 } },
        { productId: id(GALLERY), inputs: { tier: 0 } },
        { productId: id(CONNECTIONS), inputs: { connections: 2 } },
        { productId: id(LANGUAGES), inputs: { languages: 1 } },
      ],
      useType: "customers_pay",
      customerCompanyBand: "26_100",
    },
    lines: [
      [FRANCHISE, h(32), h(76)], // tailored 32–54–76 h; it brings its own base
      [DOCS, h(54), h(136)], // extended 54–95–136 h
      [PORTAL, h(18), h(36)], // tailored 18–27–36 h
      [GALLERY, h(2), h(6)], // stock 2–4–6 h
    ],
    adjustments: [],
    // 32 + 54 + 18 + 2 = 106 h = $12,720; 76 + 136 + 36 + 6 = 254 h = $30,480.
    labor: [1_272_000, 3_048_000],
    oneTime: [1_272_000, 3_048_000],
    minimumLifted: false,
    // 1.25% of $12,720 is $159 → the $250 floor; of $30,480, $381 (1 floor, 1 hour).
    upkeep: [25_000, 38_100],
    hours: [1, 1],
    required: "no",
    // 54 + 95 + 27 + 4 = 180 h = $21,600; 1.25% = $270.
    point: 2_160_000,
    upkeepAtPoint: 27_000,
    printed: {
      oneTime: "$12,720–$30,480",
      upkeep: "$250–$381/mo",
      upkeepSentence: "Care plan after the 30-day warranty: $250–$381/mo, 1 hour of changes included; declinable after the warranty.",
    },
    starter: false,
    licensed: true,
    detailOrder: [FRANCHISE, DOCS, PORTAL, GALLERY, CONNECTIONS, LANGUAGES],
  },
];

describe("the config asks the estimate's questions", () => {
  it("public modifiers, how it'll be used and how many companies; each software product's stage", async () => {
    const config = await readJson<PublicConfig>(await publicApi.handle(new Request(`${PUBLIC}/v1/config`)));
    expect(config.estimate).toEqual({
      modifiers: [
        { id: "brand_styling", label: "Brand styling", question: "Should it be styled to your brand?" },
        { id: "fast_track", label: "Fast track", question: "Do you need it in half the usual time?" },
      ],
      askUseType: true,
      askCompanyBand: true,
    });
    const calendar = config.products.find((p) => p.id === id(CALENDAR));
    expect(calendar?.stage).toBe("feature");
    expect(calendar?.fields[0]).toMatchObject({ key: "tier", kind: "choice", required: true });
    expect(config.products.find((p) => p.id === id(LANGUAGES))?.stage).toBe("addon");
    expectNothingStaffOnly(config, "config");
  });
});

describe.each(SAMPLES)("$name", (sample) => {
  let estimateId = "";

  it("calculate-estimate prices it as worked out by hand", async () => {
    const res = await publicApi.handle(post(`${PUBLIC}/v1/calculate-estimate`, sample.body));
    expect(res.status).toBe(200);
    const body = await readJson<CalculateEstimateResponse>(res);
    expectNothingStaffOnly(body, "calculate-estimate");
    expect(body.status).toBe("priced");
    const price = body.price!;
    expect(price.lines.map((l) => [l.description, l.low, l.high])).toEqual(sample.lines);
    expect(price.adjustments.map((a) => [a.label, a.low, a.high])).toEqual(sample.adjustments);
    // The labor before the minimum.
    const labor = [
      price.lines.reduce((sum, l) => sum + l.low, 0) + price.adjustments.reduce((sum, a) => sum + a.low, 0),
      price.lines.reduce((sum, l) => sum + l.high, 0) + price.adjustments.reduce((sum, a) => sum + a.high, 0),
    ];
    expect(labor).toEqual(sample.labor);
    expect([price.oneTime.low, price.oneTime.high]).toEqual(sample.oneTime);
    expect(span(price.oneTime.low, price.oneTime.high)).toBe(sample.printed.oneTime);
    expect(price.minimumLifted).toBe(sample.minimumLifted);
    expect([price.onCall, price.onCallNote]).toEqual(["none", null]);
    expect(price.recurring).toEqual([
      {
        label: CARE_PLAN,
        monthlyLow: sample.upkeep[0],
        monthlyHigh: sample.upkeep[1],
        includedChangeHours: { low: sample.hours[0], high: sample.hours[1] },
        termMonths: 12,
        required: sample.required,
        requiredBelowCents: 800_000,
      },
    ]);
    expect(`${span(price.monthly.low, price.monthly.high)}/mo`).toBe(sample.printed.upkeep);
    expect(price.yearly).toEqual({ low: sample.upkeep[0] * 12, high: sample.upkeep[1] * 12 });
    expect(price.licensedOnTheCall).toBe(sample.licensed);
    expect(price.starter).toBe(sample.starter ? STARTER_PUBLIC_FILLED : null);
    expect(price.taxNote).toBeNull();
    for (const line of price.lines) expect(line.working.length, line.description).toBeGreaterThan(0);
  });

  it("the submit saves the range it showed", async () => {
    events.length = 0;
    const res = await publicApi.handle(
      post(`${PUBLIC}/v1/submit`, { ...sample.body, name: "Pat Lee", email: "pat@example.test", fillMs: 5000 }),
    );
    expect(res.status).toBe(201);
    const body = await readJson<{ estimateId: string; range: { low: number; high: number }; subtotal: number }>(res);
    expectNothingStaffOnly(body, "submit");
    expect([body.range.low, body.range.high]).toEqual(sample.oneTime);
    expect(body.subtotal).toBe(sample.point);
    estimateId = body.estimateId;
  });

  it("the staff detail: every line in plan order (an included one at $0), the terms, the hours for costs.view", async () => {
    const res = await adminApi.handle(new Request(`${ADMIN}/v1/admin/estimates/${estimateId}`));
    const { estimate } = await readJson<{ estimate: EstimateDetail }>(res);
    expect(estimate.lines.map((l) => l.description)).toEqual(sample.detailOrder);
    expect(estimate.rangeLow).toBe(sample.oneTime[0]);
    expect(estimate.rangeHigh).toBe(sample.oneTime[1]);
    expect(estimate.subtotal).toBe(sample.point);
    expect(estimate.total).toBe(sample.point);
    expect(estimate.monthly).toEqual({ low: sample.upkeep[0], point: sample.upkeepAtPoint, high: sample.upkeep[1] });
    expect(estimate.recurring?.map((r) => [r.ruleId, r.monthlyLow, r.monthly, r.monthlyHigh, r.required])).toEqual([
      ["care_plan", sample.upkeep[0], sample.upkeepAtPoint, sample.upkeep[1], sample.required],
    ]);
    expect(estimate.licensedOnTheCall).toBe(sample.licensed);
    expect(estimate.useType).toBe((sample.body as { useType: string }).useType);
    expect(estimate.minimumCents).toBe(400_000);
    expect(estimate.warrantyDays).toBe(30);
    const first = estimate.lines.find((l) => l.description === CALENDAR || l.description === FRANCHISE);
    expect(first?.hours).toBeTruthy();
    for (const line of estimate.lines.filter((l) => l.kind)) expect(line.hours).toBeUndefined();
    // What the customer answered stays visible on an included line.
    const included = estimate.lines.filter((l) => l.total === 0 && l.lowTotal === 0 && l.highTotal === 0 && !l.kind);
    for (const line of included) expect(line.inputsSummary).toMatch(/\(included\)$/);
    if (sample.starter) expect(estimate.starter).toBe(STARTER_QUOTE_FILLED);
    else expect(estimate.starter).toBeUndefined();
  });

  it("the lead email says the care plan (and the starter) in words", async () => {
    const lead = events.find((event) => event.type === "lead.received");
    expect(lead).toBeTruthy();
    const settings = await getEstimatorSettings(t.db, STUDIO_TENANT);
    const vars = estimatorEmailVars(lead!, settings, { quoteUrl: null });
    // The email writes a range "$250 – $390"; the sample "$250–$390".
    const said = vars["estimateLine"]!.replace(/ – /g, "–");
    expect(said).toContain(sample.printed.upkeepSentence);
    expect(said.startsWith(`Estimate: ${sample.printed.oneTime}.`)).toBe(true);
    // The customer's copy: the starter in the public words the price card
    // showed, never the quote's wording or the change rate it names (0.11.0).
    if (sample.starter) expect(said).toContain(STARTER_PUBLIC_FILLED);
    else expect(said).not.toContain("Launch pack");
    expect(said).not.toContain(STARTER_QUOTE_FILLED);
    expect(said).not.toMatch(/\$120(?![\d,])|an hour/);
    // The office's notice keeps the quote's wording: what the quote will say.
    const office = estimatorEmailVars(lead!, settings, { quoteUrl: null, audience: "staff" })["estimateLine"]!;
    if (sample.starter) expect(office).toContain(STARTER_QUOTE_FILLED);
    else expect(office).not.toContain("Launch pack");
    expect(vars["lineSummary"]).not.toContain(MINIMUM_LABEL);
    if (sample.detailOrder.includes(CONNECTIONS) && !sample.lines.some(([name]) => name === CONNECTIONS)) {
      expect(vars["lineSummary"]).toContain(`• ${CONNECTIONS}: 2 connections (included), no charge`);
    }
    expectNothingStaffOnly(lead!.data.estimate, "snapshot");
  });

  it("the quote: the one-time total, the care plan below it at the price charged, the starter", async () => {
    const send = await adminApi.handle(post(`${ADMIN}/v1/admin/estimates/${estimateId}/send`, {}));
    expect(send.status).toBe(200);
    const token = await issueQuoteToken(t.db, STUDIO_TENANT, estimateId);
    const res = await publicApi.handle(new Request(`${PUBLIC}/v1/quote/${token}`));
    const { quote } = await readJson<{ quote: PublicQuote }>(res);
    expectNothingStaffOnly(quote, "quote");
    expect(quote.total).toBe(sample.point);
    expect(quote.lines.reduce((sum, l) => sum + l.total, 0)).toBe(sample.point);
    expect(quote.monthly).toBe(sample.upkeepAtPoint);
    expect(quote.recurring).toEqual([
      {
        label: CARE_PLAN,
        monthly: sample.upkeepAtPoint,
        includedChangeHours: Math.floor(sample.upkeepAtPoint / 25_000),
        termMonths: 12,
        required: sample.point < 800_000 ? "yes" : "no",
        units: null,
        unit: null,
      },
    ]);
    if (sample.starter) expect(quote.starter).toBe(STARTER_QUOTE_FILLED);
    else expect(quote.starter).toBeUndefined();
    // A minimum that lifted only the low end adds nothing to the quote.
    expect(quote.lines.some((l) => l.kind === "minimum")).toBe(false);
  });
});
