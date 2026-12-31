import { listProducts, publicOptionsFor, recipeOf } from "./catalog.js";
import { resolveEstimatorSettings, type EstimatorAdmission, type EstimatorCompany } from "./company.js";
import { PHOTO_LIMITS } from "./image.js";
import { publicEstimateQuestions, type EstimateRules } from "./estimate-rules.js";
import { customerFieldsFor, measurementModeFor, quantityQuestion, recipeReadsPhotos } from "./recipes.js";
import type { CatalogIds, SampleCatalog, SampleProduct } from "./sample.js";
import {
  DEFAULT_ESTIMATOR_SETTINGS,
  isValidCurrency,
  isValidLocale,
  isValidTimeZone,
  publicEstimatesOpen,
  type EstimatorSettings,
  type EstimatorSettingsValues,
} from "./settings.js";
import type { EstimatorDb, ProductRow } from "./types.js";
import type { CountRecipeConfig, PublicConfig, PublicProduct, PublicProductOption, RampRecipeConfig, SoftwareFeatureRecipeConfig } from "./wire.js";

/**
 * THE PUBLIC CONFIG, AS A PURE FUNCTION (0.8). `GET {base}/v1/config` — the
 * business, its photo rules and every product with its questions and
 * options — is `buildPublicConfig` of the settings and the products, and the
 * handler only reads them. So a page can draw the estimator READY in its
 * first HTML instead of a loading card that waits on a cold function and
 * database:
 *
 *   - `publicConfigFor(db, tenantId, options)` reads what the handler reads
 *     (a server component, at request time);
 *   - `publicConfigFromCatalog(catalog, settings, options)` builds it with no
 *     database at all, from a catalog `loadCatalog` writes (a demo or a
 *     sample business, at build time). The tests hold it equal to the
 *     handler's own answer for every sample trade, photo reading on and off.
 *
 * Generalized from adminigloo-studio's `demoPublicConfig`.
 */

/** What the deployment has connected, which the settings alone can't say. */
export interface PublicConfigWiring {
  /** A photo store is connected (the handler's `photoStore`): photos can be kept. Default false. */
  attach?: boolean;
  /** A takeoff model is connected (the handler's `takeoff`): photos can be read. Default false. */
  reading?: boolean;
  /** Does this deployment email customers (the handler's `emailsEnabled`)? Default false. */
  emailsEnabled?: boolean;
  /** The lead form's fill-time floor in ms (the handler's `minFillMs`). Default 2000. */
  minFillMs?: number;
}

/** The settings the config reads. */
export type PublicConfigSettings = Pick<
  EstimatorSettings,
  | "saved"
  | "businessName"
  | "contactEmail"
  | "contactPhone"
  | "currency"
  | "locale"
  | "timeZone"
  | "brandColor"
  | "instantEstimatesEnabled"
  | "photosEnabled"
  | "aiDailyBudgetCents"
  | "aiPerRequesterDaily"
> & {
  logoUrl?: string | null;
  /** 0.10: the business's estimate rules. Absent or null: none, and the config has no `estimate`. */
  estimateRules?: EstimateRules | null;
};

/** The product fields the config reads (an `estimator_products` row has them all). */
export type PublicProductSource = Pick<
  ProductRow,
  "id" | "name" | "category" | "description" | "recipe" | "measurementMode" | "recipeConfig" | "allowMultiple" | "multipleLabel" | "maxQuantity" | "isEstimatable"
>;

/** Photo reading is on for the business: the setting, a connected model, and a budget and per-visitor count above 0. */
export function photoReadingOn(settings: Pick<PublicConfigSettings, "photosEnabled" | "aiDailyBudgetCents" | "aiPerRequesterDaily">, connected: boolean): boolean {
  return settings.photosEnabled && connected && settings.aiDailyBudgetCents > 0 && settings.aiPerRequesterDaily > 0;
}

/** One product as the public config lists it: its questions in the recipe's words, its public options, and whether its photo is read. */
export function toPublicProduct(row: PublicProductSource, options: readonly PublicProductOption[], readingOn: boolean): PublicProduct {
  const { recipe, config } = recipeOf(row);
  const tip =
    recipe === "ramp_over_steps" ? (config as RampRecipeConfig).photoTip : recipe === "count" ? (config as CountRecipeConfig).photoTip : null;
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    description: row.description,
    recipe,
    fields: customerFieldsFor(recipe, config),
    quantity: quantityQuestion(recipe, config, row),
    isEstimatable: row.isEstimatable,
    photo: { reading: readingOn && row.isEstimatable && recipeReadsPhotos(recipe, config), tip: tip ?? null },
    options: options.map((option) => ({ ...option, values: option.values.map((value) => ({ ...value })) })),
    measurementMode: row.measurementMode === "linear" ? "linear" : row.measurementMode === "unit" ? "unit" : "area",
    // 0.10: software features only, so every other product reads as it did.
    ...(recipe === "software_feature" ? { stage: (config as SoftwareFeatureRecipeConfig).stage } : {}),
  };
}

/**
 * The public config from the settings and the products the business shows,
 * exactly as `GET v1/config` answers it. CLOSED until the business is set up
 * (review EST-R02): with estimates closed the products are left out, and the
 * widget says "not available right now" with the business's phone.
 */
export function buildPublicConfig(
  settings: PublicConfigSettings,
  products: ReadonlyArray<{ readonly row: PublicProductSource; readonly options: readonly PublicProductOption[] }>,
  wiring: PublicConfigWiring = {},
): PublicConfig {
  const open = publicEstimatesOpen(settings);
  const reading = photoReadingOn(settings, wiring.reading === true);
  // 0.10: whenever the business has estimate rules (its estimates are priced as a whole), and it's open.
  const questions = open ? publicEstimateQuestions(settings.estimateRules ?? null) : null;
  return {
    businessName: settings.businessName,
    contactEmail: settings.contactEmail,
    contactPhone: settings.contactPhone,
    currency: settings.currency,
    locale: settings.locale,
    timeZone: settings.timeZone,
    brandColor: settings.brandColor,
    instantEstimatesEnabled: open,
    photos: {
      attach: settings.photosEnabled && wiring.attach === true,
      reading,
      maxEdgePx: PHOTO_LIMITS.maxEdgePx,
      maxBytes: PHOTO_LIMITS.maxBytes,
      jpegQuality: PHOTO_LIMITS.jpegQuality,
    },
    emailsEnabled: wiring.emailsEnabled === true,
    minFillMs: wiring.minFillMs ?? 2000,
    products: open ? products.map((product) => toPublicProduct(product.row, product.options, reading)) : [],
    logoUrl: settings.logoUrl ?? null,
    ...(questions ? { estimate: questions } : {}),
  };
}

/** The config from the database, for settings already resolved (the handler's `config` route). */
export async function loadPublicConfig(db: EstimatorDb, tenantId: string, settings: PublicConfigSettings, wiring: PublicConfigWiring = {}): Promise<PublicConfig> {
  const rows = publicEstimatesOpen(settings) ? await listProducts(db, tenantId, { publicOnly: true }) : [];
  const options = await publicOptionsFor(
    db,
    rows.map((row) => row.id),
  );
  return buildPublicConfig(
    settings,
    rows.map((row) => ({ row, options: options.get(row.id) ?? [] })),
    wiring,
  );
}

export interface PublicConfigForOptions {
  /** Connected photo store (the store itself, or true). The handler options object can be passed as it is. */
  photoStore?: unknown;
  /** Connected takeoff model (the handler's `takeoff`, or true). */
  takeoff?: unknown;
  /** Default `Boolean(onEvent)`, as the handler decides it. */
  emailsEnabled?: boolean;
  onEvent?: unknown;
  /** Default 2000. */
  minFillMs?: number;
  /** The host's company profile (Tenancy 2a), as the handler takes it. */
  company?: (tenantId: string) => EstimatorCompany | null | Promise<EstimatorCompany | null>;
  /** The site's ceiling on a business's daily AI budget (D14). */
  aiBudgetCeilingCents?: number;
  /**
   * Is the business taking requests (the handler's `admit`)? Closed answers
   * null: render the widget without a config, and it shows the server's own
   * sentence. `req` is passed only when you give one (`request` below).
   */
  admit?: (tenantId: string, req: Request) => EstimatorAdmission | Promise<EstimatorAdmission>;
  request?: Request;
  onError?: (error: unknown, context: { tenantId: string | null; route: string }) => void;
}

/**
 * The tenant's public config, as its handler would answer `GET v1/config`
 * now, for a server component to hand to `<EstimateTool config={…}>` so the
 * first HTML holds the first question. Pass the same options you give
 * `createEstimatorHandlers` (photo store, takeoff, emails, fill time, company,
 * budget ceiling). Null when `admit` says the business is closed. A database
 * failure throws: catch it and render the widget without a config (it then
 * loads its own, as before 0.8).
 */
export async function publicConfigFor(db: EstimatorDb, tenantId: string, options: PublicConfigForOptions = {}): Promise<PublicConfig | null> {
  if (options.admit && options.request) {
    const admission = await options.admit(tenantId, options.request);
    if (!admission.open) return null;
  }
  const settings = await resolveEstimatorSettings(db, tenantId, {
    ...(options.company ? { company: options.company } : {}),
    ...(options.aiBudgetCeilingCents !== undefined ? { aiBudgetCeilingCents: options.aiBudgetCeilingCents } : {}),
    onError: (error) => {
      try {
        options.onError?.(error, { tenantId, route: "config" });
      } catch {
        /* contained */
      }
    },
  });
  return loadPublicConfig(db, tenantId, settings, {
    attach: Boolean(options.photoStore),
    reading: Boolean(options.takeoff),
    emailsEnabled: options.emailsEnabled ?? Boolean(options.onEvent),
    minFillMs: options.minFillMs ?? 2000,
  });
}

// -----------------------------------------------------------------------------
// From a catalog, without the database
// -----------------------------------------------------------------------------

export interface PublicConfigFromCatalogOptions extends PublicConfigWiring {
  /** The ids `loadCatalog` wrote the catalog under (`catalogIds(prefix)`). */
  ids: CatalogIds;
  /** The most of one product a customer may ask for, as `loadCatalog` saved it. Default 10. */
  maxQuantity?: number;
  /** 0.10: the estimate rules `loadCatalog` saved with it (`LoadCatalogOptions.estimateRules`). */
  estimateRules?: EstimateRules | null;
}

/** The settings a catalog's business is saved with: any of the settings, over the defaults. */
export type CatalogSettings = Partial<EstimatorSettingsValues>;

/** The settings as the database would read them back: over the defaults, saved, with an unusable currency, locale or zone replaced as `getEstimatorSettings` replaces it. */
export function catalogSettingsAsSaved(settings: CatalogSettings): PublicConfigSettings & EstimatorSettingsValues {
  const merged = { ...DEFAULT_ESTIMATOR_SETTINGS, ...settings };
  return {
    ...merged,
    currency: isValidCurrency(merged.currency) ? merged.currency : "USD",
    locale: isValidLocale(merged.locale) ? merged.locale : "en-US",
    timeZone: isValidTimeZone(merged.timeZone) ? merged.timeZone : "UTC",
    saved: true,
    logoUrl: null,
  };
}

/** A catalog product as the row `loadCatalog` writes for it. */
export function catalogProductRow(product: SampleProduct, id: string, maxQuantity = 10): PublicProductSource {
  return {
    id,
    name: product.name,
    category: product.category,
    description: product.description,
    recipe: product.recipe,
    measurementMode: measurementModeFor(product.recipe),
    recipeConfig: product.recipeConfig,
    allowMultiple: product.allowMultiple,
    multipleLabel: null,
    maxQuantity,
    isEstimatable: product.isEstimatable,
  };
}

/**
 * The public config a tenant's handler answers once `loadCatalog` has written
 * `catalog` with these `settings` and `showInEstimator: true`, built in code:
 * the same ids, questions, options and photo rules. `attach` and `reading`
 * say what the deployment connects (a photo store, a takeoff model), which
 * code can't know at build time; pass what the deployed site has.
 */
export function publicConfigFromCatalog(catalog: SampleCatalog, settings: CatalogSettings, options: PublicConfigFromCatalogOptions): PublicConfig {
  const saved = catalogSettingsAsSaved(settings);
  return buildPublicConfig(
    { ...saved, ...(options.estimateRules ? { estimateRules: options.estimateRules } : {}) },
    catalog.products.map((product) => {
      const id = options.ids.product(product.name);
      return {
        row: catalogProductRow(product, id, options.maxQuantity ?? 10),
        options: product.options.map((option) => {
          const optionId = options.ids.option(id, option.name);
          return {
            id: optionId,
            name: option.name,
            values: option.values.map((value) => ({
              id: options.ids.optionValue(optionId, value.label),
              label: value.label,
              priceModifier: value.priceModifier,
              isDefault: value.isDefault,
            })),
          };
        }),
      };
    }),
    options,
  );
}
