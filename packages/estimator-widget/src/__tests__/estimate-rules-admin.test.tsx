// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseEstimateDetail, parseEstimateRules, type EstimatorAdminTransport } from "../admin/client.js";
import { EstimateEditor } from "../admin/EstimateEditor.js";
import { EstimateRules, rulesProblem } from "../admin/EstimateRules.js";
import { EstimatorAdmin } from "../admin/EstimatorAdmin.js";
import { featureConfigProblem, RECIPE_CATALOG, SOFTWARE_FEATURE_DEFAULTS } from "../admin/helpers.js";
import { formProblem, formFromProduct, ProductEditor } from "../admin/ProductEditor.js";
import type { AdminProduct, EstimateDetail, EstimatePatch, EstimateRulesWire, ProductPatch, SoftwareFeatureRecipeConfig } from "../admin/types.js";
import { adminRamp, blur, button, choose, click, estimate, fail, fakeAdmin, labelled, line, mount, ok, pass, settingsWire, submit, text, type } from "./fakes.js";
import { CALENDAR, EXTENDED, STARTER_WORDS, STOCK, TAILORED } from "./studio-fixtures.js";

/**
 * The staff half of estimator 0.10 (widget 0.12), for a made-up software
 * studio: the estimate rules screen, the software-feature settings in the
 * product editor, and an estimate made under the rules (its read-only
 * adjustment lines, its terms, and the hours only staff with costs see).
 */

afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
});

// The made-up studio's rules (no real price list): a $4,000 minimum, a care plan of 15% a year with a $250 floor.
const STARTER_PUBLIC =
  "Launch pack, {price} flat: the stock version of each feature you pick, with three revision rounds. Extras by change request. Upkeep: {upkeepTerm}.";
const STARTER_QUOTE =
  "Launch pack: stock versions of the features above and three revision rounds. Extras by change request at {rate} an hour. Upkeep from {upkeepFloor} a month, {upkeepTerm}; the {warrantyDays}-day warranty comes first.";

function studioRules(extra: Partial<EstimateRulesWire> = {}): EstimateRulesWire {
  return {
    modifiers: [
      { id: "brand_styling", label: "Brand styling", question: "Should it be styled to your brand?", lowBp: 1000, pointBp: 2000, highBp: 3000, shownToCustomer: true, public: true },
      { id: "fast_track", label: "Fast track", question: "Do you need it in half the usual time?", lowBp: 4000, pointBp: 4000, highBp: 4000, shownToCustomer: true, public: true },
    ],
    baseProductId: "p-base",
    minimum: { amountCents: 400_000, label: "Project minimum", starter: { tierKeys: ["stock"], allowsModifiers: false, publicWording: STARTER_PUBLIC, quoteWording: STARTER_QUOTE } },
    recurring: [
      {
        id: "care_plan",
        label: "Care plan",
        kind: "percent_of_one_time",
        yearlyBp: 1500,
        floorMonthlyCents: 25_000,
        includedChangeHoursPerFloor: 1,
        termMonths: 12,
        requiredFirstTermBelowCents: 800_000,
        auto: true,
      },
      {
        id: "client_accounts",
        label: "Client accounts",
        kind: "per_unit_monthly",
        monthlyCentsEach: 900,
        unit: { one: "account", many: "accounts" },
        termMonths: null,
        requiredFirstTermBelowCents: null,
        auto: false,
      },
    ],
    changeRateCents: 12_000,
    warrantyDays: 30,
    askUseType: true,
    askCompanyBand: true,
    ...extra,
  };
}

const FEATURE_CONFIG: SoftwareFeatureRecipeConfig = {
  ...SOFTWARE_FEATURE_DEFAULTS,
  tiers: [
    { key: "stock", label: STOCK, hours: { low: 3, point: 5, high: 7 } },
    { key: "tailored", label: TAILORED, hours: { low: 10, point: 18, high: 26 } },
    { key: "extended", label: EXTENDED, hours: { low: 28, point: 46, high: 64 } },
  ],
  notSureTier: "tailored",
};

function adminFeature(extra: Partial<AdminProduct> = {}): AdminProduct {
  return adminRamp({
    id: "p-calendar",
    name: "Event calendar",
    category: "Features",
    description: "Event calendar, set up on your site.",
    recipe: "software_feature",
    recipeInfo: { ...RECIPE_CATALOG.software_feature },
    recipeConfig: FEATURE_CONFIG,
    fields: CALENDAR.fields,
    supplies: [],
    labor: { hoursPerUnitMilli: 0, setupHoursMilli: 0, rateCents: 9_000, effectiveRateCents: 9_000 },
    wasteBp: 0,
    pricingBasis: "margin",
    markupBp: 0,
    marginBp: 2_500,
    minimumCharge: 0,
    contingencyBp: 0,
    example: null,
    options: [],
    ...extra,
  });
}

describe("<EstimateRules>", () => {
  it("shows the rules: modifiers, the base, the minimum and its starter wording, the monthly lines, the terms and the questions", async () => {
    const fake = fakeAdmin({
      getEstimateRules: () => ok({ rules: studioRules() }),
      listProducts: () => ok({ products: [adminFeature(), adminFeature({ id: "p-base", name: "Foundation: accounts, hosting, launch" })] }),
    });
    const { container, unmount } = await mount(<EstimateRules transport={fake.transport} />);
    expect(text(container.querySelector("h2"))).toBe("Estimate rules");
    const modifier = container.querySelector('[data-aiew-modifier-rule="0"]')!;
    expect((labelled(modifier, "Name") as HTMLInputElement).value).toBe("Brand styling");
    expect((labelled(modifier, "Low (%)") as HTMLInputElement).value).toBe("10");
    expect((labelled(modifier, "High (%)") as HTMLInputElement).value).toBe("30");
    expect((labelled(container, "Base product") as HTMLSelectElement).value).toBe("p-base");
    expect((labelled(container, "Minimum ($)") as HTMLInputElement).value).toBe("4000.00");
    const starter = container.querySelector("[data-aiew-starter-rule]")!;
    expect((labelled(starter, "Tiers a starter is made of") as HTMLInputElement).value).toBe("stock");
    expect(text(starter)).toContain("Your features use: stock, tailored, extended.");
    expect((labelled(starter, "On your website") as HTMLTextAreaElement).value).toBe(STARTER_PUBLIC);
    expect([...container.querySelectorAll("[data-aiew-recurring-rule]")].map((r) => r.getAttribute("data-aiew-recurring-rule"))).toEqual([
      "percent_of_one_time",
      "per_unit_monthly",
    ]);
    expect((labelled(container, "Changes are billed at ($ an hour)") as HTMLInputElement).value).toBe("120.00");
    expect(container.querySelector<HTMLButtonElement>("[data-aiew-save-rules]")!.disabled).toBe(true);
    await unmount();
  });

  it("saves the rules whole: a changed modifier, everything else as it was", async () => {
    const onSaved = vi.fn();
    const fake = fakeAdmin({
      getEstimateRules: () => ok({ rules: studioRules() }),
      updateEstimateRules: (rules) => ok({ rules }),
      listProducts: () => ok({ products: [] }),
    });
    const { container, unmount } = await mount(<EstimateRules transport={fake.transport} onSaved={onSaved} />);
    const modifier = container.querySelector('[data-aiew-modifier-rule="0"]')!;
    await type(labelled(modifier, "High (%)"), "45");
    expect(text(container)).toContain("Unsaved changes");
    await submit(container.querySelector("[data-aiew-rules-form]"));
    const sent = fake.of("updateEstimateRules")[0]!.args[0] as EstimateRulesWire;
    expect(sent).toEqual(studioRules({ modifiers: [{ ...studioRules().modifiers[0]!, highBp: 4500 }, studioRules().modifiers[1]!] }));
    expect(onSaved).toHaveBeenCalledWith(sent);
    expect(text(container)).toContain("Saved");
    await unmount();
  });

  it("refuses {rate} in the website's wording before sending, and shows the server's refusal in words", async () => {
    const fake = fakeAdmin({
      getEstimateRules: () => ok({ rules: studioRules() }),
      updateEstimateRules: () => fail("invalid_estimate_rules", '"{upkeep}" isn\'t something the wording can name.', { status: 400 }),
      listProducts: () => ok({ products: [] }),
    });
    const { container, unmount } = await mount(<EstimateRules transport={fake.transport} />);
    const website = labelled(container, "On your website") as HTMLTextAreaElement;
    await type(website, "From {price}, changes at {rate}.");
    expect(container.querySelector<HTMLButtonElement>("[data-aiew-save-rules]")!.disabled).toBe(true);
    expect(text(container)).toContain("The website's wording can't name {rate}: the change rate is for the quote.");
    await type(website, "From {price}.");
    await type(labelled(container, "On the quote"), "Upkeep {upkeep}.");
    expect(text(container)).toContain('"{upkeep}" isn\'t something the wording can name.');
    await type(labelled(container, "On the quote"), "Upkeep {upkeepFloor} a month.");
    await submit(container.querySelector("[data-aiew-rules-form]"));
    expect(fake.of("updateEstimateRules")).toHaveLength(1);
    expect(text(container)).toContain("isn't something the wording can name.");
    await unmount();
  });

  it("adds a modifier and a monthly line with keys of their own; a read-only person sees the rules and no Save", async () => {
    const fake = fakeAdmin({ getEstimateRules: () => ok({ rules: studioRules({ modifiers: [], recurring: [] }) }), listProducts: () => ok({ products: [] }) });
    const { container, unmount } = await mount(<EstimateRules transport={fake.transport} />);
    await click(button(container, "Add a modifier"));
    expect((labelled(container.querySelector('[data-aiew-modifier-rule="0"]')!, "Key") as HTMLInputElement).value).toBe("modifier_1");
    expect(text(container)).toContain("Name modifier 1.");
    await click(button(container, "Add upkeep (a share of the price)"));
    expect((labelled(container.querySelector('[data-aiew-recurring-rule="percent_of_one_time"]')!, "Key") as HTMLInputElement).value).toBe("upkeep_1");
    await unmount();

    const viewer = await mount(<EstimateRules transport={fakeAdmin({ getEstimateRules: () => ok({ rules: studioRules() }), listProducts: () => ok({ products: [] }) }).transport} canManage={false} />);
    expect(viewer.container.querySelector("[data-aiew-save-rules]")).toBeNull();
    expect(viewer.container.querySelector<HTMLFieldSetElement>("fieldset.aiew-admin-fields")!.disabled).toBe(true);
    await viewer.unmount();
  });

  it("a transport from before 0.12 says the rules aren't available; <EstimatorAdmin> offers the tab only when named", async () => {
    // A host's own transport written before 0.12: no rules methods.
    const old = fakeAdmin({}).transport;
    const bare = { status: old.status, getSettings: old.getSettings, listProducts: old.listProducts } as unknown as EstimatorAdminTransport;
    const { container, unmount } = await mount(<EstimateRules transport={bare} />);
    expect(text(container.querySelector('[data-aiew-notice="rules-unavailable"]'))).toBe("Estimate rules aren't available on this server yet.");
    await unmount();

    const fake = fakeAdmin({ getEstimateRules: () => ok({ rules: studioRules() }), listProducts: () => ok({ products: [] }), listEstimates: () => fail("internal") });
    const shell = await mount(<EstimatorAdmin transport={fake.transport} sections={["estimates", "pricebook", "rules", "settings", "keys"]} />);
    expect([...shell.container.querySelectorAll('[role="tab"]')].map((t) => text(t))).toEqual(["Estimates", "Price book", "Estimate rules", "Settings", "Website embed"]);
    await click(shell.container.querySelector('[data-tab="rules"]'));
    expect(text(shell.container.querySelector("[role='tabpanel'] h2"))).toBe("Estimate rules");
    await shell.unmount();
  });

  it("rulesProblem and parseEstimateRules", () => {
    expect(rulesProblem(studioRules())).toBeNull();
    expect(rulesProblem(studioRules({ modifiers: [{ ...studioRules().modifiers[0]!, lowBp: 5000 }] }))).toBe('"Brand styling" must go low ≤ typical ≤ high.');
    expect(rulesProblem(studioRules({ modifiers: [studioRules().modifiers[0]!, { ...studioRules().modifiers[1]!, id: "brand_styling" }] }))).toBe("Two modifiers share a key.");
    expect(rulesProblem(studioRules({ changeRateCents: Number.NaN }))).toBe("Some numbers aren't numbers yet. Check the fields marked.");
    expect(parseEstimateRules(JSON.parse(JSON.stringify(studioRules())))).toEqual(studioRules());
    expect(parseEstimateRules({})).toEqual({
      modifiers: [],
      baseProductId: null,
      minimum: null,
      recurring: [],
      changeRateCents: null,
      warrantyDays: null,
      askUseType: false,
      askCompanyBand: false,
    });
  });
});

describe("<ProductEditor> for a software feature", () => {
  const editorProps = (transport: ReturnType<typeof fakeAdmin>["transport"], product: AdminProduct | null = adminFeature()) => ({
    product,
    supplies: [],
    suppliesError: null,
    settings: settingsWire(),
    transport,
    locale: "en-US",
    currency: "USD",
    onSaved: vi.fn(),
    onSupplyCreated: vi.fn(),
    onClose: vi.fn(),
  });

  it("edits tiers (words and hours, or priced on the call), counts, 'not sure' and the stage; labor asks only the rate", async () => {
    const fake = fakeAdmin({ preview: () => ok({ fields: CALENDAR.fields, status: "needs_inputs", missing: ["tier"], customerView: null, breakdown: null }) });
    const { container, unmount } = await mount(<ProductEditor {...editorProps(fake.transport)} />);
    const settings = container.querySelector('[data-aiew-recipe-settings="software_feature"]')!;
    expect(text(settings)).toContain("Customers see your words and a price, never hours.");
    const tier = settings.querySelector('[data-aiew-tier="1"]')!;
    expect((labelled(tier, "What the customer reads") as HTMLInputElement).value).toBe(TAILORED);
    expect((labelled(tier, "Low") as HTMLInputElement).value).toBe("10");
    expect((labelled(tier, "Typical") as HTMLInputElement).value).toBe("18");
    expect((labelled(tier, "High") as HTMLInputElement).value).toBe("26");
    expect((labelled(settings, "When the customer isn't sure how far it goes") as HTMLSelectElement).value).toBe("tailored");
    // No "Hours per hour" or setup hours: the tiers hold the hours.
    expect(labelled(container, "Hours per")).toBeNull();
    expect(labelled(container, "Setup hours")).toBeNull();
    expect(text(container.querySelector("[data-aiew-feature-labor]"))).toContain("The hours come from the tiers and counts above");
    // The live test shows the customer's tier chips.
    await pass(450);
    expect(text(container.querySelector('aside[aria-label="Test a quote"]'))).toContain(STOCK);

    // Hours out of order stop the save, in words.
    await type(labelled(tier, "High"), "10");
    expect(text(container)).toContain(`The hours for "${TAILORED}" must go low ≤ typical ≤ high.`);
    expect(container.querySelector<HTMLButtonElement>("[data-aiew-save-product]")!.disabled).toBe(true);
    await type(labelled(tier, "High"), "31");

    await click(button(container, "Add a count"));
    const count = settings.querySelector('[data-aiew-count="0"]')!;
    expect((labelled(count, "Key") as HTMLInputElement).value).toBe("count_1");
    await type(labelled(count, "The question"), "How many outside services should it connect to?");
    await type(labelled(count, "Included"), "1");
    await click(count.querySelector<HTMLInputElement>('label.aiew-check input[type="checkbox"]'));
    expect(text(count)).toContain("A “Not sure” is priced as");
    await choose(labelled(settings, "In an estimate it is"), "addon");
    expect(formProblem(formFromProduct(adminFeature()))).toBeNull();
    await click(container.querySelector("[data-aiew-save-product]"));
    const patch = fake.of("updateProduct")[0]!.args[1] as ProductPatch;
    const config = patch.recipeConfig as SoftwareFeatureRecipeConfig;
    expect(config.tiers[1]!.hours).toEqual({ low: 10, point: 18, high: 31 });
    expect(config.counts).toEqual([
      {
        key: "count_1",
        label: "How many outside services should it connect to?",
        help: null,
        noun: null,
        mode: "extra",
        hoursEach: { low: 0, point: 0, high: 0 },
        free: 1,
        min: 0,
        max: 10,
        notSure: { low: 0, typical: 1, high: 2 },
      },
    ]);
    expect(config.stage).toBe("addon");
    await unmount();
  });

  it("a tier priced on the call has no hours; removing the tier 'not sure' uses clears it", async () => {
    const fake = fakeAdmin({ preview: () => ok({ fields: CALENDAR.fields, status: "needs_inputs", missing: [], customerView: null, breakdown: null }) });
    const { container, unmount } = await mount(<ProductEditor {...editorProps(fake.transport)} />);
    const tier = container.querySelector('[data-aiew-tier="2"]')!;
    await click(tier.querySelector<HTMLInputElement>('label.aiew-check input[type="checkbox"]'));
    expect(labelled(tier, "Low")).toBeNull();
    await click(button(container, "Remove tier 2"));
    expect((labelled(container, "When the customer isn't sure how far it goes") as HTMLSelectElement).value).toBe("");
    await unmount();
  });

  it("featureConfigProblem mirrors the server's checks", () => {
    expect(featureConfigProblem(FEATURE_CONFIG)).toBeNull();
    const twice = { ...FEATURE_CONFIG, tiers: [FEATURE_CONFIG.tiers[0]!, { ...FEATURE_CONFIG.tiers[1]!, key: "stock" }] };
    expect(featureConfigProblem(twice)).toBe('Two tiers share the key "stock".');
    const reserved = { ...FEATURE_CONFIG, counts: [{ key: "tier", label: "Tiers?", help: null, noun: null, mode: "extra" as const, hoursEach: { low: 1, point: 1, high: 1 }, free: 0, min: 0, max: 2, notSure: null }] };
    expect(featureConfigProblem(reserved)).toBe('"tier" is taken: give the count "Tiers?" another key.');
    const onCall = { ...FEATURE_CONFIG, tiers: [{ ...FEATURE_CONFIG.tiers[1]!, hours: "on_call" as const }] };
    expect(featureConfigProblem(onCall)).toBe(`"Not sure" can't be priced as "${TAILORED}": that tier is priced on the call.`);
  });
});

describe("<EstimateEditor> for an estimate made under the rules", () => {
  function studioEstimate(extra: Partial<EstimateDetail> = {}): EstimateDetail {
    return estimate({
      source: "public_tool",
      customerName: "Sam Rivera",
      subtotal: 547_200,
      taxRateBp: 0,
      taxAmount: 0,
      total: 547_200,
      rangeLow: 400_000,
      rangeHigh: 837_600,
      rangeReasons: [],
      cost: null,
      marginBp: null,
      photos: [],
      photoCount: 0,
      lines: [
        line({
          id: "li_feature",
          productId: "p-calendar",
          description: "Event calendar",
          recipe: "software_feature",
          inputs: { tier: 1 },
          inputsSummary: TAILORED,
          explanation: [TAILORED],
          assumption: null,
          reasons: [],
          unitPrice: 216_000,
          total: 216_000,
          lowTotal: 120_000,
          highTotal: 312_000,
          options: [],
          reading: null,
          corrections: [],
          cost: null,
          stage: "feature",
          hours: { low: 10, point: 18, high: 26 },
          sortOrder: 0,
        }),
        line({
          id: "li_design",
          productId: null,
          description: "Brand styling",
          recipe: null,
          inputs: null,
          inputsSummary: null,
          explanation: [],
          assumption: null,
          reasons: [],
          unitPrice: 43_200,
          total: 43_200,
          lowTotal: 12_000,
          highTotal: 93_600,
          options: [],
          reading: null,
          corrections: [],
          cost: null,
          kind: "modifier",
          modifierId: "brand_styling",
          shownToCustomer: true,
          sortOrder: 1,
        }),
      ],
      modifiers: [{ id: "brand_styling", label: "Brand styling", lowBp: 1000, pointBp: 2000, highBp: 3000, shownToCustomer: true }],
      minimumCents: 400_000,
      recurring: [
        {
          ruleId: "care_plan",
          label: "Care plan",
          kind: "percent_of_one_time",
          units: null,
          unit: null,
          monthlyLow: 25_000,
          monthly: 25_000,
          monthlyHigh: 25_000,
          includedChangeHours: { low: 1, high: 1 },
          termMonths: 12,
          required: "yes",
          requiredBelowCents: 800_000,
        },
      ],
      monthly: { low: 25_000, point: 25_000, high: 25_000 },
      useType: "internal",
      licensedOnTheCall: false,
      ...extra,
    });
  }

  it("an adjustment line can't be edited or removed; a feature line shows its stage and, to staff who see costs, its hours", async () => {
    const fake = fakeAdmin({
      getEstimate: () => ok({ estimate: studioEstimate() }),
      getProduct: () => ok({ product: adminFeature() }),
      getEstimateRules: () => ok({ rules: studioRules() }),
    });
    const { container, unmount } = await mount(<EstimateEditor transport={fake.transport} estimateId="est_1" />);
    const design = container.querySelector('[data-aiew-line="li_design"]')!;
    expect(design.getAttribute("data-aiew-line-kind")).toBe("modifier");
    expect(text(design)).toContain("A share of the feature work. It changes with the estimate's terms below.");
    expect(button(design, "Remove line")).toBeNull();
    expect(labelled(design, "Description")).toBeNull();
    const feature = container.querySelector('[data-aiew-line="li_feature"]')!;
    expect(text(feature.querySelector('[data-aiew-line-stage="feature"]'))).toBe("A feature · 10–26 h (typical 18 h)");
    expect(button(feature, "Remove line")).not.toBeNull();
    await unmount();

    const noCosts = fakeAdmin({
      getEstimate: () => ok({ estimate: studioEstimate({ lines: [{ ...studioEstimate().lines[0]!, hours: null }] }) }),
      getProduct: () => ok({ product: adminFeature() }),
      getEstimateRules: () => ok({ rules: studioRules() }),
    });
    const second = await mount(<EstimateEditor transport={noCosts.transport} estimateId="est_1" />);
    expect(text(second.container.querySelector('[data-aiew-line-stage="feature"]'))).toBe("A feature");
    await second.unmount();
  });

  it("the terms: modifiers, the minimum and the monthly lines re-price the estimate through updateEstimate", async () => {
    const updated = studioEstimate();
    const fake = fakeAdmin({
      getEstimate: () => ok({ estimate: studioEstimate() }),
      getProduct: () => ok({ product: adminFeature() }),
      getEstimateRules: () => ok({ rules: studioRules() }),
      updateEstimate: () => ok({ estimate: updated, warnings: [] }),
    });
    const { container, unmount } = await mount(<EstimateEditor transport={fake.transport} estimateId="est_1" />);
    const terms = container.querySelector('[data-aiew-panel="terms"]')!;
    expect((labelled(terms, "How the software will be used") as HTMLSelectElement).value).toBe("internal");
    expect((labelled(terms, "Brand styling (10%–30%)") as HTMLSelectElement).value).toBe("yes");
    expect((labelled(terms, "Fast track (40%)") as HTMLSelectElement).value).toBe("no");
    expect(text(terms.querySelector('[data-aiew-term-line="care_plan"]'))).toContain("1 hour of changes included a month. Required for the first year, then month to month");

    await choose(labelled(terms, "Fast track (40%)"), "not_sure");
    expect(fake.of("updateEstimate").at(-1)!.args).toEqual([
      "est_1",
      {
        modifiers: [
          { id: "brand_styling", answer: "yes" },
          { id: "fast_track", answer: "not_sure" },
        ],
      } satisfies EstimatePatch,
    ]);

    const minimum = labelled(terms, "Minimum ($)") as HTMLInputElement;
    expect(minimum.value).toBe("4000.00");
    await type(minimum, "");
    await blur(minimum);
    expect(fake.of("updateEstimate").at(-1)!.args[1]).toEqual({ minimumCents: null });

    await choose(labelled(terms, "Add a monthly line"), "client_accounts");
    await click(button(terms, "Add"));
    expect(fake.of("updateEstimate").at(-1)!.args[1]).toEqual({ recurring: [{ ruleId: "care_plan" }, { ruleId: "client_accounts", units: 1 }] });
    await unmount();
  });

  it("an estimate of anything else never asks for the rules and shows no terms", async () => {
    const fake = fakeAdmin({ getEstimate: () => ok({ estimate: estimate() }), getProduct: () => ok({ product: adminRamp() }) });
    const { container, unmount } = await mount(<EstimateEditor transport={fake.transport} estimateId="est_1" />);
    expect(container.querySelector('[data-aiew-panel="terms"]')).toBeNull();
    expect(fake.of("getEstimateRules")).toHaveLength(0);
    await unmount();
  });

  it("parseEstimateDetail keeps the 0.10 fields when sent and adds none to an older estimate", () => {
    expect(parseEstimateDetail(JSON.parse(JSON.stringify(studioEstimate())))).toEqual(studioEstimate());
    const old = parseEstimateDetail(JSON.parse(JSON.stringify(estimate())))!;
    expect(old).toEqual(estimate());
    for (const key of ["modifiers", "minimumCents", "monthly", "licensedOnTheCall", "recurring", "starter", "useType", "customerCompanyBand"]) {
      expect(key in old, key).toBe(false);
    }
    expect(STARTER_WORDS).toContain("$4,000 flat");
  });
});
