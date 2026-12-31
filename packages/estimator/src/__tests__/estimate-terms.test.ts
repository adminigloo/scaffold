import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { estimatorEmailVars } from "../comms.js";
import { loadSnapshots } from "../events.js";
import {
  catalogIds,
  createEstimatorAdminHandlers,
  createEstimatorHandlers,
  getEstimate,
  getEstimatorSettings,
  loadCatalog,
  type CalculateEstimateResponse,
  type EstimateDetail,
  type EstimateRulesWire,
  type EstimatorEvent,
  type PublicQuote,
} from "../index.js";
import { issueQuoteToken } from "../quotes.js";
import { readJson } from "./fixtures.js";
import { createTestDb, type TestDb } from "./pglite.js";
import {
  BASE,
  CALENDAR,
  CONNECTIONS,
  DOCS,
  FORMS,
  FRANCHISE,
  GALLERY,
  LANGUAGES,
  MINIMUM_LABEL,
  PORTAL,
  SOFTWARE_STUDIO_CATALOG,
  STUDIO_IDS,
  STUDIO_SETTINGS,
  STUDIO_TENANT,
  studioRules,
} from "./software-studio-book.js";

/**
 * An estimate's terms after it's made (0.10): a hidden modifier on every
 * customer surface, the adjustment lines staff can't edit, a recompute that
 * rewrites them, staff's own modifiers, minimum and monthly lines, a
 * duplicate, the care plan before a discount (owner default B) and required
 * by the final price after it, a staff estimate with nothing priced yet, and
 * what the public route does with what it can't use. Every number is the
 * made-up book's ($120 an hour, a $4,000 minimum, 15% a year with a $250
 * floor, required below $8,000).
 */

const NOW = new Date("2026-12-30T17:00:00Z");
const PUBLIC = "https://studio.test/api/estimator";
const ADMIN = "https://studio.test/api/admin/estimator/v1/admin";
const id = (name: string) => STUDIO_IDS.product(name);

/** The studio's rules, plus a modifier staff add and the customer never sees as a line. */
function rulesWithHidden(): EstimateRulesWire {
  const rules = studioRules();
  return {
    ...rules,
    modifiers: [
      ...rules.modifiers,
      { id: "complexity", label: "Complexity", question: "Is it complex?", lowBp: 1000, pointBp: 1000, highBp: 1000, shownToCustomer: false, public: false },
    ],
  };
}

let t: TestDb;
const events: EstimatorEvent[] = [];
const contexts: Array<{ bucket: string; lines?: number }> = [];
let limitOpen = true;
let publicApi: ReturnType<typeof createEstimatorHandlers>;
let adminApi: ReturnType<typeof createEstimatorAdminHandlers>;

function post(url: string, body: unknown): Request {
  return new Request(url, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) });
}
async function staffEstimate(body: Record<string, unknown>): Promise<EstimateDetail> {
  const res = await adminApi.handle(post(`${ADMIN}/estimates`, { customerName: "Sam Ortiz", customerEmail: "sam@example.test", ...body }));
  expect(res.status).toBe(201);
  return (await readJson<{ estimate: EstimateDetail }>(res)).estimate;
}
const sumOf = (lines: Array<{ total: number }>) => lines.reduce((sum, l) => sum + l.total, 0);

beforeAll(async () => {
  t = await createTestDb();
  await loadCatalog(t.db, STUDIO_TENANT, SOFTWARE_STUDIO_CATALOG, {
    ids: STUDIO_IDS,
    showInEstimator: true,
    settings: STUDIO_SETTINGS,
    estimateRules: rulesWithHidden(),
    now: NOW,
  });
  const onEvent = (event: EstimatorEvent) => {
    events.push(event);
  };
  publicApi = createEstimatorHandlers({
    db: t.db,
    tenantId: STUDIO_TENANT,
    now: () => NOW,
    onEvent,
    rateLimit: (_req, bucket) => {
      contexts.push({ bucket });
      return limitOpen;
    },
    rateLimitLines: (_req, context) => {
      contexts.push({ bucket: "lines", lines: context.lines });
      return true;
    },
  });
  adminApi = createEstimatorAdminHandlers({ db: t.db, tenantId: STUDIO_TENANT, authorize: () => ({ userId: "owner" }), now: () => NOW, onEvent });
});

afterAll(async () => {
  await t.close();
});

describe("the public route", () => {
  it("passes the calculate bucket before its body is read, then tells a line-counting limit how many lines", async () => {
    contexts.length = 0;
    await publicApi.handle(post(`${PUBLIC}/v1/calculate-estimate`, { items: [{ productId: id(CALENDAR), inputs: { tier: 0 } }, { productId: id(GALLERY), inputs: { tier: 0 } }] }));
    await publicApi.handle(post(`${PUBLIC}/v1/calculate`, { productId: id(CALENDAR), inputs: { tier: 0 } }));
    expect(contexts).toEqual([{ bucket: "calculate" }, { bucket: "lines", lines: 2 }, { bucket: "calculate" }]);
  });

  it("a request over the limit is refused before its body is read: even a body that isn't JSON is a 429", async () => {
    limitOpen = false;
    try {
      const res = await publicApi.handle(
        new Request(`${PUBLIC}/v1/calculate-estimate`, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: "{not json" }),
      );
      expect(res.status).toBe(429);
    } finally {
      limitOpen = true;
    }
    const open = await publicApi.handle(
      new Request(`${PUBLIC}/v1/calculate-estimate`, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: "{not json" }),
    );
    expect(open.status).toBe(400);
  });

  it("answers needs_inputs with each line's missing keys", async () => {
    const res = await publicApi.handle(post(`${PUBLIC}/v1/calculate-estimate`, { items: [{ productId: id(CALENDAR), inputs: { tier: 0 } }, { productId: id(FORMS), inputs: {} }] }));
    expect(await readJson(res)).toEqual({ status: "needs_inputs", missing: [{ index: 1, keys: ["tier"] }], price: null });
  });

  it("ignores a staff-only modifier and an unknown one, as options are", async () => {
    const items = [{ productId: id(CALENDAR), inputs: { tier: 1 } }];
    const plain = await readJson<CalculateEstimateResponse>(await publicApi.handle(post(`${PUBLIC}/v1/calculate-estimate`, { items })));
    const tried = await readJson<CalculateEstimateResponse>(
      await publicApi.handle(post(`${PUBLIC}/v1/calculate-estimate`, { items, modifiers: [{ id: "complexity", answer: "yes" }, { id: "nope", answer: "yes" }] })),
    );
    expect(tried.price).toEqual(plain.price);
  });

  it("refuses more than 20 lines", async () => {
    const items = Array.from({ length: 21 }, () => ({ productId: id(CALENDAR), inputs: { tier: 0 } }));
    const res = await publicApi.handle(post(`${PUBLIC}/v1/calculate-estimate`, { items }));
    expect(res.status).toBe(400);
  });
});

describe("a hidden modifier", () => {
  let estimateId = "";
  it("is its own line for staff", async () => {
    const created = await staffEstimate({
      items: [
        { productId: id(CALENDAR), inputs: { tier: 1 } },
        { productId: id(PORTAL), inputs: { tier: 1 } },
      ],
      modifiers: [{ id: "complexity", answer: "yes" }],
    });
    estimateId = created.id;
    // Tailored 18 h = $2,160 and 27 h = $3,240; complexity 10% of $5,400 = $540; the foundation 24 h = $2,880.
    expect(created.lines.map((l) => [l.description, l.kind ?? "item", l.shownToCustomer ?? true, l.total])).toEqual([
      [CALENDAR, "item", true, 216_000],
      [PORTAL, "item", true, 324_000],
      ["Complexity", "modifier", false, 54_000],
      [BASE, "item", true, 288_000],
    ]);
    expect(created.subtotal).toBe(882_000);
    expect(created.modifiers).toEqual([{ id: "complexity", label: "Complexity", lowBp: 1000, pointBp: 1000, highBp: 1000, shownToCustomer: false }]);
  });

  it("is spread over the feature lines on the quote and in the event snapshot, the totals exact", async () => {
    events.length = 0;
    expect((await adminApi.handle(post(`${ADMIN}/estimates/${estimateId}/send`, {}))).status).toBe(200);
    const snapshot = events.find((e) => e.type === "quote.sent")!.data.estimate;
    // $540 split 2,160 : 3,240 → $216 and $324.
    expect(snapshot.lines.map((l) => [l.description, l.total])).toEqual([
      [CALENDAR, 237_600],
      [PORTAL, 356_400],
      [BASE, 288_000],
    ]);
    expect(sumOf(snapshot.lines)).toBe(snapshot.subtotal);
    const token = await issueQuoteToken(t.db, STUDIO_TENANT, estimateId);
    const { quote } = await readJson<{ quote: PublicQuote }>(await publicApi.handle(new Request(`${PUBLIC}/v1/quote/${token}`)));
    expect(quote.lines.map((l) => l.description)).toEqual([CALENDAR, PORTAL, BASE]);
    expect(sumOf(quote.lines)).toBe(quote.subtotal);
    expect(JSON.stringify(quote)).not.toContain("Complexity");
  });
});

describe("adjustment lines", () => {
  it("can't be edited or removed by hand", async () => {
    const created = await staffEstimate({ items: [{ productId: id(CALENDAR), inputs: { tier: 1 } }], modifiers: [{ id: "brand_styling", answer: "yes" }] });
    const styling = created.lines.find((l) => l.kind === "modifier")!;
    const update = await adminApi.handle(post(`${ADMIN}/estimates/${created.id}/items/${styling.id}`, { notes: "no" }));
    expect(update.status).toBe(409);
    expect((await readJson(update)).error.code).toBe("not_changeable");
    const remove = await adminApi.handle(post(`${ADMIN}/estimates/${created.id}/items/${styling.id}/remove`, {}));
    expect(remove.status).toBe(409);
  });

  it("are rewritten by a recompute: a line removed, a discount, the minimum lifting the point", async () => {
    const created = await staffEstimate({
      items: [
        { productId: id(CALENDAR), inputs: { tier: 1 } },
        { productId: id(PORTAL), inputs: { tier: 1 } },
      ],
      modifiers: [{ id: "brand_styling", answer: "yes" }],
    });
    // Features $2,160 + $3,240 = $5,400, styling 20% = $1,080, the foundation $2,880.
    expect(created.lines.map((l) => [l.description, l.total])).toEqual([
      [CALENDAR, 216_000],
      [PORTAL, 324_000],
      ["Brand styling", 108_000],
      [BASE, 288_000],
    ]);
    const portal = created.lines.find((l) => l.description === PORTAL)!;
    const after = await readJson<{ estimate: EstimateDetail }>(await adminApi.handle(post(`${ADMIN}/estimates/${created.id}/items/${portal.id}/remove`, {})));
    // The calendar 10–18–26 h; styling 10/20/30% of it; the foundation 12–24–36 h. The low end
    // $1,200 + $120 + $1,440 = $2,760 is lifted $1,240 to $4,000; the point $5,472 isn't.
    expect(after.estimate.lines.map((l) => [l.description, l.lowTotal, l.total, l.highTotal])).toEqual([
      [CALENDAR, 120_000, 216_000, 312_000],
      ["Brand styling", 12_000, 43_200, 93_600],
      [BASE, 144_000, 288_000, 432_000],
      [MINIMUM_LABEL, 124_000, 0, 0],
    ]);
    expect(after.estimate.rangeLow).toBe(400_000);
    // A discount the minimum then makes up at the point: $5,472 − $4,000 = $1,472, lifted $2,528.
    const discounted = await readJson<{ estimate: EstimateDetail }>(await adminApi.handle(post(`${ADMIN}/estimates/${created.id}`, { discount: 400_000 })));
    expect(discounted.estimate.lines.at(-1)).toMatchObject({ description: MINIMUM_LABEL, total: 252_800 });
    expect(discounted.estimate.total).toBe(400_000);
    // A discount above the work (before the minimum) is refused.
    const tooMuch = await adminApi.handle(post(`${ADMIN}/estimates/${created.id}`, { discount: 700_000 }));
    expect((await readJson(tooMuch)).error.code).toBe("discount_exceeds_subtotal");
  });
});

describe("the care plan follows the price before any discount (owner default B)", () => {
  it("a discount lowers the one-time price, never the care plan; whether it's required follows the final price, on the staff detail as on the quote", async () => {
    // The many-location base (it brings its own foundation) and the knowledge base, both extended:
    // 70–110–150 h and 54–95–136 h = $14,880 / $24,600 / $34,320.
    const created = await staffEstimate({
      items: [
        { productId: id(FRANCHISE), inputs: { tier: 2 } },
        { productId: id(DOCS), inputs: { tier: 2 } },
      ],
    });
    expect([created.rangeLow, created.subtotal, created.rangeHigh]).toEqual([1_488_000, 2_460_000, 3_432_000]);
    // 15% a year of $24,600 is $307.50 a month: $308 in whole dollars, half up (owner default A).
    expect(created.monthly?.point).toBe(30_800);
    expect(created.recurring?.[0]).toMatchObject({ monthlyLow: 25_000, monthly: 30_800, monthlyHigh: 42_900, required: "no" });
    const patch = async (body: Record<string, unknown>) =>
      (await readJson<{ estimate: EstimateDetail }>(await adminApi.handle(post(`${ADMIN}/estimates/${created.id}`, body)))).estimate;
    // $4,600 off: $20,000 charged, the care plan still from $24,600, and still declinable.
    let estimate = await patch({ discount: 460_000 });
    expect(estimate.total).toBe(2_000_000);
    expect(estimate.monthly?.point).toBe(30_800);
    expect(estimate.recurring?.[0]).toMatchObject({ monthly: 30_800, required: "no" });
    // $17,000 off: $7,600 charged, under $8,000. The amount still follows $24,600; the first
    // year is now REQUIRED, and the staff detail says so exactly as the quote does.
    estimate = await patch({ discount: 1_700_000 });
    expect(estimate.total).toBe(760_000);
    expect(estimate.monthly?.point).toBe(30_800);
    expect(estimate.recurring?.[0]).toMatchObject({ monthly: 30_800, required: "yes", requiredBelowCents: 800_000 });
    events.length = 0;
    expect((await adminApi.handle(post(`${ADMIN}/estimates/${created.id}/send`, {}))).status).toBe(200);
    const token = await issueQuoteToken(t.db, STUDIO_TENANT, created.id);
    const { quote } = await readJson<{ quote: PublicQuote }>(await publicApi.handle(new Request(`${PUBLIC}/v1/quote/${token}`)));
    expect(quote.total).toBe(760_000);
    expect(quote.recurring?.[0]).toMatchObject({ monthly: 30_800, required: "yes" });
    // The event's snapshot (what the emails read) agrees: the price was set, so the final price decides.
    expect(events.find((e) => e.type === "quote.sent")!.data.estimate.recurring?.[0]).toMatchObject({ monthly: 30_800, required: "yes" });
    const staff = (await readJson<{ estimate: EstimateDetail }>(await adminApi.handle(new Request(`${ADMIN}/estimates/${created.id}`)))).estimate;
    expect(staff.recurring?.[0]?.required).toBe(quote.recurring?.[0]?.required);
  });

  it("a range that reaches the amount: the staff detail reads at the price it would quote, never 'if under'", async () => {
    // Forms tailored, 26–48–70 h = $3,120 / $5,760 / $8,400, the foundation $1,440 / $2,880 / $4,320:
    // $4,560 / $8,640 / $12,720 (no minimum lift). The range reaches $8,000, the price $8,640 doesn't fall under it.
    const created = await staffEstimate({ items: [{ productId: id(FORMS), inputs: { tier: 1 } }] });
    expect([created.rangeLow, created.subtotal, created.rangeHigh]).toEqual([456_000, 864_000, 1_272_000]);
    expect(created.recurring?.[0]?.required).toBe("no");
    // $700 off: $7,940, under $8,000: required, on the staff detail and the quote alike.
    const after = (await readJson<{ estimate: EstimateDetail }>(await adminApi.handle(post(`${ADMIN}/estimates/${created.id}`, { discount: 70_000 })))).estimate;
    expect(after.total).toBe(794_000);
    expect(after.recurring?.[0]?.required).toBe("yes");
  });

  it("a quote sent with no discount: its quote.sent snapshot (what the email reads) is judged at the price being sent, as the quote and the staff detail are", async () => {
    // The member portal tailored, 18–27–36 h, and the foundation, 12–24–36 h: $3,600 / $6,120 / $8,640, the low
    // end lifted to the $4,000 minimum. The range reaches $8,000; the price sent, $6,120, is under it.
    const under = await staffEstimate({ items: [{ productId: id(PORTAL), inputs: { tier: 1 } }] });
    expect([under.rangeLow, under.subtotal, under.rangeHigh, under.discount]).toEqual([400_000, 612_000, 864_000, 0]);
    // Forms tailored, $4,560 / $8,640 / $12,720: the range reaches $8,000; the price sent, $8,640, isn't under it.
    const over = await staffEstimate({ items: [{ productId: id(FORMS), inputs: { tier: 1 } }] });
    expect([over.subtotal, over.discount]).toEqual([864_000, 0]);
    // Judged on the range, as composed (what every other event's snapshot says until staff set a discount): "if under".
    const asComposed = await loadSnapshots(t.db, STUDIO_TENANT, [under.id, over.id]);
    expect([under.id, over.id].map((estimateId) => asComposed.get(estimateId)!.recurring?.[0]?.required)).toEqual(["if_under", "if_under"]);
    const settings = await getEstimatorSettings(t.db, STUDIO_TENANT);
    for (const [created, required, term] of [
      [under, "yes", "required for the first year, then month to month"],
      [over, "no", "declinable after the warranty"],
    ] as const) {
      events.length = 0;
      expect((await adminApi.handle(post(`${ADMIN}/estimates/${created.id}/send`, {}))).status).toBe(200);
      const sent = events.find((e) => e.type === "quote.sent")!;
      expect(sent.data.estimate.discount).toBe(0);
      expect(sent.data.estimate.recurring?.[0]).toMatchObject({ monthly: created.recurring?.[0]?.monthly, required });
      const token = await issueQuoteToken(t.db, STUDIO_TENANT, created.id);
      const { quote } = await readJson<{ quote: PublicQuote }>(await publicApi.handle(new Request(`${PUBLIC}/v1/quote/${token}`)));
      expect(quote.recurring?.[0]?.required).toBe(required);
      const staff = (await readJson<{ estimate: EstimateDetail }>(await adminApi.handle(new Request(`${ADMIN}/estimates/${created.id}`)))).estimate;
      expect(staff.recurring?.[0]?.required).toBe(required);
      // The email reads the snapshot: it says what the quote says, never "if the final price is under".
      const line = estimatorEmailVars(sent, settings, { quoteUrl: null })["estimateLine"]!;
      expect(line).toContain(`; ${term}.`);
      expect(line).not.toContain("if the final price is under");
    }
  });
});

describe("a staff estimate with nothing priced yet", () => {
  it("saves no care plan amount and nothing required: every line included; then a feature brings it", async () => {
    const created = await staffEstimate({
      items: [
        { productId: id(CONNECTIONS), inputs: { connections: 2 } },
        { productId: id(LANGUAGES), inputs: { languages: 1 } },
      ],
    });
    expect(created.lines.map((l) => [l.description, l.total])).toEqual([
      [CONNECTIONS, 0],
      [LANGUAGES, 0],
    ]);
    // No base (no feature priced), no minimum, and no monthly line to show or require.
    expect(created.recurring).toBeUndefined();
    expect(created.monthly).toEqual({ low: 0, point: 0, high: 0 });
    // The care plan waits on the estimate, and comes with the first price.
    const added = await adminApi.handle(post(`${ADMIN}/estimates/${created.id}/items`, { productId: id(CALENDAR), inputs: { tier: 0 } }));
    const after = (await readJson<{ estimate: EstimateDetail }>(added)).estimate;
    expect(after.recurring?.map((r) => [r.ruleId, r.monthly, r.required])).toEqual([["care_plan", 25_000, "yes"]]);
  });
});

describe("staff's terms on a draft", () => {
  it("modifiers, the monthly lines, the minimum, the use and the band", async () => {
    const created = await staffEstimate({ items: [{ productId: id(CALENDAR), inputs: { tier: 2 } }] });
    const patch = (body: Record<string, unknown>) => adminApi.handle(post(`${ADMIN}/estimates/${created.id}`, body));
    const unknown = await patch({ modifiers: [{ id: "nope", answer: "yes" }] });
    expect(unknown.status).toBe(400);
    expect((await readJson(unknown)).error.issues[0].path).toEqual(["modifiers", 0, "id"]);
    let estimate = (await readJson<{ estimate: EstimateDetail }>(await patch({ modifiers: [{ id: "fast_track", answer: "yes" }] }))).estimate;
    // Extended 28–46–64 h: $5,520 at the point; fast track 40%.
    expect(estimate.lines.find((l) => l.kind === "modifier")).toMatchObject({ description: "Fast track", total: 220_800 });
    estimate = (await readJson<{ estimate: EstimateDetail }>(await patch({ recurring: [{ ruleId: "care_plan" }, { ruleId: "client_accounts", units: 15 }] }))).estimate;
    // $5,520 + $2,208 + the foundation $2,880 = $10,608: 1.25% is $132.60, so the $250 floor; 15 accounts at $9.
    expect(estimate.recurring?.map((r) => [r.ruleId, r.monthly, r.units])).toEqual([
      ["care_plan", 25_000, null],
      ["client_accounts", 13_500, 15],
    ]);
    expect(estimate.monthly?.point).toBe(38_500);
    estimate = (await readJson<{ estimate: EstimateDetail }>(await patch({ minimumCents: null, useType: "source_copy", customerCompanyBand: "11_25" }))).estimate;
    expect(estimate.lines.some((l) => l.kind === "minimum")).toBe(false);
    expect(estimate.minimumCents).toBeNull();
    expect([estimate.useType, estimate.customerCompanyBand, estimate.licensedOnTheCall]).toEqual(["source_copy", "11_25", true]);

    // A duplicate keeps the terms, re-priced now.
    const dup = await adminApi.handle(post(`${ADMIN}/estimates/${created.id}/duplicate`, {}));
    const copy = (await readJson<{ estimate: EstimateDetail }>(dup)).estimate;
    expect(copy.lines.map((l) => [l.description, l.total])).toEqual(estimate.lines.map((l) => [l.description, l.total]));
    expect(copy.recurring).toEqual(estimate.recurring);
    expect([copy.useType, copy.customerCompanyBand, copy.minimumCents, copy.warrantyDays]).toEqual(["source_copy", "11_25", null, 30]);
  });

  it("a staff estimate made under rules gets the base and the minimum, stored as lines of their kind", async () => {
    const created = await staffEstimate({ items: [{ productId: id(CALENDAR), inputs: { tier: 0 } }] });
    expect(created.lines.map((l) => l.description)).toEqual([CALENDAR, BASE, MINIMUM_LABEL]);
    const row = await getEstimate(t.db, STUDIO_TENANT, created.id);
    expect(row?.items.map((i) => i.lineKind)).toEqual(["item", "item", "minimum"]);
  });

  it("an estimate made before the business had rules stays as it was when a line changes", async () => {
    const tenantId = "before-rules";
    const ids = catalogIds("br");
    await loadCatalog(t.db, tenantId, SOFTWARE_STUDIO_CATALOG, { ids, showInEstimator: true, settings: STUDIO_SETTINGS, now: NOW });
    const admin = createEstimatorAdminHandlers({ db: t.db, tenantId, authorize: () => ({ userId: "owner" }), now: () => NOW });
    const res = await admin.handle(post(`${ADMIN}/estimates`, { customerName: "Kim", items: [{ productId: ids.product(CALENDAR), inputs: { tier: 0 } }] }));
    const made = (await readJson<{ estimate: EstimateDetail }>(res)).estimate;
    expect(made.lines.map((l) => l.description)).toEqual([CALENDAR]);
    expect(made.modifiers).toBeUndefined();
    await admin.handle(post(`${ADMIN}/estimate-rules`, studioRules(ids)));
    const added = await admin.handle(post(`${ADMIN}/estimates/${made.id}/items`, { productId: ids.product(GALLERY), inputs: { tier: 0 } }));
    const after = (await readJson<{ estimate: EstimateDetail }>(added)).estimate;
    // Stock 5 h = $600 and 4 h = $480.
    expect(after.lines.map((l) => [l.description, l.total])).toEqual([
      [CALENDAR, 60_000],
      [GALLERY, 48_000],
    ]);
    expect(after.subtotal).toBe(108_000);
    expect(after.recurring).toBeUndefined();
  });
});
