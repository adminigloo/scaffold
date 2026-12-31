import type { ChoiceField, PublicConfig, PublicEstimatePrice, PublicProduct, PublicQuote, StepperField } from "../types.js";
import { quote } from "./fakes.js";

/**
 * A MADE-UP SOFTWARE STUDIO (0.12, estimator 0.10), the widget's half of the
 * core's scenario fixture: Harbor Lane Software's public config, exactly as
 * the server's `customerFieldsFor` words it, and the estimates its
 * `calculate-estimate` answers with. No real business, client, owner, price
 * list or wording: a $120 hour, a $4,000 minimum, a care plan of 15% a year
 * with a $250 floor, required below $8,000. Its features, names and hours are
 * the core fixture's own (software-studio-book.ts).
 *
 * The prices are the server's, copied: the widget adds nothing up. Sample 1
 * is two features "stock" plus the foundation, lifted to the $4,000 minimum
 * (a starter, the care plan required); sample 2 is a bigger build beside a
 * one-of-a-kind tool priced on the call (so the price is for the parts
 * priced here), its care plan from $250 to $506 a month and not required.
 */

const TIER_LABEL = "How far should it go?";
export const STOCK = "Stock: switched on as built";
export const TAILORED = "Tailored: your labels, settings and roles";
export const EXTENDED = "Extended: new screens or logic";

function tierField(withNotSure = true): ChoiceField {
  return {
    key: "tier",
    kind: "choice",
    label: TIER_LABEL,
    help: null,
    required: true,
    presentation: "primary",
    choices: [
      { value: "stock", label: STOCK, sets: { tier: 0 } },
      { value: "tailored", label: TAILORED, sets: { tier: 1 } },
      { value: "extended", label: EXTENDED, sets: { tier: 2 } },
      ...(withNotSure ? [{ value: "not_sure", label: "Not sure", sets: { tier: -1 } }] : []),
    ],
  };
}

function feature(id: string, name: string, extra: Partial<PublicProduct> = {}): PublicProduct {
  return {
    id,
    name,
    category: "Features",
    description: `${name}, set up on your site.`,
    recipe: "software_feature",
    fields: [tierField()],
    quantity: null,
    isEstimatable: true,
    photo: { reading: false, tip: null },
    options: [],
    measurementMode: "unit",
    stage: "feature",
    ...extra,
  };
}

export const SIGNATURES: StepperField = {
  key: "signatures",
  kind: "stepper",
  label: "Should forms take a signature?",
  help: null,
  required: false,
  min: 0,
  max: 1,
  presentation: "primary",
  notSure: "Not sure",
};

export const LOCATION_COUNT: StepperField = {
  key: "locations",
  kind: "stepper",
  label: "How many locations need a page?",
  help: null,
  required: false,
  min: 1,
  max: 20,
  presentation: "primary",
  notSure: "Not sure",
};

export const LOCATIONS = feature("p-locations", "Location pages", { fields: [tierField(), LOCATION_COUNT] });
export const GALLERY = feature("p-gallery", "Photo gallery");
export const FORMS = feature("p-forms", "Custom forms", { fields: [tierField(), SIGNATURES] });
export const CALENDAR = feature("p-calendar", "Event calendar");
export const BESPOKE = feature("p-bespoke", "One-of-a-kind tool", {
  fields: [
    {
      key: "tier",
      kind: "choice",
      label: TIER_LABEL,
      help: null,
      required: true,
      presentation: "primary",
      choices: [{ value: "from_scratch", label: "From scratch: priced on the call", sets: { tier: 0 } }],
    },
  ],
});
export const CONNECTIONS = feature("p-connections", "Connected apps", {
  stage: "addon",
  fields: [
    {
      key: "connections",
      kind: "stepper",
      label: "How many other apps should it connect to?",
      help: null,
      required: true,
      min: 0,
      max: 20,
      presentation: "primary",
      notSure: "Not sure",
    },
  ],
});
export const BASE = feature("p-base", "Foundation: accounts, hosting, launch", {
  stage: "base",
  fields: [
    {
      key: "tier",
      kind: "choice",
      label: TIER_LABEL,
      help: null,
      required: true,
      presentation: "primary",
      choices: [{ value: "base", label: "Accounts, hosting, launch", sets: { tier: 0 } }],
    },
  ],
});

export const STUDIO: PublicConfig = {
  businessName: "Harbor Lane Software",
  contactEmail: "hello@harborlane.test",
  contactPhone: null,
  currency: "USD",
  locale: "en-US",
  timeZone: "America/Denver",
  brandColor: null,
  instantEstimatesEnabled: true,
  photos: { attach: false, reading: false, maxEdgePx: 768, maxBytes: 600_000, jpegQuality: 0.8 },
  emailsEnabled: true,
  minFillMs: 0,
  products: [LOCATIONS, GALLERY, FORMS, CALENDAR, BESPOKE, CONNECTIONS, BASE],
  logoUrl: null,
  estimate: {
    modifiers: [
      { id: "brand_styling", label: "Brand styling", question: "Should it be styled to your brand?" },
      { id: "fast_track", label: "Fast track", question: "Do you need it in half the usual time?" },
    ],
    askUseType: true,
    askCompanyBand: true,
  },
};

/** The same studio's products with no estimate rules: no `estimate` on its config. */
export const STUDIO_WITHOUT_RULES: PublicConfig = (() => {
  const { estimate: _rules, ...rest } = STUDIO;
  return rest;
})();

export const STARTER_WORDS =
  "Launch pack, $4,000 flat: the stock version of each feature you pick, with three revision rounds. Extras by change request. Upkeep: required for the first year if the final price is under $8,000.";
export const STARTER_QUOTE_WORDS =
  "Launch pack: stock versions of the features above and three revision rounds. Extras by change request at $120 an hour. Upkeep from $250 a month, required for the first year if the final price is under $8,000; the 30-day warranty comes first.";

/** Sample 1: the event calendar and the photo gallery stock (3–5–7 h, 2–4–6 h at $120), the foundation (12–24–36 h), lifted to the $4,000 minimum. */
export const SAMPLE_1: PublicEstimatePrice = {
  currency: "USD",
  lines: [
    { productId: "p-calendar", description: "Event calendar", low: 36_000, high: 84_000, single: false, quoteOnly: false, working: [STOCK], assumption: null },
    { productId: "p-gallery", description: "Photo gallery", low: 24_000, high: 72_000, single: false, quoteOnly: false, working: [STOCK], assumption: null },
    {
      productId: "p-base",
      description: "Foundation: accounts, hosting, launch",
      low: 144_000,
      high: 432_000,
      single: false,
      quoteOnly: false,
      working: ["Accounts, hosting, launch"],
      assumption: null,
    },
  ],
  adjustments: [],
  oneTime: { low: 400_000, high: 588_000, single: false },
  minimumLifted: true,
  recurring: [
    {
      label: "Care plan",
      monthlyLow: 25_000,
      monthlyHigh: 25_000,
      includedChangeHours: { low: 1, high: 1 },
      termMonths: 12,
      required: "yes",
      requiredBelowCents: 800_000,
    },
  ],
  monthly: { low: 25_000, high: 25_000 },
  yearly: { low: 300_000, high: 300_000 },
  working: ["Project minimum: $4,000 (it lifted this price)"],
  starter: STARTER_WORDS,
  licensedOnTheCall: false,
  reasons: ["The work depends on details agreed before it starts"],
  taxNote: null,
  onCall: "none",
  onCallNote: null,
};

/**
 * Sample 2: the event calendar extended (28–46–64 h), custom forms extended
 * with signatures (62–106–150 h), brand styling (10%–30% of those), three
 * connections (two included: 9–16–23 h), the foundation, and a one-of-a-kind
 * tool priced on the call. $14,400–$40,464 for the parts priced here; the
 * care plan 1.25% a month of that, $250 (the floor) to $505.80, worked out as
 * $506 (whole dollars, owner default A).
 */
export const SAMPLE_2: PublicEstimatePrice = {
  currency: "USD",
  lines: [
    { productId: "p-calendar", description: "Event calendar", low: 336_000, high: 768_000, single: false, quoteOnly: false, working: [EXTENDED], assumption: null },
    {
      productId: "p-forms",
      description: "Custom forms",
      low: 744_000,
      high: 1_800_000,
      single: false,
      quoteOnly: false,
      working: [EXTENDED, "Signatures"],
      assumption: null,
    },
    { productId: "p-bespoke", description: "One-of-a-kind tool", low: 0, high: 0, single: true, quoteOnly: true, working: ["Priced on the call"], assumption: null },
    {
      productId: "p-connections",
      description: "Connected apps",
      low: 108_000,
      high: 276_000,
      single: false,
      quoteOnly: false,
      working: ["3 connections (2 included)"],
      assumption: null,
    },
    {
      productId: "p-base",
      description: "Foundation: accounts, hosting, launch",
      low: 144_000,
      high: 432_000,
      single: false,
      quoteOnly: false,
      working: ["Accounts, hosting, launch"],
      assumption: null,
    },
  ],
  adjustments: [{ label: "Brand styling", low: 108_000, high: 770_400 }],
  oneTime: { low: 1_440_000, high: 4_046_400, single: false },
  minimumLifted: false,
  recurring: [
    {
      label: "Care plan",
      monthlyLow: 25_000,
      monthlyHigh: 50_600,
      includedChangeHours: { low: 1, high: 2 },
      termMonths: 12,
      required: "no",
      requiredBelowCents: 800_000,
    },
  ],
  monthly: { low: 25_000, high: 50_600 },
  yearly: { low: 300_000, high: 607_200 },
  working: [
    "Brand styling: 10%–30% of the feature work",
    "Care plan is worked out for the parts priced here; the part priced on the call adds to it.",
    "Licensing for software your customers pay for, or a copy of the source, is agreed on the call.",
  ],
  starter: null,
  licensedOnTheCall: true,
  reasons: ["The work depends on details agreed before it starts"],
  taxNote: null,
  onCall: "part",
  onCallNote: "One-of-a-kind tool is extra: it's priced on the call, on top of the price here.",
};

/** A one-of-a-kind tool priced on the call, alone: no one-time price, no minimum, no care plan amount. */
export const ALL_ON_CALL: PublicEstimatePrice = {
  currency: "USD",
  lines: [{ productId: "p-bespoke", description: "One-of-a-kind tool", low: 0, high: 0, single: true, quoteOnly: true, working: ["Priced on the call"], assumption: null }],
  adjustments: [],
  oneTime: { low: 0, high: 0, single: true },
  minimumLifted: false,
  recurring: [],
  monthly: { low: 0, high: 0 },
  yearly: { low: 0, high: 0 },
  working: ["Care plan follows the price agreed on the call."],
  starter: null,
  licensedOnTheCall: false,
  reasons: [],
  taxNote: null,
  onCall: "all",
  onCallNote: "One-of-a-kind tool is priced on the call, with the rest of the build, so there's no price here yet.",
};

/** A sent studio quote: the event calendar tailored, the brand styling shown, the foundation; the care plan below the total. */
export function studioQuote(extra: Partial<PublicQuote> = {}): PublicQuote {
  return quote({
    businessName: "Harbor Lane Software",
    contactEmail: "hello@harborlane.test",
    contactPhone: null,
    customerName: "Sam Rivera",
    jobAddress: null,
    message: null,
    footer: null,
    lines: [
      { description: "Event calendar", details: [TAILORED], quantity: 1, total: 216_000 },
      { description: "Brand styling", details: [], quantity: 1, total: 43_200, kind: "modifier" },
      { description: "Foundation: accounts, hosting, launch", details: ["Accounts, hosting, launch"], quantity: 1, total: 288_000 },
    ],
    subtotal: 547_200,
    discount: 0,
    taxRateBp: 0,
    taxAmount: 0,
    total: 547_200,
    recurring: [
      { label: "Care plan", monthly: 25_000, includedChangeHours: 1, termMonths: 12, required: "yes", units: null, unit: null },
      { label: "Client accounts", monthly: 2_700, includedChangeHours: null, termMonths: null, required: "no", units: 3, unit: { one: "account", many: "accounts" } },
    ],
    monthly: 27_700,
    starter: STARTER_QUOTE_WORDS,
    ...extra,
  });
}
