import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createProduct,
  customerFieldsFor,
  deriveQuantities,
  inputsSummary,
  loadCatalog,
  NOT_SURE,
  parseCustomerInputs,
  previewProductPrice,
  priceProduct,
  recipeConfigProblem,
  resolveRecipeConfig,
  toPublicPrice,
  getEstimatorSettings,
  type SoftwareFeatureRecipeConfig,
} from "../index.js";
import { createTestDb, type TestDb } from "./pglite.js";
import {
  BESPOKE,
  CALENDAR,
  CONNECTIONS,
  FORMS,
  LANGUAGES,
  LOCATIONS,
  SOFTWARE_STUDIO_CATALOG,
  STUDIO_IDS,
  STUDIO_SETTINGS,
  STUDIO_TENANT,
  EXTENDED,
  STOCK,
  TAILORED,
  band,
} from "./software-studio-book.js";

/**
 * The `software_feature` recipe (0.10): a tier's hours, times "per" counts,
 * plus "extra" counts above what's included; "not sure" (-1) priced at its
 * own band and widening the line; "From scratch" priced on the call; a line
 * whose counts are all included is $0 and never refused; and every word a
 * customer reads is words, never hours.
 */

const configOf = (name: string) =>
  resolveRecipeConfig("software_feature", SOFTWARE_STUDIO_CATALOG.products.find((p) => p.name === name)!.recipeConfig) as SoftwareFeatureRecipeConfig;

const HOURS_IN_WORDS = /\d\s*(h|hr|hrs|hour|hours)\b/i;

describe("what the customer is asked", () => {
  it("the tier is a required choice that sets its index, with 'Not sure' (-1) when a tier is named for it", () => {
    const fields = customerFieldsFor("software_feature", configOf(CALENDAR));
    expect(fields[0]).toEqual({
      key: "tier",
      kind: "choice",
      label: "How far should it go?",
      help: null,
      required: true,
      presentation: "primary",
      choices: [
        { value: "stock", label: STOCK, sets: { tier: 0 } },
        { value: "tailored", label: TAILORED, sets: { tier: 1 } },
        { value: "extended", label: EXTENDED, sets: { tier: 2 } },
        { value: "not_sure", label: "Not sure", sets: { tier: NOT_SURE } },
      ],
    });
  });

  it("a count is a stepper with 'Not sure' when it has a band for it; a max-1 count is a yes/no", () => {
    const [, signatures] = customerFieldsFor("software_feature", configOf(FORMS));
    expect(signatures).toEqual({
      key: "signatures",
      kind: "stepper",
      label: "Should forms take a signature?",
      help: null,
      required: false,
      min: 0,
      max: 1,
      presentation: "primary",
      notSure: "Not sure",
    });
    // An add-on of counts alone asks them (required); there's no tier question.
    const languages = customerFieldsFor("software_feature", configOf(LANGUAGES));
    expect(languages.map((f) => [f.key, f.required])).toEqual([["languages", true]]);
  });
});

describe("parsing", () => {
  it("-1 is 'not sure' only where offered; a tier is an index; a count is whole and in range", () => {
    expect(parseCustomerInputs("software_feature", configOf(CALENDAR), { tier: -1 })).toEqual({ ok: true, inputs: { tier: -1 } });
    expect(parseCustomerInputs("software_feature", configOf(CALENDAR), {})).toEqual({ ok: false, missing: ["tier"] });
    expect(() => parseCustomerInputs("software_feature", configOf(CALENDAR), { tier: 3 })).toThrow();
    expect(() => parseCustomerInputs("software_feature", configOf(BESPOKE), { tier: -1 })).toThrow();
    expect(parseCustomerInputs("software_feature", configOf(FORMS), { tier: 1, signatures: -1 })).toEqual({
      ok: true,
      inputs: { tier: 1, signatures: -1 },
    });
    expect(() => parseCustomerInputs("software_feature", configOf(FORMS), { tier: 1, signatures: 2 })).toThrow();
    expect(parseCustomerInputs("software_feature", configOf(LANGUAGES), {})).toEqual({ ok: false, missing: ["languages"] });
  });
});

describe("the hours", () => {
  const hoursOf = (name: string, inputs: Record<string, number>) => {
    const d = deriveQuantities("software_feature", configOf(name), inputs);
    return { low: d.quantities.low["hours"], point: d.quantities.point["hours"], high: d.quantities.high["hours"], d };
  };

  it("the tier's band, typical at the midpoint", () => {
    expect(hoursOf(CALENDAR, { tier: 1 })).toMatchObject({ low: 10, point: 18, high: 26 });
  });

  it("extra: + each above what's included; a yes/no is an extra of one", () => {
    // Tailored 26–48–70 h, signatures 10–18–26 h.
    expect(hoursOf(FORMS, { tier: 1, signatures: 1 })).toMatchObject({ low: 36, point: 66, high: 96 });
    // 4 connections, 2 included: two at 9–16–23 h.
    expect(hoursOf(CONNECTIONS, { connections: 4 })).toMatchObject({ low: 18, point: 32, high: 46 });
    const included = hoursOf(CONNECTIONS, { connections: 2 });
    expect(included).toMatchObject({ low: 0, point: 0, high: 0 });
    expect(included.d.included).toBe(true);
  });

  it("per: the tier's hours times the count", () => {
    // Tailored 14–22–30 h × 3.
    expect(hoursOf(LOCATIONS, { tier: 1, locations: 3 })).toMatchObject({ low: 42, point: 66, high: 90 });
  });

  it("'not sure' prices its band and widens the line's low and high once (80% / 130%)", () => {
    // The tier as tailored (10–18–26 h), widened: 8 and 33.8.
    expect(hoursOf(CALENDAR, { tier: NOT_SURE })).toMatchObject({ low: 8, point: 18, high: 33.8 });
    // Locations at 1, 2 and 4 × tailored's 14–22–30, widened once: 11.2, 44, 156.
    expect(hoursOf(LOCATIONS, { tier: 1, locations: NOT_SURE })).toMatchObject({ low: 11.2, point: 44, high: 156 });
    // Two "not sure" answers still widen once.
    const both = hoursOf(FORMS, { tier: NOT_SURE, signatures: NOT_SURE });
    // tailored 26–48–70 h, signatures 0–18–26 h: 26 × 80%, 66, 96 × 130%.
    expect(both).toMatchObject({ low: 20.8, point: 66, high: 124.8 });
  });

  it("the facts a starter reads: the tier's key, extras, counts above what's included", () => {
    expect(hoursOf(CALENDAR, { tier: 0 }).d).toMatchObject({ tierKey: "stock", extras: false, aboveFree: false, stage: "feature" });
    expect(hoursOf(FORMS, { tier: 0, signatures: 1 }).d).toMatchObject({ tierKey: "stock", extras: true });
    expect(hoursOf(CALENDAR, { tier: NOT_SURE }).d).toMatchObject({ tierKey: null, extras: true });
    expect(hoursOf(LANGUAGES, { languages: 2 }).d).toMatchObject({ aboveFree: true, stage: "addon" });
  });
});

describe("words, never hours", () => {
  it("every sentence a customer or a quote reads", () => {
    const cases: Array<[string, Record<string, number>]> = [
      [CALENDAR, { tier: 0 }],
      [CALENDAR, { tier: NOT_SURE }],
      [FORMS, { tier: 1, signatures: 1 }],
      [FORMS, { tier: 2, signatures: NOT_SURE }],
      [LOCATIONS, { tier: 1, locations: 3 }],
      [CONNECTIONS, { connections: 3 }],
      [CONNECTIONS, { connections: NOT_SURE }],
      [LANGUAGES, { languages: 1 }],
    ];
    for (const [name, inputs] of cases) {
      const d = deriveQuantities("software_feature", configOf(name), inputs);
      const words = [...d.explanation, ...(d.working ?? []), ...d.reasons, d.assumption ?? "", d.quoteBasis ?? "", inputsSummary("software_feature", configOf(name), inputs)];
      for (const sentence of words) expect(sentence, `${name} ${JSON.stringify(inputs)}`).not.toMatch(HOURS_IN_WORDS);
    }
    expect(deriveQuantities("software_feature", configOf(FORMS), { tier: 1, signatures: 1 }).explanation).toEqual([TAILORED, "Signatures"]);
    expect(deriveQuantities("software_feature", configOf(CONNECTIONS), { connections: 3 }).explanation).toEqual(["3 connections (2 included)"]);
    expect(deriveQuantities("software_feature", configOf(CONNECTIONS), { connections: 2 }).explanation).toEqual(["2 connections (included)"]);
    expect(deriveQuantities("software_feature", configOf(CONNECTIONS), { connections: NOT_SURE }).explanation).toEqual(["Connections: not sure yet"]);
  });
});

describe("the config is checked", () => {
  const base = (patch: Partial<SoftwareFeatureRecipeConfig>) => ({ ...(resolveRecipeConfig("software_feature", {}) as unknown as Record<string, unknown>), ...patch });
  const count = { key: "seats", label: "Seats", help: null, noun: null, mode: "extra" as const, hoursEach: band(1, 2), free: 0, min: 0, max: 5, notSure: null };
  it("refuses duplicate or reserved keys, hours out of order, and an unknown not-sure tier", () => {
    expect(recipeConfigProblem("software_feature", base({ tiers: [{ key: "a", label: "A", hours: band(1, 2) }, { key: "a", label: "B", hours: band(1, 2) }] }))).toMatch(/share the key/);
    expect(recipeConfigProblem("software_feature", base({ counts: [{ ...count, key: "tier" }] }))).toMatch(/is taken/);
    expect(recipeConfigProblem("software_feature", base({ counts: [count, { ...count }] }))).toMatch(/share the key/);
    expect(recipeConfigProblem("software_feature", base({ tiers: [{ key: "a", label: "A", hours: { low: 5, point: 2, high: 8 } }] }))).toMatch(/low ≤ typical ≤ high/);
    expect(recipeConfigProblem("software_feature", base({ counts: [{ ...count, hoursEach: { low: 3, point: 2, high: 1 } }] }))).toMatch(/low ≤ typical ≤ high/);
    expect(recipeConfigProblem("software_feature", base({ tiers: [{ key: "a", label: "A", hours: band(1, 2) }], notSureTier: "b" }))).toMatch(/isn't one of this feature's tiers/);
    expect(recipeConfigProblem("software_feature", base({ tiers: [{ key: "a", label: "A", hours: "on_call" }], notSureTier: "a" }))).toMatch(/priced on the call/);
    expect(recipeConfigProblem("software_feature", base({ counts: [{ ...count, hoursEach: null }] }))).toMatch(/give its hours/);
    expect(recipeConfigProblem("software_feature", base({ tiers: [{ key: "a", label: "A", hours: band(1, 2) }], counts: [count], notSureTier: "a" }))).toBeNull();
  });
});

describe("priced through the package", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
    await loadCatalog(t.db, STUDIO_TENANT, SOFTWARE_STUDIO_CATALOG, { ids: STUDIO_IDS, showInEstimator: true, settings: STUDIO_SETTINGS });
  });
  afterAll(async () => {
    await t.close();
  });
  const productId = (name: string) => STUDIO_IDS.product(name);

  it("an hour of labor per hour, at the rate and margin: the made-up $120 an hour", async () => {
    const priced = await priceProduct(t.db, STUDIO_TENANT, { productId: productId(CALENDAR), inputs: { tier: 1 } }, { audience: "public" });
    expect(priced.status).toBe("priced");
    if (priced.status !== "priced") return;
    // Tailored 10–18–26 h × $120.
    expect([priced.build.estimateLow, priced.build.lineTotal, priced.build.estimateHigh]).toEqual([120_000, 216_000, 312_000]);
    const view = toPublicPrice(priced, await getEstimatorSettings(t.db, STUDIO_TENANT));
    expect(view.working).toEqual([TAILORED]);
    expect(JSON.stringify(view)).not.toMatch(HOURS_IN_WORDS);
  });

  it("'From scratch' is priced on the call (quote only), for the public and the price-book preview", async () => {
    expect((await priceProduct(t.db, STUDIO_TENANT, { productId: productId(BESPOKE), inputs: { tier: 0 } }, { audience: "public" })).status).toBe("quote_only");
    const preview = await previewProductPrice(t.db, STUDIO_TENANT, { productId: productId(BESPOKE), inputs: { tier: 0 } });
    expect(preview.status).toBe("quote_only");
  });

  it("an included line is $0 and priced, never turned into 'quote requested'", async () => {
    const priced = await priceProduct(t.db, STUDIO_TENANT, { productId: productId(CONNECTIONS), inputs: { connections: 2 } }, { audience: "public" });
    expect(priced.status).toBe("priced");
    if (priced.status !== "priced") return;
    expect(priced.derivation.included).toBe(true);
    expect([priced.build.estimateLow, priced.build.lineTotal, priced.build.estimateHigh, priced.build.cost]).toEqual([0, 0, 0, 0]);
  });

  it("a new software feature defaults to a measured range with no contingency and no 'how many'", async () => {
    const row = await createProduct(t.db, { tenantId: STUDIO_TENANT, name: "A new feature", recipe: "software_feature" });
    expect([row.rangeMode, row.contingencyBp, row.allowMultiple, row.measurementMode]).toEqual(["measured", 0, false, "unit"]);
  });

  it("the public is never offered more than one of a feature", async () => {
    const priced = await priceProduct(t.db, STUDIO_TENANT, { productId: productId(CALENDAR), inputs: { tier: 0 }, quantity: 3 }, { audience: "public" });
    expect(priced.status === "priced" && priced.quantity).toBe(1);
  });
});
