import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import {
  catalogIds,
  createEstimatorAdminHandlers,
  createEstimatorHandlers,
  EMPTY_ESTIMATE_RULES,
  EstimatorInputError,
  fillRuleWording,
  firstTermWords,
  loadCatalog,
  parseEstimateRules,
  publicEstimateQuestions,
  resolveEstimateRules,
  SAMPLE_CATALOGS,
  upkeepTermWords,
  type EstimateRulesWire,
  type PriceBookChange,
  type PublicConfig,
} from "../index.js";
import { readJson } from "./fixtures.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";
import { SOFTWARE_STUDIO_CATALOG, STUDIO_SETTINGS, STARTER_PUBLIC, STARTER_QUOTE, STARTER_QUOTE_FILLED, studioRules } from "./software-studio-book.js";

/**
 * Estimate rules (0.10): what's checked when they're saved, what a stored
 * value reads as (never a throw), the wording's placeholders, and the admin
 * routes that keep them.
 */

const VALUES = {
  price: 400_000,
  rate: 12_000,
  upkeepFloor: 25_000,
  months: 12,
  warrantyDays: 30,
  requiredBelow: 800_000,
  upkeepTerm: { termMonths: 12, requiredBelowCents: 800_000 },
};

describe("fillRuleWording", () => {
  it("fills every placeholder; whole amounts drop .00, others keep their cents", () => {
    expect(fillRuleWording(STARTER_QUOTE, VALUES)).toBe(STARTER_QUOTE_FILLED);
    expect(fillRuleWording("For {months} months; required under {requiredBelow}.", VALUES)).toBe("For 12 months; required under $8,000.");
    expect(fillRuleWording("From {price}", { price: 1_250 })).toBe("From $12.50");
    expect(fillRuleWording("From {price}", { price: 400_000 }, { currency: "EUR", locale: "de-DE" })).toMatch(/^From 4\.000\s€$/u);
  });

  it("{upkeepTerm} is the care plan's term in the words every surface uses", () => {
    expect(fillRuleWording("A plan is {upkeepTerm}.", VALUES)).toBe("A plan is required for the first year if the final price is under $8,000.");
    expect(upkeepTermWords({ termMonths: 24, requiredBelowCents: 1_150_000 })).toBe("required for the first 2 years if the final price is under $11,500");
    expect(upkeepTermWords({ termMonths: 18, requiredBelowCents: 650_050 })).toBe("required for the first 18 months if the final price is under $6,500.50");
    expect(upkeepTermWords({ termMonths: 12, requiredBelowCents: null })).toBe("optional");
    expect([firstTermWords(12), firstTermWords(36), firstTermWords(1), firstTermWords(null)]).toEqual([
      "the first year",
      "the first 3 years",
      "the first 1 month",
      "the first term",
    ]);
  });

  it("refuses a placeholder it doesn't know, or one with nothing to fill it", () => {
    const unknown = (() => {
      try {
        fillRuleWording("At {discount}", VALUES);
      } catch (error) {
        return error;
      }
    })();
    expect(unknown).toBeInstanceOf(EstimatorInputError);
    expect((unknown as EstimatorInputError).code).toBe("invalid_estimate_rules");
    expect(() => fillRuleWording("At {rate}", { price: 1 })).toThrow(/nothing to fill it/);
  });
});

describe("parseEstimateRules", () => {
  it("{} is no rules", () => {
    expect(parseEstimateRules({})).toEqual(EMPTY_ESTIMATE_RULES);
  });

  it("refuses {rate} in the public wording (decision 6), and a starter with no tiers", () => {
    const rules = studioRules(catalogIds("x"));
    const withRate = { ...rules, minimum: { ...rules.minimum!, starter: { ...rules.minimum!.starter!, publicWording: "From {price}, changes at {rate}/hr." } } };
    expect(() => parseEstimateRules(withRate)).toThrow(/can't name \{rate\}/);
    const noTiers = { ...rules, minimum: { ...rules.minimum!, starter: { ...rules.minimum!.starter!, tierKeys: [] } } };
    expect(() => parseEstimateRules(noTiers)).toThrow(/at least one tier/);
    const noUpkeep = { ...rules, recurring: [] };
    expect(() => parseEstimateRules(noUpkeep)).toThrow(/\{upkeep(Term|Floor)\}/);
  });

  it("refuses two modifiers with one key, a bad key, and percentages out of order", () => {
    const rules = studioRules(catalogIds("x"));
    expect(() => parseEstimateRules({ ...rules, modifiers: [rules.modifiers[0], rules.modifiers[0]] })).toThrow(ZodError);
    expect(() => parseEstimateRules({ ...rules, modifiers: [{ ...rules.modifiers[0], id: "Brand Styling" }] })).toThrow(ZodError);
    expect(() => parseEstimateRules({ ...rules, modifiers: [{ ...rules.modifiers[0], lowBp: 5000 }] })).toThrow(ZodError);
  });
});

describe("resolveEstimateRules never throws", () => {
  it("anything but an object is no rules", () => {
    for (const stored of [null, undefined, "rules", 3, [], true]) expect(resolveEstimateRules(stored)).toEqual(EMPTY_ESTIMATE_RULES);
  });

  it("a hand-edited row keeps every part that still parses", () => {
    const rules = studioRules(catalogIds("x"));
    const stored = { ...rules, modifiers: [{ id: 7 }, rules.modifiers[1]], recurring: [{ kind: "weekly" }, rules.recurring[0]], warrantyDays: "thirty" };
    const resolved = resolveEstimateRules(stored);
    expect(resolved.modifiers.map((m) => m.id)).toEqual(["fast_track"]);
    expect(resolved.recurring.map((r) => r.id)).toEqual(["care_plan"]);
    expect(resolved.warrantyDays).toBeNull();
    // The quote wording names {warrantyDays}, now empty: the starter goes, the minimum stays.
    expect(resolved.minimum?.amountCents).toBe(400_000);
    expect(resolved.minimum?.starter).toBeNull();
  });
});

describe("publicEstimateQuestions", () => {
  it("the public modifiers and the two questions whenever the rules change an estimate (empty when nothing is public); null without rules", () => {
    const rules = studioRules(catalogIds("x"));
    expect(publicEstimateQuestions(rules)?.modifiers.map((m) => m.id)).toEqual(["brand_styling", "fast_track"]);
    expect(publicEstimateQuestions({ ...rules, modifiers: rules.modifiers.map((m) => ({ ...m, public: false })), askUseType: false, askCompanyBand: false })).toEqual({
      modifiers: [],
      askUseType: false,
      askCompanyBand: false,
    });
    expect(publicEstimateQuestions(EMPTY_ESTIMATE_RULES)).toBeNull();
    expect(publicEstimateQuestions(null)).toBeNull();
  });
});

describe("the admin routes", () => {
  let t: TestDb;
  const ADMIN = "https://studio.test/api/admin/estimator/v1/admin/estimate-rules";
  const changes: PriceBookChange[] = [];
  beforeAll(async () => {
    t = await createTestDb();
  });
  afterAll(async () => {
    await t.close();
  });
  const send = (method: "GET" | "POST" | "PUT", body?: unknown, headers: Record<string, string> = { "sec-fetch-site": "same-origin" }) =>
    new Request(ADMIN, { method, headers: { "content-type": "application/json", ...headers }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const adminFor = (tenantId: string) =>
    createEstimatorAdminHandlers({ db: t.db, tenantId, authorize: () => ({ userId: "owner" }), onPriceBookChange: (change) => void changes.push(change) });

  it("a business without rules reads no rules; saving them answers them and tells the price-book listener", async () => {
    const tenantId = tenant("rules");
    const ids = catalogIds(`r_${tenantId}`);
    await loadCatalog(t.db, tenantId, SOFTWARE_STUDIO_CATALOG, { ids, showInEstimator: true, settings: STUDIO_SETTINGS });
    const admin = adminFor(tenantId);
    expect(await readJson(await admin.handle(send("GET")))).toEqual({ rules: EMPTY_ESTIMATE_RULES });
    const saved = await admin.handle(send("POST", studioRules(ids)));
    expect(saved.status).toBe(200);
    expect((await readJson<{ rules: EstimateRulesWire }>(saved)).rules).toEqual(studioRules(ids));
    expect(changes.at(-1)).toEqual({ tenantId, kind: "rules", id: null, action: "updated", userId: "owner" });
    expect((await readJson<{ rules: EstimateRulesWire }>(await admin.handle(send("GET")))).rules).toEqual(studioRules(ids));
    // PUT saves too (the widgets speak POST).
    const cleared = await admin.handle(send("PUT", {}));
    expect((await readJson<{ rules: EstimateRulesWire }>(cleared)).rules).toEqual(EMPTY_ESTIMATE_RULES);
  });

  it("refuses wording that can't be filled, and a base product that isn't this business's", async () => {
    const tenantId = tenant("rules");
    const other = tenant("other");
    const ids = catalogIds(`r_${tenantId}`);
    const otherIds = catalogIds(`r_${other}`);
    await loadCatalog(t.db, tenantId, SOFTWARE_STUDIO_CATALOG, { ids, showInEstimator: true, settings: STUDIO_SETTINGS });
    await loadCatalog(t.db, other, SOFTWARE_STUDIO_CATALOG, { ids: otherIds, showInEstimator: true, settings: STUDIO_SETTINGS });
    const admin = adminFor(tenantId);
    const rules = studioRules(ids);
    const bad = await admin.handle(send("POST", { ...rules, minimum: { ...rules.minimum!, starter: { ...rules.minimum!.starter!, publicWording: `${STARTER_PUBLIC} {rate}` } } }));
    expect(bad.status).toBe(400);
    expect((await readJson(bad)).error.code).toBe("invalid_estimate_rules");
    const foreign = await admin.handle(send("POST", studioRules(otherIds)));
    expect(foreign.status).toBe(400);
    expect((await readJson(foreign)).error).toMatchObject({ code: "invalid_estimate_rules", issues: [{ path: ["baseProductId"] }] });
    const invalid = await admin.handle(send("POST", { modifiers: [{ id: "x" }] }));
    expect(invalid.status).toBe(400);
    expect((await readJson(invalid)).error.code).toBe("invalid");
    expect((await readJson<{ rules: EstimateRulesWire }>(await admin.handle(send("GET")))).rules).toEqual(EMPTY_ESTIMATE_RULES);
  });

  it("a cross-site PUT is refused before anything is read", async () => {
    const tenantId = tenant("rules");
    const res = await adminFor(tenantId).handle(send("PUT", {}, { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
  });

  it("the public config has the estimate's questions whenever the business has rules (so the widget prices the whole estimate)", async () => {
    const tenantId = tenant("rules");
    const ids = catalogIds(`r_${tenantId}`);
    await loadCatalog(t.db, tenantId, SOFTWARE_STUDIO_CATALOG, { ids, showInEstimator: true, settings: STUDIO_SETTINGS });
    const config = async () => readJson<PublicConfig>(await createEstimatorHandlers({ db: t.db, tenantId }).handle(new Request("https://studio.test/api/estimator/v1/config")));
    expect("estimate" in (await config())).toBe(false);
    const admin = adminFor(tenantId);
    const rules = studioRules(ids);
    await admin.handle(send("POST", { ...rules, modifiers: rules.modifiers.map((m) => ({ ...m, public: false })), askUseType: false, askCompanyBand: false }));
    expect((await config()).estimate).toEqual({ modifiers: [], askUseType: false, askCompanyBand: false });
    await admin.handle(send("POST", rules));
    expect((await config()).estimate?.askUseType).toBe(true);
    await admin.handle(send("POST", {}));
    expect("estimate" in (await config())).toBe(false);
  });

  it("a business on another recipe is untouched: no rules, no new keys on its config", async () => {
    const tenantId = tenant("ramps");
    await loadCatalog(t.db, tenantId, SAMPLE_CATALOGS.ramps, { ids: catalogIds(`r_${tenantId}`), showInEstimator: true, settings: { businessName: "Ramps", instantEstimatesEnabled: true } });
    const api = createEstimatorHandlers({ db: t.db, tenantId });
    const config = await readJson<PublicConfig>(await api.handle(new Request("https://ramps.test/api/estimator/v1/config")));
    expect("estimate" in config).toBe(false);
    for (const product of config.products) expect("stage" in product).toBe(false);
    // Its lines priced together are each line as `calculate` prices it, in the order given, and nothing else.
    const items = [
      { productId: config.products[1]!.id, inputs: { count: 2 } },
      { productId: config.products[0]!.id, inputs: { steps: 3 } },
    ];
    const post = (path: string, body: unknown) =>
      api.handle(new Request(`https://ramps.test/api/estimator/v1/${path}`, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) }));
    const together = await readJson<{ price: { lines: Array<{ productId: string; low: number; high: number }>; adjustments: unknown[]; recurring: unknown[]; minimumLifted: boolean; starter: unknown; oneTime: { low: number; high: number } } }>(
      await post("calculate-estimate", { items }),
    );
    const alone = await Promise.all(items.map(async (item) => (await readJson<{ price: { low: number; high: number } }>(await post("calculate", item))).price));
    expect(together.price.lines.map((l) => [l.productId, l.low, l.high])).toEqual(items.map((item, i) => [item.productId, alone[i]!.low, alone[i]!.high]));
    expect([together.price.adjustments, together.price.recurring, together.price.minimumLifted, together.price.starter]).toEqual([[], [], false, null]);
    expect(together.price.oneTime.low).toBe(alone[0]!.low + alone[1]!.low);
  });
});
