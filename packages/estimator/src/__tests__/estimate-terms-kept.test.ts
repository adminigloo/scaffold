import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { estimatorEmailVars } from "../comms.js";
import {
  createEstimatorAdminHandlers,
  createEstimatorHandlers,
  getEstimatorSettings,
  loadCatalog,
  ON_CALL_NOTE,
  QUOTE_REQUEST_NOTE,
  searchEstimates,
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
  BESPOKE,
  CALENDAR,
  CARE_PLAN,
  CONNECTIONS,
  FORMS,
  GALLERY,
  LANGUAGES,
  MINIMUM_LABEL,
  PORTAL,
  SOFTWARE_STUDIO_CATALOG,
  STARTER_QUOTE_FILLED,
  STUDIO_IDS,
  STUDIO_SETTINGS,
  STUDIO_TENANT,
  studioRules,
} from "./software-studio-book.js";

/**
 * WHAT AN ESTIMATE SAYS IS KEPT ON IT (0.10). A sent quote is worded from the
 * terms its estimate kept when it was made (the starter, the change rate, the
 * warranty, the minimum's label, the care plan's term and when it's required),
 * never from the rules as they are now: editing the rules, or clearing them,
 * leaves an open quote reading exactly as it did. Then: an estimate with
 * nothing to price is refused, never saved at $0; a line priced on the call
 * makes the estimate read as partial (its care plan "required if the final
 * price is under" the amount, since the call can push it over) or, alone, as
 * priced on the call (no care plan amount saved, nothing required); and the
 * wording a customer reads for a software feature's questions.
 */

const NOW = new Date("2026-12-30T17:00:00Z");
const PUBLIC = "https://studio.test/api/estimator";
const ADMIN = "https://studio.test/api/admin/estimator/v1/admin";
const id = (name: string) => STUDIO_IDS.product(name);

let t: TestDb;
const events: EstimatorEvent[] = [];
let publicApi: ReturnType<typeof createEstimatorHandlers>;
let adminApi: ReturnType<typeof createEstimatorAdminHandlers>;

function post(url: string, body: unknown): Request {
  return new Request(url, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) });
}
async function submit(body: Record<string, unknown>): Promise<Response> {
  return publicApi.handle(post(`${PUBLIC}/v1/submit`, { ...body, name: "Pat Lee", email: "pat@example.test", fillMs: 5000 }));
}
async function calculate(body: Record<string, unknown>): Promise<CalculateEstimateResponse> {
  return readJson<CalculateEstimateResponse>(await publicApi.handle(post(`${PUBLIC}/v1/calculate-estimate`, body)));
}
async function detail(estimateId: string): Promise<EstimateDetail> {
  return (await readJson<{ estimate: EstimateDetail }>(await adminApi.handle(new Request(`${ADMIN}/estimates/${estimateId}`)))).estimate;
}
async function saveRules(rules: unknown): Promise<void> {
  const res = await adminApi.handle(post(`${ADMIN}/estimate-rules`, rules));
  expect(res.status).toBe(200);
}
async function emailLine(type: EstimatorEvent["type"]): Promise<{ estimateLine: string; lineSummary: string }> {
  const event = events.filter((e) => e.type === type).at(-1)!;
  const vars = estimatorEmailVars(event, await getEstimatorSettings(t.db, STUDIO_TENANT), { quoteUrl: null });
  return { estimateLine: vars["estimateLine"]!, lineSummary: vars["lineSummary"]! };
}

/** Every word and number of the studio's rules changed (made-up numbers too). */
function editedRules(): EstimateRulesWire {
  const rules = studioRules();
  const [care, accounts] = rules.recurring;
  return {
    ...rules,
    minimum: {
      amountCents: 450_000,
      label: "Smallest job",
      starter: {
        ...rules.minimum!.starter!,
        quoteWording: "Starter (new words): changes at {rate}/hr, warranty {warrantyDays} days, care {upkeepFloor}/mo, {upkeepTerm}.",
      },
    },
    recurring: [
      { ...(care as Extract<EstimateRulesWire["recurring"][number], { kind: "percent_of_one_time" }>), label: "Support", yearlyBp: 2200, floorMonthlyCents: 35_000, termMonths: 24, requiredFirstTermBelowCents: 900_000 },
      accounts!,
    ],
    changeRateCents: 13_500,
    warrantyDays: 90,
  };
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

describe("a sent quote reads as it did when the rules change or are cleared", () => {
  const STARTER_BODY = {
    items: [
      { productId: id(CALENDAR), inputs: { tier: 0 } },
      { productId: id(GALLERY), inputs: { tier: 0 } },
    ],
    useType: "internal",
  };

  it("create, send, edit every rule, clear them: the quote, the staff detail and the emails say the same", async () => {
    await saveRules(studioRules());
    const res = await submit(STARTER_BODY);
    expect(res.status).toBe(201);
    const { estimateId } = await readJson<{ estimateId: string }>(res);
    expect((await adminApi.handle(post(`${ADMIN}/estimates/${estimateId}/send`, {}))).status).toBe(200);
    const token = await issueQuoteToken(t.db, STUDIO_TENANT, estimateId);
    const open = async () => (await readJson<{ quote: PublicQuote }>(await publicApi.handle(new Request(`${PUBLIC}/v1/quote/${token}`)))).quote;
    const before = await open();
    expect(before.starter).toBe(STARTER_QUOTE_FILLED);
    expect(before.recurring).toEqual([{ label: CARE_PLAN, monthly: 25_000, includedChangeHours: 1, termMonths: 12, required: "yes", units: null, unit: null }]);
    const staffBefore = await detail(estimateId);
    expect([staffBefore.starter, staffBefore.warrantyDays]).toEqual([STARTER_QUOTE_FILLED, 30]);
    const emailBefore = await emailLine("quote.sent");
    expect(emailBefore.estimateLine).toContain("Care plan after the 30-day warranty: $250/mo");

    for (const rules of [editedRules(), {}]) {
      await saveRules(rules);
      expect(await open()).toEqual(before);
      const staff = await detail(estimateId);
      expect([staff.starter, staff.warrantyDays, staff.minimumCents]).toEqual([STARTER_QUOTE_FILLED, 30, 400_000]);
      expect(staff.recurring?.map((r) => [r.label, r.monthly, r.termMonths, r.requiredBelowCents])).toEqual([[CARE_PLAN, 25_000, 12, 800_000]]);
      // Sent again: the event's snapshot is built now, from the estimate's own terms.
      expect((await adminApi.handle(post(`${ADMIN}/estimates/${estimateId}/resend`, {}))).status).toBe(200);
      expect(await emailLine("quote.sent")).toEqual(emailBefore);
    }
    await saveRules(studioRules());
  });

  it("a recompute names the minimum as the estimate's terms did, not as the rules now do", async () => {
    await saveRules(studioRules());
    const res = await submit({
      items: [
        { productId: id(CALENDAR), inputs: { tier: 1 } },
        { productId: id(PORTAL), inputs: { tier: 1 } },
      ],
      useType: "internal",
    });
    const { estimateId } = await readJson<{ estimateId: string }>(res);
    // Tailored $1,200–$3,120 and $2,160–$4,320, the foundation $1,440–$4,320: $4,800 at the low end, no minimum line.
    expect((await detail(estimateId)).lines.map((l) => l.description)).toEqual([CALENDAR, PORTAL, BASE]);
    await saveRules(editedRules());
    const portal = (await detail(estimateId)).lines.find((l) => l.description === PORTAL)!;
    const after = await readJson<{ estimate: EstimateDetail }>(await adminApi.handle(post(`${ADMIN}/estimates/${estimateId}/items/${portal.id}/remove`, {})));
    // $1,200 + $1,440 = $2,640 at the low end: lifted to the estimate's own $4,000 (not the rules' $4,500 now), under its own label.
    expect(after.estimate.lines.at(-1)).toMatchObject({ description: MINIMUM_LABEL, lowTotal: 136_000, kind: "minimum" });
    expect(after.estimate.rangeLow).toBe(400_000);
    // A duplicate keeps the original's words.
    const copy = (await readJson<{ estimate: EstimateDetail }>(await adminApi.handle(post(`${ADMIN}/estimates/${estimateId}/duplicate`, {})))).estimate;
    expect([copy.warrantyDays, copy.minimumCents, copy.lines.at(-1)?.description]).toEqual([30, 400_000, MINIMUM_LABEL]);
    await saveRules(studioRules());
  });
});

describe("nothing to price", () => {
  it("add-ons within what's included, alone: needs_inputs with a plain message, and the submit saves nothing", async () => {
    const body = { items: [{ productId: id(CONNECTIONS), inputs: { connections: 2 } }, { productId: id(LANGUAGES), inputs: { languages: 1 } }] };
    const answer = await calculate(body);
    expect(answer).toEqual({
      status: "needs_inputs",
      missing: [],
      price: null,
      message: "Pick at least one feature. What you've picked so far is included at no extra charge, so there's nothing to price yet.",
    });
    const before = (await searchEstimates(t.db, STUDIO_TENANT, {})).counts;
    const res = await submit(body);
    expect(res.status).toBe(400);
    expect((await readJson(res)).error).toMatchObject({ code: "invalid_measurement", message: answer.message });
    expect((await searchEstimates(t.db, STUDIO_TENANT, {})).counts).toEqual(before);
  });

  it("an included add-on beside a feature is kept at $0 with what was answered", async () => {
    const res = await submit({ items: [{ productId: id(CALENDAR), inputs: { tier: 0 } }, { productId: id(CONNECTIONS), inputs: { connections: 2 } }] });
    const { estimateId } = await readJson<{ estimateId: string }>(res);
    const line = (await detail(estimateId)).lines.find((l) => l.description === CONNECTIONS)!;
    expect([line.total, line.lowTotal, line.highTotal, line.inputsSummary]).toEqual([0, 0, 0, "2 connections (included)"]);
  });
});

describe("a line priced on the call", () => {
  it("beside a feature priced here: the price is for the parts priced here, the rest is extra, and the care plan is required only if the final price is under the amount", async () => {
    const body = { items: [{ productId: id(CALENDAR), inputs: { tier: 0 } }, { productId: id(BESPOKE), inputs: { tier: 0 } }], useType: "internal" };
    const { price } = await calculate(body);
    // Stock 3–5–7 h and the foundation 12–24–36 h: $1,800–$5,160, lifted to $4,000 at the low end.
    expect(price!.onCall).toBe("part");
    expect([price!.oneTime.low, price!.oneTime.high]).toEqual([400_000, 516_000]);
    expect(price!.lines.map((l) => [l.description, l.quoteOnly])).toEqual([
      [CALENDAR, false],
      [BESPOKE, true],
      [BASE, false],
    ]);
    expect(price!.onCallNote).toBe("One-of-a-kind tool is extra: it's priced on the call, on top of the price here.");
    expect(price!.working).toEqual([
      "Project minimum: $4,000 for the parts priced here (it lifted this price)",
      "Care plan is worked out for the parts priced here; the part priced on the call adds to it.",
    ]);
    expect(price!.starter).toBeNull();
    // $5,160 is under $8,000, but the part on the call can push the final price over it: "if under", never a flat "required".
    expect(price!.recurring.map((r) => [r.label, r.required, r.requiredBelowCents])).toEqual([[CARE_PLAN, "if_under", 800_000]]);

    events.length = 0;
    const res = await submit(body);
    expect(res.status).toBe(201);
    const { estimateLine, lineSummary } = await emailLine("lead.received");
    expect(estimateLine).toBe(
      "Estimate: $4,000 – $5,160 for the parts priced here; One-of-a-kind tool is extra, priced on the call. Care plan after the 30-day warranty, for the parts priced here: $250/mo, 1 hour of changes included; required for the first year if the final price is under $8,000.",
    );
    expect(lineSummary).toContain("• One-of-a-kind tool, priced on the call");
    // The staff detail says the same while the part is still on the call.
    const { estimateId } = await readJson<{ estimateId: string }>(res);
    expect((await detail(estimateId)).recurring?.map((r) => [r.ruleId, r.monthly, r.required])).toEqual([["care_plan", 25_000, "if_under"]]);
  });

  it("the only feature: no one-time price, no minimum, no foundation, no care plan amount, and none saved or required", async () => {
    const body = { items: [{ productId: id(BESPOKE), inputs: { tier: 0 } }] };
    const { price } = await calculate(body);
    expect(price).toMatchObject({
      onCall: "all",
      oneTime: { low: 0, high: 0, single: true },
      minimumLifted: false,
      recurring: [],
      monthly: { low: 0, high: 0 },
      starter: null,
      onCallNote: "One-of-a-kind tool is priced on the call, with the rest of the build, so there's no price here yet.",
      working: ["Care plan follows the price agreed on the call."],
    });
    expect(price!.lines.map((l) => [l.description, l.quoteOnly])).toEqual([[BESPOKE, true]]);

    events.length = 0;
    const res = await submit(body);
    expect(res.status).toBe(201);
    const { estimateId } = await readJson<{ estimateId: string }>(res);
    const saved = await detail(estimateId);
    expect(saved.lines.map((l) => [l.description, l.total, l.notes])).toEqual([[BESPOKE, 0, QUOTE_REQUEST_NOTE]]);
    expect([saved.rangeLow, saved.rangeHigh, saved.subtotal]).toEqual([0, 0, 0]);
    // No care plan saved as an amount, and none required, until the call prices it.
    expect(saved.recurring).toBeUndefined();
    expect(saved.monthly).toEqual({ low: 0, point: 0, high: 0 });
    expect((await emailLine("lead.received")).estimateLine).toBe("Estimate: priced on the call (One-of-a-kind tool). Care plan follows the price agreed on the call.");
    const snapshot = events.filter((e) => e.type === "lead.received").at(-1)!.data.estimate;
    expect(snapshot.recurring?.map((r) => [r.ruleId, r.monthly, r.required, r.pending])).toEqual([["care_plan", 0, "no", true]]);
  });

  it("keeps the note the estimates module writes", () => {
    expect(ON_CALL_NOTE).toBe(QUOTE_REQUEST_NOTE);
  });
});

describe("a software feature's questions are questions, not measurements", () => {
  it("the submit's refusal never says 'the measurements'", async () => {
    const res = await submit({ items: [{ productId: id(FORMS), inputs: {} }] });
    expect(res.status).toBe(400);
    expect((await readJson(res)).error.message).toBe("Answer the questions above before sending your estimate.");
  });
});
