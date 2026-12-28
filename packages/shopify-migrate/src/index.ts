/**
 * @adminigloo/shopify-migrate: another store's product export into Shopify.
 *
 *   source export ─► reader (pure) ─► canonical tables ─► @adminigloo/intake
 *   (checks, AI on failure only, a person's OK, whole products) ─► ready
 *   products ─► Shopify product CSV + productSet plan (files only)
 *
 * v1 builds files. It never calls Shopify (the push worker comes later, on a
 * development store first, after the owner's yes) and never calls a model:
 * the targets plug into the host's own `createIntake`, whose AI step stays
 * behind the host's provider and switch.
 */

// The canonical model.
export {
  CATALOG_FIELDS,
  CATALOG_KEYS,
  CATEGORY_MAP_KEYS,
  GRAMS_PER,
  NO_CATEGORY,
  OPTION_VOCABULARY,
  PRODUCT_STATUSES,
  READER_FLAGS,
  slugify,
  splitList,
  WEIGHT_UNITS,
} from "./model.js";
export type { CatalogFieldSpec, CatalogLevel, ProductStatus, ReaderFlag, WeightUnit } from "./model.js";

// The Shopify targets and their checks.
export { catalogTarget, categoryMapTarget, taxonomyResolver } from "./target.js";
export type { CatalogTargetOptions, CategoryMapTargetOptions, TaxonomyNode } from "./target.js";
export { catalogChecks, gs1CheckDigitHolds, lostBarcodeDigits } from "./checks.js";
export type { CatalogCheckOptions } from "./checks.js";

// Readers: the contract, the shared helpers, the platforms, and detection.
export type {
  CanonicalTable,
  CleanupKind,
  ColumnFate,
  DetectResult,
  ReaderCleanup,
  ReaderNote,
  ReaderResult,
  ReaderSetting,
  SetAsideRow,
  SourcePlatform,
  SourceReader,
} from "./readers/types.js";
export {
  CatalogBuilder,
  categoryMapTable,
  cleanDescription,
  decodeEntities,
  hasMojibake,
  note,
  passThroughName,
  ReaderLog,
  repairMojibake,
  scoreHeadings,
  toUploadTable,
} from "./readers/shared.js";
export type { DraftRow } from "./readers/shared.js";
export { MAGENTO2_SETTINGS, MAGENTO2_SIGNATURE, magento2Reader } from "./readers/magento2.js";
export { WOOCOMMERCE_SETTINGS, WOOCOMMERCE_SIGNATURE, woocommerceReader } from "./readers/woocommerce.js";
export { BIGCOMMERCE_SETTINGS, BIGCOMMERCE_SIGNATURE, bigcommerceReader, parseBigCommerceCustomFields, parseBigCommerceOptions, parseIdList } from "./readers/bigcommerce.js";
export { DETECT_MARGIN, DETECT_THRESHOLD, detectPlatform, READERS } from "./detect.js";
export type { DetectOutcome, RankedReader } from "./detect.js";

// Outputs (pure, no network).
export { decimalPrice, productsFromRows, wholeGrams } from "./output/products.js";
export type { CatalogProduct, CatalogRow, CatalogVariant } from "./output/products.js";
export { applySaleRule } from "./output/sale-rule.js";
export type { PricedVariant, SaleState } from "./output/sale-rule.js";
export { buildShopifyCsv, productCsvRows, productTags, SHOPIFY_CSV_HEADINGS, SHOPIFY_CSV_VALUES } from "./output/shopify-csv.js";
export type { MetafieldColumn, ShopifyCsvOptions, ShopifyCsvResult } from "./output/shopify-csv.js";
export { buildPlanLine, buildPlanProductsJsonl, buildPlanSetup, DEFAULT_LOCATION, PLAN_SCOPES, PLAN_VERSION, planLineSchema } from "./output/product-set-plan.js";
export type { CategoryMapEntry, PlanLine, PlanOptions } from "./output/product-set-plan.js";
