/**
 * @adminigloo/estimator — instant prices from the owner's own supplies, photo
 * estimates whose numbers come from code (never the AI), quotes customers
 * accept online, follow-ups, and the staff side to run it all.
 *
 *   .           functions, types, permission keys, the two handler factories
 *   ./pure      the arithmetic alone (no zod, no drizzle), for a browser bundle
 *   ./schema    the drizzle pgTables, for an app's drizzle config to glob
 *   ./comms     createEstimatorCommsListener and the default email templates
 *   ./anthropic createAnthropicTakeoffRunner: the photo reading on Claude
 *
 * Every function is tenant-scoped (an id that is not the tenant's answers the
 * same null as one that does not exist), money is integer cents and ratios
 * basis points, and every number a customer or the business reads is computed
 * by named, unit-tested functions: recipes.ts turns what a customer can count
 * or measure into the quantities priced, build.ts prices them from the
 * owner's supplies, and a photo reading contributes only what the model SAW.
 */

export * from "./types.js";
export * from "./wire.js";
export * from "./pricing.js";
export * from "./recipes.js";
export * from "./build.js";
export * from "./takeoff.js";
export * from "./image.js";
export * from "./settings.js";
export * from "./permissions.js";
export * from "./catalog.js";
export * from "./sample.js";
export * from "./price-product.js";
// 0.10: software features, estimate rules, and an estimate's order of operations.
export * from "./compose.js";
export * from "./estimate-rules.js";
export * from "./estimate-lines.js";
export * from "./starting-prices.js";
export * from "./events.js";
export * from "./estimates.js";
export * from "./quotes.js";
export * from "./photos.js";
export * from "./takeoff-run.js";
export * from "./keys.js";
export * from "./handlers.js";
export * from "./admin-handlers.js";
// Tenancy 2a: the estimator inside a company. Structural seams (D4): nothing
// here imports tenancy, and a host passing none of them gets 0.3's behaviour.
export * from "./company.js";
export * from "./routes.js";
export * from "./checklist.js";
export { generateToken, hashToken, looksLikeToken } from "./tokens.js";
export { HttpError, isCrossSiteRequest, WIRE_ERROR_STATUS, wireIssues } from "./http.js";
export {
  estimatorClientKeys,
  estimatorComponents,
  estimatorEstimateItems,
  estimatorEstimates,
  estimatorOptionValues,
  estimatorOptions,
  estimatorPhotoRequests,
  estimatorPhotos,
  estimatorProductComponents,
  estimatorProducts,
  estimatorQuoteTokens,
  estimatorRequesterSalts,
  estimatorSettings,
  estimatorTakeoffs,
  type EstimateItemMeasurement,
  type EstimateItemOptionSnapshot,
} from "./schema.js";
// Tenancy 2b-1: alerts and files. Structural (2a D4): nothing here imports
// @adminigloo/notifications or @adminigloo/storage, and a host passing none
// of it gets 0.4's behaviour.
export {
  estimatorAlertKinds,
  estimatorAlertsFor,
  type EstimatorAlertChannel,
  type EstimatorAlertKinds,
  type EstimatorAlertKind,
  type EstimatorAlertRouting,
  type EstimatorAlertDraft,
  type EstimatorAlertsForOptions,
} from "./alerts.js";
export {
  estimatorFileRecords,
  estimatorPhotoPurpose,
  estimatorStaffPhotoPurpose,
  type EstimatorFileRecordType,
  type EstimatorFileRecordsOptions,
} from "./files.js";

// Delete a company (create-app 0.37): every row of one company, children first.
export { forgetTenant } from "./forget.js";

// Past records (0.7): the date rules for entering history with its real dates.
export { HISTORY_EARLIEST, historyDateSchema, parseHistoryDate } from "./history.js";

// 0.8: a visitor's key under a daily random salt, cleared after a day (the
// privacy fix: 0.7 kept an unsalted hash of the address forever).
export { utcDayKey } from "./day.js";
export {
  clearRequesterHashes,
  REQUESTER_HASH_PREFIX,
  requesterHashesFor,
  requesterHashFor,
  type ClearRequesterHashesOptions,
  type ClearRequesterHashesResult,
} from "./requester.js";

// 0.8: the public config as a pure function, so a page can draw the
// estimator ready from its first HTML.
export {
  buildPublicConfig,
  catalogProductRow,
  catalogSettingsAsSaved,
  loadPublicConfig,
  photoReadingOn,
  publicConfigFor,
  publicConfigFromCatalog,
  toPublicProduct,
  type CatalogSettings,
  type PublicConfigForOptions,
  type PublicConfigFromCatalogOptions,
  type PublicConfigSettings,
  type PublicConfigWiring,
  type PublicProductSource,
} from "./public-config.js";

// 0.8: the photo-request log, today's spend and the staff screen's numbers.
export {
  checkPhotoAlerts,
  clearPhotoRequestLog,
  CLEARED_NETWORK_KEY,
  isPhotoRefusal,
  isPhotoRequest,
  photoDayState,
  photoEstimatesReport,
  photoNetworksSince,
  photoOutcomeLabel,
  photoOutcomeOf,
  PHOTO_LIMIT_REFUSALS,
  PHOTO_LOG_RETENTION_DAYS,
  placeFromVercelHeaders,
  placeLabel,
  READING_WORST_CASE_MICROS,
  recordPhotoRequest,
  shortNetworkKey,
  toPhotoEstimatesReportWire,
  trimUserAgent,
  withPhotoRequestLog,
  type CheckPhotoAlertsOptions,
  type ClearPhotoRequestLogOptions,
  type PhotoBudgetOptions,
  type PhotoDayRow,
  type PhotoDayState,
  type PhotoEstimatesReport,
  type PhotoEstimatesReportWire,
  type PhotoLogDeps,
  type PhotoNetworkSummary,
  type PhotoPlace,
  type PhotoRequestRecord,
  type PhotoRequestView,
  type PhotoScope,
  type PhotoTenantSpend,
} from "./photo-log.js";
export {
  ESTIMATOR_PHOTO_ALERT_PERMISSION,
  estimatorPhotoAlertKinds,
  estimatorPhotoAlertsFor,
  PHOTO_NEAR_BUDGET_SHARE,
  photoCentsText,
  UNUSUAL_REFUSALS_PER_NETWORK,
  UNUSUAL_REFUSALS_TOTAL,
  type EstimatorPhotoAlertKindKey,
  type EstimatorPhotoAlertsOptions,
} from "./alerts.js";
