import { catalogIds, type CatalogIds, type EstimateRulesWire, type SampleCatalog, type SampleProduct, type SoftwareFeatureRecipeConfig } from "../index.js";

/**
 * A MADE-UP SOFTWARE STUDIO'S PRICE BOOK (0.10), for the scenario test: its
 * features' hours (low and high, the typical answer their midpoint), its
 * add-ons, the project base, two modifiers, the minimum and its starter, and
 * a care plan. EVERY NUMBER AND WORD HERE IS INVENTED for the kit's tests: a
 * $120 hour, a $4,000 minimum, a care plan of 15% a year with a $250 floor,
 * required below $8,000, a 30-day warranty. Its features, their names, their
 * order and their hours are this file's own. No real business's price list,
 * bands, cost, margin or wording is in the kit. The labor is a made-up $90
 * hour at a 25% margin, which prices at exactly $120 an hour on the margin
 * path (9000 / 0.75).
 */

export const STUDIO_TENANT = "harbor-lane-software";
export const STUDIO_IDS: CatalogIds = catalogIds("hls");
export const STUDIO_SETTINGS = {
  businessName: "Harbor Lane Software",
  contactEmail: "hello@harborlane.test",
  instantEstimatesEnabled: true,
  taxRateBp: 0,
  timeZone: "America/Denver",
} as const;

/** The made-up rate every hour below is priced at, in cents. */
export const HOUR = 12_000;

/** Hours low to high, the typical answer the midpoint. */
export function band(low: number, high: number): { low: number; point: number; high: number } {
  return { low, point: (low + high) / 2, high };
}

export const STOCK = "Stock: switched on as built";
export const TAILORED = "Tailored: your labels, settings and roles";
export const EXTENDED = "Extended: new screens or logic";

function tiers(stock: [number, number] | null, tailored: [number, number], extended: [number, number]): SoftwareFeatureRecipeConfig["tiers"] {
  return [
    ...(stock ? [{ key: "stock", label: STOCK, hours: band(...stock) }] : []),
    { key: "tailored", label: TAILORED, hours: band(...tailored) },
    { key: "extended", label: EXTENDED, hours: band(...extended) },
  ];
}

function feature(name: string, config: Partial<SoftwareFeatureRecipeConfig>): SampleProduct {
  return {
    name,
    category: "Features",
    description: `${name}, set up on your site.`,
    recipe: "software_feature",
    recipeConfig: {
      tierLabel: "How far should it go?",
      notSureTier: "tailored",
      stage: "feature",
      ...config,
    } as Record<string, unknown>,
    allowMultiple: false,
    isEstimatable: true,
    supplies: [],
    laborHoursPerUnitMilli: 0,
    laborSetupHoursMilli: 0,
    // A made-up $90 hour at a 25% margin: $120 an hour.
    laborRateCents: 9_000,
    wasteBp: 0,
    markupBp: 0,
    minimumCharge: 0,
    options: [],
    pricingBasis: "margin",
    marginBp: 2_500,
    rangeMode: "measured",
    contingencyBp: 0,
  };
}

export const LOCATIONS = "Location pages";
export const GALLERY = "Photo gallery";
export const FORMS = "Custom forms";
export const NEWSLETTER = "Newsletter";
export const CALENDAR = "Event calendar";
export const PORTAL = "Member portal";
export const DOCS = "Knowledge base";
export const FRANCHISE = "Many-location base";
export const BESPOKE = "One-of-a-kind tool";
export const LANGUAGES = "Languages";
export const CONNECTIONS = "Connected apps";
export const BASE = "Foundation: accounts, hosting, launch";

export const SOFTWARE_STUDIO_CATALOG: SampleCatalog = {
  supplier: "Harbor Lane Software",
  note: "Made-up numbers for tests.",
  supplies: [],
  products: [
    feature(LOCATIONS, {
      tiers: tiers([5, 9], [14, 30], [32, 80]),
      counts: [
        {
          key: "locations",
          label: "How many locations need a page?",
          help: null,
          noun: { one: "location", many: "locations" },
          mode: "per",
          hoursEach: null,
          free: 0,
          min: 1,
          max: 20,
          notSure: { low: 1, typical: 2, high: 4 },
        },
      ],
    }),
    feature(GALLERY, { tiers: tiers([2, 6], [7, 15], [18, 38]) }),
    feature(FORMS, {
      tiers: tiers([5, 11], [26, 70], [52, 124]),
      counts: [
        {
          key: "signatures",
          label: "Should forms take a signature?",
          help: null,
          noun: { one: "Signatures", many: "Signatures" },
          mode: "extra",
          hoursEach: band(10, 26),
          free: 0,
          min: 0,
          max: 1,
          notSure: { low: 0, typical: 1, high: 1 },
        },
      ],
    }),
    feature(NEWSLETTER, {
      tiers: tiers([3, 9], [9, 19], [18, 36]),
      counts: [
        {
          key: "print",
          label: "Should it have a printable edition?",
          help: null,
          noun: { one: "Printable edition", many: "Printable editions" },
          mode: "extra",
          hoursEach: band(2, 6),
          free: 0,
          min: 0,
          max: 1,
          notSure: null,
        },
      ],
    }),
    feature(CALENDAR, { tiers: tiers([3, 7], [10, 26], [28, 64]) }),
    feature(PORTAL, { tiers: tiers([7, 15], [18, 36], [36, 92]) }),
    feature(DOCS, { tiers: tiers([5, 13], [18, 46], [54, 136]) }),
    feature(FRANCHISE, { tiers: tiers([14, 26], [32, 76], [70, 150]), replacesBase: true }),
    feature(BESPOKE, {
      tiers: [{ key: "from_scratch", label: "From scratch: priced on the call", hours: "on_call" }],
      notSureTier: null,
    }),
    feature(LANGUAGES, {
      tiers: [],
      notSureTier: null,
      stage: "addon",
      counts: [
        {
          key: "languages",
          label: "How many languages should it speak?",
          help: null,
          noun: { one: "language", many: "languages" },
          mode: "extra",
          hoursEach: band(5, 11),
          free: 1,
          min: 1,
          max: 10,
          notSure: { low: 1, typical: 2, high: 3 },
        },
      ],
    }),
    feature(CONNECTIONS, {
      tiers: [],
      notSureTier: null,
      stage: "addon",
      counts: [
        {
          key: "connections",
          label: "How many other apps should it connect to?",
          help: null,
          noun: { one: "connection", many: "connections" },
          mode: "extra",
          hoursEach: band(9, 23),
          free: 2,
          min: 0,
          max: 20,
          notSure: { low: 2, typical: 3, high: 4 },
        },
      ],
    }),
    feature(BASE, {
      tiers: [{ key: "base", label: "Accounts, hosting, launch", hours: band(12, 36) }],
      notSureTier: null,
      stage: "base",
    }),
  ],
};

export const MINIMUM_LABEL = "Project minimum";
export const CARE_PLAN = "Care plan";

export const STARTER_PUBLIC =
  "Launch pack, {price} flat: the stock version of each feature you pick, with three revision rounds. Extras by change request. Upkeep: {upkeepTerm}.";
export const STARTER_QUOTE =
  "Launch pack: stock versions of the features above and three revision rounds. Extras by change request at {rate} an hour. Upkeep from {upkeepFloor} a month, {upkeepTerm}; the {warrantyDays}-day warranty comes first.";

/** The starter's two wordings, filled from `studioRules()`. */
export const STARTER_PUBLIC_FILLED =
  "Launch pack, $4,000 flat: the stock version of each feature you pick, with three revision rounds. Extras by change request. Upkeep: required for the first year if the final price is under $8,000.";
export const STARTER_QUOTE_FILLED =
  "Launch pack: stock versions of the features above and three revision rounds. Extras by change request at $120 an hour. Upkeep from $250 a month, required for the first year if the final price is under $8,000; the 30-day warranty comes first.";

export function studioRules(ids: CatalogIds = STUDIO_IDS): EstimateRulesWire {
  return {
    modifiers: [
      { id: "brand_styling", label: "Brand styling", question: "Should it be styled to your brand?", lowBp: 1000, pointBp: 2000, highBp: 3000, shownToCustomer: true, public: true },
      { id: "fast_track", label: "Fast track", question: "Do you need it in half the usual time?", lowBp: 4000, pointBp: 4000, highBp: 4000, shownToCustomer: true, public: true },
    ],
    baseProductId: ids.product(BASE),
    minimum: {
      amountCents: 400_000,
      label: MINIMUM_LABEL,
      starter: { tierKeys: ["stock"], allowsModifiers: false, publicWording: STARTER_PUBLIC, quoteWording: STARTER_QUOTE },
    },
    recurring: [
      {
        id: "care_plan",
        label: CARE_PLAN,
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
  };
}
