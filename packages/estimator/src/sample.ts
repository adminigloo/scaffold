import { and, eq, inArray, sql } from "drizzle-orm";
import { measurementModeFor, type RecipeKey } from "./recipes.js";
import {
  estimatorComponents,
  estimatorOptionValues,
  estimatorOptions,
  estimatorProductComponents,
  estimatorProducts,
  estimatorSettings,
} from "./schema.js";
import { parseEstimateRules } from "./estimate-rules.js";
import { DEFAULT_ESTIMATOR_SETTINGS, type EstimatorSettingsValues } from "./settings.js";
import { EstimatorInputError, type EstimatorDb, type SettingsRow } from "./types.js";

/**
 * The sample catalog (section 6.3 of the 0.3 contract): a wheelchair-ramp
 * company's price book, loaded ONLY when an owner clicks "Load a sample
 * catalog". Nothing else in the package ever creates products — 0.2's host
 * seeded a demo catalog the first time anyone opened the public page (ES-V1),
 * so a real business's customers were quoted from made-up prices.
 *
 * It shows the 0.3 way of pricing: real supply lines (ramp sections and
 * handrail per foot of ramp, posts every four feet, a landing per job and
 * per resting landing, the permit and delivery once), labor hours per foot
 * plus setup, waste on what is bought by the foot, and a markup — every price
 * marked "Sample price: change it to yours." Posts and platforms are bought
 * whole, so they round up (6 posts on a 21-ft ramp, not 5.25).
 *
 * LOADED OFF THE WEBSITE (review EST-R01). The products arrive with "Show on
 * your website" off: made-up prices must not reach a customer the moment the
 * owner clicks "Load the sample". The owner changes the prices to theirs and
 * turns each product on. (`showInEstimator: true` is for a test or a demo.)
 *
 * Tenancy 2a: it is now ONE of three — lawn care, cleaning and ramps
 * (`SAMPLE_CATALOGS`) — and the owner picks the one for their trade.
 */

export type SampleUnitType = "per_linear_ft" | "per_sqft" | "per_unit" | "flat";

export interface SampleSupply {
  key: string;
  name: string;
  unitType: SampleUnitType;
  /** Cents per supplier unit. */
  unitCost: number;
}

export interface SampleProduct {
  name: string;
  category: string;
  description: string;
  recipe: RecipeKey;
  recipeConfig: Record<string, unknown> | null;
  allowMultiple: boolean;
  isEstimatable: boolean;
  /** Supply key, thousandths, per. */
  supplies: Array<{ supply: string; quantityMilli: number; per: string }>;
  laborHoursPerUnitMilli: number;
  laborSetupHoursMilli: number;
  laborRateCents: number | null;
  wasteBp: number;
  markupBp: number;
  minimumCharge: number;
  options: Array<{ name: string; values: Array<{ label: string; priceModifier: number; isDefault: boolean }> }>;
  // 0.10, each optional (a 0.9 catalog reads as before): a margin-priced
  // product, and its range. Defaults: markup, 0 margin, measured, the
  // settings' contingency (a software feature: 0).
  pricingBasis?: "markup" | "margin";
  marginBp?: number;
  rangeMode?: "measured" | "percent";
  contingencyBp?: number | null;
}

export interface SampleCatalog {
  supplier: string;
  note: string;
  supplies: readonly SampleSupply[];
  products: readonly SampleProduct[];
}

export const SAMPLE_CATALOG: Readonly<SampleCatalog> = Object.freeze({
  supplier: "Your supplier",
  note: "Sample price: change it to yours.",
  supplies: [
    { key: "section", name: "Aluminum ramp section", unitType: "per_linear_ft", unitCost: 9_500 },
    { key: "handrail", name: "Handrail", unitType: "per_linear_ft", unitCost: 1_800 },
    { key: "post", name: "Support post & footing", unitType: "per_unit", unitCost: 4_200 },
    { key: "topLanding", name: "Top landing platform (5 × 5 ft)", unitType: "per_unit", unitCost: 64_000 },
    { key: "restingLanding", name: "Resting landing platform (5 × 5 ft)", unitType: "per_unit", unitCost: 64_000 },
    { key: "permit", name: "Permit & inspection", unitType: "flat", unitCost: 15_000 },
    { key: "delivery", name: "Delivery", unitType: "flat", unitCost: 8_500 },
    { key: "threshold", name: "Rubber threshold ramp", unitType: "per_unit", unitCost: 3_800 },
    { key: "concrete", name: "Concrete, placed", unitType: "per_sqft", unitCost: 650 },
    { key: "forms", name: "Forms & rebar", unitType: "per_sqft", unitCost: 175 },
  ],
  products: [
    {
      name: "Modular aluminum ramp",
      category: "Ramps",
      description: "An ADA-sloped aluminum ramp with handrails both sides, a top landing, permit and delivery.",
      recipe: "ramp_over_steps",
      recipeConfig: null,
      allowMultiple: false,
      isEstimatable: true,
      supplies: [
        { supply: "section", quantityMilli: 1000, per: "rampFt" },
        { supply: "handrail", quantityMilli: 2000, per: "rampFt" },
        { supply: "post", quantityMilli: 250, per: "rampFt" },
        { supply: "topLanding", quantityMilli: 1000, per: "job" },
        { supply: "restingLanding", quantityMilli: 1000, per: "landings" },
        { supply: "permit", quantityMilli: 1000, per: "job" },
        { supply: "delivery", quantityMilli: 1000, per: "job" },
      ],
      laborHoursPerUnitMilli: 350,
      laborSetupHoursMilli: 2000,
      laborRateCents: 6_500,
      wasteBp: 500,
      markupBp: 4_000,
      minimumCharge: 150_000,
      options: [
        {
          name: "Surface",
          values: [
            { label: "Standard grit", priceModifier: 0, isDefault: true },
            { label: "Heavy-duty grit", priceModifier: 12_000, isDefault: false },
          ],
        },
        {
          name: "Layout",
          values: [
            { label: "Straight run", priceModifier: 0, isDefault: true },
            { label: "One switchback", priceModifier: 45_000, isDefault: false },
          ],
        },
      ],
    },
    {
      name: "Threshold ramp",
      category: "Ramps",
      description: "A rubber ramp for a doorway sill or one low step.",
      recipe: "count",
      recipeConfig: { countLabel: "How many doorways need one?", noun: { one: "doorway", many: "doorways" }, maxCount: 10 },
      allowMultiple: false,
      isEstimatable: true,
      supplies: [{ supply: "threshold", quantityMilli: 1000, per: "item" }],
      laborHoursPerUnitMilli: 500,
      laborSetupHoursMilli: 1000,
      laborRateCents: 6_500,
      wasteBp: 0,
      markupBp: 6_000,
      minimumCharge: 15_000,
      options: [],
    },
    {
      name: "Concrete landing pad",
      category: "Concrete",
      description: "A poured pad at the bottom of a ramp or by a door.",
      recipe: "area",
      recipeConfig: {
        unit: "ft",
        presets: [
          { label: "4 × 4 ft", width: 4, length: 4 },
          { label: "5 × 5 ft", width: 5, length: 5 },
          { label: "6 × 8 ft", width: 6, length: 8 },
        ],
      },
      allowMultiple: false,
      isEstimatable: true,
      supplies: [
        { supply: "concrete", quantityMilli: 1000, per: "sqFt" },
        { supply: "forms", quantityMilli: 1000, per: "sqFt" },
      ],
      laborHoursPerUnitMilli: 80,
      laborSetupHoursMilli: 2000,
      laborRateCents: 6_500,
      wasteBp: 800,
      markupBp: 3_500,
      minimumCharge: 60_000,
      options: [],
    },
    {
      name: "Handrail only",
      category: "Ramps",
      description: "Handrail added to existing steps.",
      recipe: "linear",
      recipeConfig: { lengthLabel: "How many feet of handrail?", resultNoun: { one: "rail", many: "rails" } },
      allowMultiple: false,
      isEstimatable: true,
      supplies: [
        { supply: "handrail", quantityMilli: 1000, per: "linearFt" },
        { supply: "post", quantityMilli: 250, per: "linearFt" },
      ],
      laborHoursPerUnitMilli: 200,
      laborSetupHoursMilli: 1000,
      laborRateCents: 6_500,
      wasteBp: 500,
      markupBp: 4_000,
      minimumCharge: 35_000,
      options: [],
    },
    {
      name: "Something else",
      category: "Ramps",
      description: "Platform lifts, multi-level access or anything unusual: we'll call to talk it through.",
      recipe: "count",
      recipeConfig: null,
      allowMultiple: false,
      isEstimatable: false,
      supplies: [],
      laborHoursPerUnitMilli: 0,
      laborSetupHoursMilli: 0,
      laborRateCents: null,
      wasteBp: 0,
      markupBp: 0,
      minimumCharge: 0,
      options: [],
    },
  ],
}) as SampleCatalog;

/**
 * The trades a sample price book is offered for (Tenancy 2a review
 * T2A-BO-10). The 0.3 sample was a wheelchair-ramp company's, which a lawn
 * or cleaning business read as "this isn't for my kind of business" — and
 * the two-company scenario's lawn company ended up "selling" a threshold
 * ramp. The owner now picks the trade the sample is for.
 */
export type SampleTrade = "lawn" | "cleaning" | "ramps";
export const SAMPLE_TRADES: readonly SampleTrade[] = Object.freeze(["lawn", "cleaning", "ramps"]);

const SAMPLE_NOTE = "Sample price: change it to yours.";

/** A lawn and landscape company's: mowing by the visit, aeration by yard size, mulch by the square foot, edging by the foot. */
const LAWN_SAMPLE: SampleCatalog = {
  supplier: "Your supplier",
  note: SAMPLE_NOTE,
  supplies: [
    { key: "fuel", name: "Fuel and equipment wear, per visit", unitType: "per_unit", unitCost: 400 },
    { key: "seed", name: "Grass seed", unitType: "per_sqft", unitCost: 4 },
    { key: "fertilizer", name: "Starter fertilizer", unitType: "per_sqft", unitCost: 2 },
    { key: "mulch", name: "Mulch, delivered (3 in deep)", unitType: "per_sqft", unitCost: 90 },
    { key: "fabric", name: "Weed barrier fabric", unitType: "per_sqft", unitCost: 15 },
    { key: "edging", name: "Steel landscape edging", unitType: "per_linear_ft", unitCost: 350 },
    { key: "stake", name: "Edging stake", unitType: "per_unit", unitCost: 150 },
    { key: "disposal", name: "Green waste disposal", unitType: "flat", unitCost: 3_500 },
  ],
  products: [
    {
      name: "Lawn mowing",
      category: "Lawn",
      description: "Mow, trim and edge, and blow the clippings off hard surfaces. Priced per visit by yard size.",
      recipe: "count",
      recipeConfig: { countLabel: "How many visits?", noun: { one: "visit", many: "visits" }, maxCount: 52 },
      allowMultiple: false,
      isEstimatable: true,
      supplies: [{ supply: "fuel", quantityMilli: 1000, per: "item" }],
      laborHoursPerUnitMilli: 750,
      laborSetupHoursMilli: 0,
      laborRateCents: 5_500,
      wasteBp: 0,
      markupBp: 3_000,
      minimumCharge: 4_500,
      options: [
        {
          name: "Yard size",
          values: [
            { label: "Small (up to 1/4 acre)", priceModifier: 0, isDefault: true },
            { label: "Medium (1/4 to 1/2 acre)", priceModifier: 2_500, isDefault: false },
            { label: "Large (1/2 to 1 acre)", priceModifier: 5_500, isDefault: false },
          ],
        },
      ],
    },
    {
      name: "Aeration and overseeding",
      category: "Lawn",
      description: "Core aeration, then seed and starter fertilizer over the whole lawn.",
      recipe: "area",
      recipeConfig: {
        unit: "ft",
        presets: [
          { label: "Small yard (50 × 50 ft)", width: 50, length: 50 },
          { label: "Medium yard (50 × 100 ft)", width: 50, length: 100 },
          { label: "Large yard (100 × 100 ft)", width: 100, length: 100 },
        ],
      },
      allowMultiple: false,
      isEstimatable: true,
      supplies: [
        { supply: "seed", quantityMilli: 1000, per: "sqFt" },
        { supply: "fertilizer", quantityMilli: 1000, per: "sqFt" },
      ],
      laborHoursPerUnitMilli: 0,
      laborSetupHoursMilli: 1_500,
      laborRateCents: 5_500,
      wasteBp: 500,
      markupBp: 4_000,
      minimumCharge: 9_500,
      options: [],
    },
    {
      name: "Mulch installation",
      category: "Beds",
      description: "Weed barrier and fresh mulch in your beds, old debris hauled away.",
      recipe: "area",
      recipeConfig: {
        unit: "ft",
        presets: [
          { label: "One bed (10 × 4 ft)", width: 10, length: 4 },
          { label: "Front beds (30 × 4 ft)", width: 30, length: 4 },
          { label: "Whole yard (60 × 5 ft)", width: 60, length: 5 },
        ],
      },
      allowMultiple: false,
      isEstimatable: true,
      supplies: [
        { supply: "mulch", quantityMilli: 1000, per: "sqFt" },
        { supply: "fabric", quantityMilli: 1000, per: "sqFt" },
        { supply: "disposal", quantityMilli: 1000, per: "job" },
      ],
      laborHoursPerUnitMilli: 15,
      laborSetupHoursMilli: 500,
      laborRateCents: 5_500,
      wasteBp: 1_000,
      markupBp: 3_500,
      minimumCharge: 15_000,
      options: [],
    },
    {
      name: "Bed edging",
      category: "Beds",
      description: "Steel edging set along your bed lines, staked every three feet.",
      recipe: "linear",
      recipeConfig: { lengthLabel: "How many feet of edging?", resultNoun: { one: "edge", many: "edges" } },
      allowMultiple: false,
      isEstimatable: true,
      supplies: [
        { supply: "edging", quantityMilli: 1000, per: "linearFt" },
        { supply: "stake", quantityMilli: 333, per: "linearFt" },
      ],
      laborHoursPerUnitMilli: 60,
      laborSetupHoursMilli: 500,
      laborRateCents: 5_500,
      wasteBp: 500,
      markupBp: 4_000,
      minimumCharge: 20_000,
      options: [],
    },
    {
      name: "Something else",
      category: "Lawn",
      description: "Tree work, drainage, a full redesign or anything unusual: we'll call to talk it through.",
      recipe: "count",
      recipeConfig: null,
      allowMultiple: false,
      isEstimatable: false,
      supplies: [],
      laborHoursPerUnitMilli: 0,
      laborSetupHoursMilli: 0,
      laborRateCents: null,
      wasteBp: 0,
      markupBp: 0,
      minimumCharge: 0,
      options: [],
    },
  ],
};

/** A home cleaning company's: regular cleans by home size, deep cleans by the square foot, windows and carpets by the count. */
const CLEANING_SAMPLE: SampleCatalog = {
  supplier: "Your supplier",
  note: SAMPLE_NOTE,
  supplies: [
    { key: "kit", name: "Cleaning supplies, per visit", unitType: "per_unit", unitCost: 800 },
    { key: "deepSupplies", name: "Deep-clean supplies", unitType: "per_sqft", unitCost: 2 },
    { key: "windowSupplies", name: "Window cleaning supplies, per window", unitType: "per_unit", unitCost: 50 },
    { key: "carpetSolution", name: "Carpet cleaning solution, per room", unitType: "per_unit", unitCost: 300 },
    { key: "trip", name: "Trip charge", unitType: "flat", unitCost: 1_500 },
  ],
  products: [
    {
      name: "Standard home cleaning",
      category: "Cleaning",
      description: "Kitchens, bathrooms, dusting, floors and tidying. Priced per visit by home size.",
      recipe: "count",
      recipeConfig: { countLabel: "How many visits?", noun: { one: "visit", many: "visits" }, maxCount: 52 },
      allowMultiple: false,
      isEstimatable: true,
      supplies: [{ supply: "kit", quantityMilli: 1000, per: "item" }],
      laborHoursPerUnitMilli: 2_500,
      laborSetupHoursMilli: 0,
      laborRateCents: 4_000,
      wasteBp: 0,
      markupBp: 3_000,
      minimumCharge: 11_000,
      options: [
        {
          name: "Home size",
          values: [
            { label: "1 to 2 bedrooms", priceModifier: 0, isDefault: true },
            { label: "3 bedrooms", priceModifier: 4_000, isDefault: false },
            { label: "4 or more bedrooms", priceModifier: 8_500, isDefault: false },
          ],
        },
      ],
    },
    {
      name: "Deep cleaning",
      category: "Cleaning",
      description: "Top-to-bottom: inside cabinets and appliances, baseboards, vents and grout.",
      recipe: "area",
      recipeConfig: {
        unit: "ft",
        presets: [
          { label: "Apartment (about 800 sq ft)", width: 20, length: 40 },
          { label: "House (about 1,800 sq ft)", width: 30, length: 60 },
          { label: "Large house (about 3,000 sq ft)", width: 50, length: 60 },
        ],
      },
      allowMultiple: false,
      isEstimatable: true,
      supplies: [
        { supply: "deepSupplies", quantityMilli: 1000, per: "sqFt" },
        { supply: "trip", quantityMilli: 1000, per: "job" },
      ],
      laborHoursPerUnitMilli: 3,
      laborSetupHoursMilli: 500,
      laborRateCents: 4_000,
      wasteBp: 0,
      markupBp: 3_500,
      minimumCharge: 25_000,
      options: [],
    },
    {
      name: "Window cleaning",
      category: "Windows",
      description: "Inside and out, screens and sills wiped.",
      recipe: "count",
      recipeConfig: { countLabel: "How many windows?", noun: { one: "window", many: "windows" }, maxCount: 100 },
      allowMultiple: false,
      isEstimatable: true,
      supplies: [
        { supply: "windowSupplies", quantityMilli: 1000, per: "item" },
        { supply: "trip", quantityMilli: 1000, per: "job" },
      ],
      laborHoursPerUnitMilli: 150,
      laborSetupHoursMilli: 250,
      laborRateCents: 4_000,
      wasteBp: 0,
      markupBp: 4_000,
      minimumCharge: 9_000,
      options: [],
    },
    {
      name: "Carpet cleaning",
      category: "Carpets",
      description: "Hot-water extraction, priced by the room.",
      recipe: "count",
      recipeConfig: { countLabel: "How many rooms?", noun: { one: "room", many: "rooms" }, maxCount: 20 },
      allowMultiple: false,
      isEstimatable: true,
      supplies: [
        { supply: "carpetSolution", quantityMilli: 1000, per: "item" },
        { supply: "trip", quantityMilli: 1000, per: "job" },
      ],
      laborHoursPerUnitMilli: 500,
      laborSetupHoursMilli: 500,
      laborRateCents: 4_000,
      wasteBp: 0,
      markupBp: 4_000,
      minimumCharge: 12_000,
      options: [],
    },
    {
      name: "Something else",
      category: "Cleaning",
      description: "Move-out, post-construction or anything unusual: we'll call to talk it through.",
      recipe: "count",
      recipeConfig: null,
      allowMultiple: false,
      isEstimatable: false,
      supplies: [],
      laborHoursPerUnitMilli: 0,
      laborSetupHoursMilli: 0,
      laborRateCents: null,
      wasteBp: 0,
      markupBp: 0,
      minimumCharge: 0,
      options: [],
    },
  ],
};

/** A catalog product's contingency: its own, else null (the settings'), but 0 for a software feature (0.10). */
function sampleContingency(product: Pick<SampleProduct, "recipe" | "contingencyBp">): number | null {
  if (product.contingencyBp !== undefined) return product.contingencyBp;
  return product.recipe === "software_feature" ? 0 : null;
}

/** Every trade's sample price book. `SAMPLE_CATALOG` (the ramps one) stays for 0.3 callers. */
export const SAMPLE_CATALOGS: Readonly<Record<SampleTrade, Readonly<SampleCatalog>>> = Object.freeze({
  lawn: Object.freeze(LAWN_SAMPLE),
  cleaning: Object.freeze(CLEANING_SAMPLE),
  ramps: SAMPLE_CATALOG,
});

/**
 * Load the sample catalog into this tenant's price book, once. In ONE
 * transaction under `pg_advisory_xact_lock(hashtext('estimator-sample:' ||
 * tenant))`, so two clicks can't load it twice: refused
 * `sample_already_loaded` when `sample_loaded_at` is set; otherwise the
 * supplies, products (OFF the website until the owner turns each on),
 * attachments and options, and `sample_loaded_at` — inserting the settings row
 * if there is none, every other field at its default and `saved_at` left
 * null, so the admin still asks for the business's details.
 *
 * `trade` picks whose sample (Tenancy 2a review T2A-BO-10); default "ramps",
 * 0.3's catalog, for callers that name none.
 */
export async function loadSampleCatalog(
  db: EstimatorDb,
  tenantId: string,
  options: { now?: Date; showInEstimator?: boolean; trade?: SampleTrade } = {},
): Promise<{ products: number; supplies: number }> {
  const now = options.now ?? new Date();
  const showInEstimator = options.showInEstimator === true;
  // An unknown trade (plain JS) gets 0.3's ramps sample; the admin route refuses one first.
  const catalog = SAMPLE_CATALOGS[options.trade ?? "ramps"] ?? SAMPLE_CATALOG;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`estimator-sample:${tenantId}`}))`);
    const [settings] = (await tx
      .select()
      .from(estimatorSettings)
      .where(eq(estimatorSettings.tenantId, tenantId))
      .limit(1)) as SettingsRow[];
    if (settings?.sampleLoadedAt) {
      throw new EstimatorInputError("sample_already_loaded", "The sample catalog is already in your price book.");
    }

    const supplyIds = new Map<string, string>();
    for (const supply of catalog.supplies) {
      const [row] = (await tx
        .insert(estimatorComponents)
        .values({
          tenantId,
          name: supply.name,
          unitType: supply.unitType,
          unitCost: supply.unitCost,
          supplier: catalog.supplier,
          sku: null,
          note: catalog.note,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: estimatorComponents.id })) as Array<{ id: string }>;
      supplyIds.set(supply.key, (row as { id: string }).id);
    }

    for (const [index, product] of catalog.products.entries()) {
      const [row] = (await tx
        .insert(estimatorProducts)
        .values({
          tenantId,
          name: product.name,
          category: product.category,
          description: product.description,
          recipe: product.recipe,
          recipeConfig: product.recipeConfig,
          measurementMode: measurementModeFor(product.recipe),
          allowMultiple: product.allowMultiple,
          maxQuantity: 10,
          laborHoursPerUnitMilli: product.laborHoursPerUnitMilli,
          laborSetupHoursMilli: product.laborSetupHoursMilli,
          laborRateCents: product.laborRateCents,
          wasteBp: product.wasteBp,
          pricingBasis: product.pricingBasis ?? "markup",
          markupBp: product.markupBp,
          ...(product.marginBp !== undefined ? { marginBp: product.marginBp } : {}),
          minimumCharge: product.minimumCharge,
          rangeMode: product.rangeMode ?? "measured",
          contingencyBp: sampleContingency(product),
          showInEstimator,
          isEstimatable: product.isEstimatable,
          sortOrder: index * 10,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: estimatorProducts.id })) as Array<{ id: string }>;
      const productId = (row as { id: string }).id;
      for (const [order, use] of product.supplies.entries()) {
        const supply = catalog.supplies.find((s) => s.key === use.supply);
        await tx.insert(estimatorProductComponents).values({
          productId,
          componentId: supplyIds.get(use.supply) as string,
          quantityMilli: use.quantityMilli,
          per: use.per,
          roundUp: supply?.unitType === "per_unit",
          sortOrder: order * 10,
        });
      }
      for (const [order, option] of product.options.entries()) {
        const [optionRow] = (await tx
          .insert(estimatorOptions)
          .values({ productId, name: option.name, sortOrder: order * 10 })
          .returning({ id: estimatorOptions.id })) as Array<{ id: string }>;
        await tx.insert(estimatorOptionValues).values(
          option.values.map((value, valueOrder) => ({
            optionId: (optionRow as { id: string }).id,
            label: value.label,
            priceModifier: value.priceModifier,
            isDefault: value.isDefault,
            sortOrder: valueOrder * 10,
          })),
        );
      }
    }

    await tx
      .insert(estimatorSettings)
      // A new row is off whatever the column default is (0.9); an existing row keeps its value.
      .values({ tenantId, instantEstimatesEnabled: DEFAULT_ESTIMATOR_SETTINGS.instantEstimatesEnabled, sampleLoadedAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: estimatorSettings.tenantId, set: { sampleLoadedAt: now, updatedAt: now } });

    return { products: catalog.products.length, supplies: catalog.supplies.length };
  });
}

// -----------------------------------------------------------------------------
// A catalog under ids that never change (0.8)
// -----------------------------------------------------------------------------

/** "Stairs, no railing" → "stairs-no-railing": the stable part of a row's id. */
export function catalogSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Every row's id, from a prefix and the row's own name (`catalogIds`). */
export interface CatalogIds {
  supply(key: string): string;
  product(name: string): string;
  productSupply(productId: string, key: string): string;
  option(productId: string, name: string): string;
  optionValue(optionId: string, label: string): string;
}

/**
 * Deterministic ids for a catalog's rows: `{prefix}_supply_{key}`,
 * `{prefix}_product_{name}`, `{product}_uses_{key}`, `{product}_option_{name}`
 * and `{option}_{label}`, each name slugged (`catalogSlug`). The same on every
 * load, so a visitor mid-estimate never loses their product when a sample
 * business is reloaded, and a page can name a product before the database
 * has it (`publicConfigFromCatalog`). Ids are global primary keys: give each
 * tenant its own prefix. From adminigloo-studio's `demoIds`.
 */
export function catalogIds(prefix: string): CatalogIds {
  const base = prefix.trim();
  if (base === "") throw new Error("catalogIds needs a prefix (one per tenant: ids are unique across the whole table)");
  return Object.freeze({
    supply: (key: string) => `${base}_supply_${catalogSlug(key)}`,
    product: (name: string) => `${base}_product_${catalogSlug(name)}`,
    productSupply: (productId: string, key: string) => `${productId}_uses_${catalogSlug(key)}`,
    option: (productId: string, name: string) => `${productId}_option_${catalogSlug(name)}`,
    optionValue: (optionId: string, label: string) => `${optionId}_${catalogSlug(label)}`,
  });
}

export interface LoadCatalogOptions {
  /** The ids to write the rows under (`catalogIds(prefix)`). */
  ids: CatalogIds;
  /**
   * Delete the tenant's whole price book first (products, their supplies and
   * options, and supplies), so a row taken out of the catalog goes. FOR A
   * SAMPLE OR DEMO TENANT: a real business's rows are deactivated, never
   * deleted, because its estimates' lines point at them. Default false: add,
   * refused `sample_already_loaded` when one of these products is already there.
   */
  replace?: boolean;
  /** Put the products on the website at once. Default false (EST-R01: made-up prices wait for the owner). */
  showInEstimator?: boolean;
  /** Stamped as the settings' `sample_loaded_at`, so a later load can tell an old catalog from this one. Default `now`. */
  version?: Date;
  /**
   * Save these settings with it (`saved_at` set, so the estimator is open
   * once it has a business name). Without them the settings row only gets
   * `sample_loaded_at`, as `loadSampleCatalog` leaves it.
   */
  settings?: Partial<EstimatorSettingsValues>;
  /** The most of one product a customer may ask for. Default 10. */
  maxQuantity?: number;
  now?: Date;
  /**
   * 0.10: the business's estimate rules, saved with it (checked as
   * `updateEstimateRules` checks them). `baseProductId` may name one of this
   * catalog's products by its id (`ids.product(name)`). Absent: the rules are
   * left as they are.
   */
  estimateRules?: unknown;
}

/**
 * Write a catalog into one tenant's price book under fixed ids, in ONE
 * transaction under the same advisory lock as `loadSampleCatalog`
 * (`estimator-sample:{tenant}`). Nothing outside the tenant is read or
 * written. Two names in the catalog that slug the same are refused before
 * anything is written. Generalized from adminigloo-studio's `loadDemoTrade`.
 */
export async function loadCatalog(
  db: EstimatorDb,
  tenantId: string,
  catalog: SampleCatalog,
  options: LoadCatalogOptions,
): Promise<{ products: number; supplies: number }> {
  const now = options.now ?? new Date();
  const version = options.version ?? now;
  const ids = options.ids;
  const maxQuantity = Math.max(1, Math.min(1000, Math.trunc(options.maxQuantity ?? 10)));

  // Every id once, before any write: two names that slug alike would collide.
  const planned = new Set<string>();
  const plan = (id: string, what: string) => {
    if (planned.has(id)) throw new Error(`loadCatalog: two rows would share the id "${id}" (${what}); rename one`);
    planned.add(id);
  };
  for (const supply of catalog.supplies) plan(ids.supply(supply.key), `supply "${supply.key}"`);
  for (const product of catalog.products) {
    const productId = ids.product(product.name);
    plan(productId, `product "${product.name}"`);
    for (const use of product.supplies) {
      if (!catalog.supplies.some((s) => s.key === use.supply)) throw new Error(`loadCatalog: "${product.name}" uses an unknown supply "${use.supply}"`);
      plan(ids.productSupply(productId, use.supply), `"${product.name}" uses "${use.supply}"`);
    }
    for (const option of product.options) {
      const optionId = ids.option(productId, option.name);
      plan(optionId, `option "${option.name}"`);
      for (const value of option.values) plan(ids.optionValue(optionId, value.label), `"${option.name}: ${value.label}"`);
    }
  }

  // Checked before anything is written (0.10).
  const estimateRules = options.estimateRules !== undefined ? (parseEstimateRules(options.estimateRules) as unknown as Record<string, unknown>) : undefined;

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`estimator-sample:${tenantId}`}))`);
    const productIds = catalog.products.map((product) => ids.product(product.name));

    if (options.replace) {
      // The old price book, children first.
      const old = (await tx.select({ id: estimatorProducts.id }).from(estimatorProducts).where(eq(estimatorProducts.tenantId, tenantId))) as Array<{
        id: string;
      }>;
      const oldIds = old.map((row) => row.id);
      if (oldIds.length > 0) {
        const oldOptions = (await tx.select({ id: estimatorOptions.id }).from(estimatorOptions).where(inArray(estimatorOptions.productId, oldIds))) as Array<{
          id: string;
        }>;
        if (oldOptions.length > 0) {
          await tx.delete(estimatorOptionValues).where(
            inArray(
              estimatorOptionValues.optionId,
              oldOptions.map((row) => row.id),
            ),
          );
          await tx.delete(estimatorOptions).where(inArray(estimatorOptions.productId, oldIds));
        }
        await tx.delete(estimatorProductComponents).where(inArray(estimatorProductComponents.productId, oldIds));
        await tx.delete(estimatorProducts).where(eq(estimatorProducts.tenantId, tenantId));
      }
      await tx.delete(estimatorComponents).where(eq(estimatorComponents.tenantId, tenantId));
    } else if (productIds.length > 0) {
      const [already] = (await tx
        .select({ id: estimatorProducts.id })
        .from(estimatorProducts)
        .where(and(eq(estimatorProducts.tenantId, tenantId), inArray(estimatorProducts.id, productIds)))
        .limit(1)) as Array<{ id: string }>;
      if (already) throw new EstimatorInputError("sample_already_loaded", "This catalog is already in your price book.");
    }

    for (const supply of catalog.supplies) {
      await tx.insert(estimatorComponents).values({
        id: ids.supply(supply.key),
        tenantId,
        name: supply.name,
        unitType: supply.unitType,
        unitCost: supply.unitCost,
        supplier: catalog.supplier,
        sku: null,
        note: catalog.note,
        createdAt: now,
        updatedAt: now,
      });
    }

    for (const [index, product] of catalog.products.entries()) {
      const productId = ids.product(product.name);
      await tx.insert(estimatorProducts).values({
        id: productId,
        tenantId,
        name: product.name,
        category: product.category,
        description: product.description,
        recipe: product.recipe,
        recipeConfig: product.recipeConfig,
        measurementMode: measurementModeFor(product.recipe),
        allowMultiple: product.allowMultiple,
        maxQuantity,
        laborHoursPerUnitMilli: product.laborHoursPerUnitMilli,
        laborSetupHoursMilli: product.laborSetupHoursMilli,
        laborRateCents: product.laborRateCents,
        wasteBp: product.wasteBp,
        pricingBasis: product.pricingBasis ?? "markup",
        markupBp: product.markupBp,
        ...(product.marginBp !== undefined ? { marginBp: product.marginBp } : {}),
        minimumCharge: product.minimumCharge,
        rangeMode: product.rangeMode ?? "measured",
        contingencyBp: sampleContingency(product),
        showInEstimator: options.showInEstimator === true,
        isEstimatable: product.isEstimatable,
        sortOrder: index * 10,
        createdAt: now,
        updatedAt: now,
      });
      for (const [order, use] of product.supplies.entries()) {
        const supply = catalog.supplies.find((s) => s.key === use.supply);
        await tx.insert(estimatorProductComponents).values({
          id: ids.productSupply(productId, use.supply),
          productId,
          componentId: ids.supply(use.supply),
          quantityMilli: use.quantityMilli,
          per: use.per,
          // Bought whole, as `loadSampleCatalog` decides it.
          roundUp: supply?.unitType === "per_unit",
          sortOrder: order * 10,
        });
      }
      for (const [order, option] of product.options.entries()) {
        const optionId = ids.option(productId, option.name);
        await tx.insert(estimatorOptions).values({ id: optionId, productId, name: option.name, sortOrder: order * 10 });
        if (option.values.length === 0) continue;
        await tx.insert(estimatorOptionValues).values(
          option.values.map((value, valueOrder) => ({
            id: ids.optionValue(optionId, value.label),
            optionId,
            label: value.label,
            priceModifier: value.priceModifier,
            isDefault: value.isDefault,
            sortOrder: valueOrder * 10,
          })),
        );
      }
    }

    const stamp = {
      ...(options.settings
        ? { ...options.settings, sampleLoadedAt: version, savedAt: now, updatedAt: now }
        : { sampleLoadedAt: version, updatedAt: now }),
      ...(estimateRules !== undefined ? { estimateRules } : {}),
    };
    await tx
      .insert(estimatorSettings)
      // A new row is off unless `settings` names it (0.9); an existing row keeps its value.
      .values({ tenantId, instantEstimatesEnabled: DEFAULT_ESTIMATOR_SETTINGS.instantEstimatesEnabled, ...stamp })
      .onConflictDoUpdate({ target: estimatorSettings.tenantId, set: stamp });

    return { products: catalog.products.length, supplies: catalog.supplies.length };
  });
}
