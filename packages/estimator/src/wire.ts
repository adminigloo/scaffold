/**
 * The wire: every request and response body the two handler factories speak
 * (section 8.5 of the 0.3 contract). SHARED WITH @adminigloo/estimator-widget,
 * which declares the same types in its own `src/types.ts` and
 * `src/admin/types.ts` — neither package imports the other, so a renamed field
 * here breaks the widget without either build noticing. Change both or
 * neither.
 *
 * Money is integer cents of `currency`; ratios are basis points (10000 =
 * 100%); instants are ISO strings. Costs, margins and supply prices appear only
 * on staff types, and are null for a caller without `estimator.costs.view`.
 */

// ---- scalars ---------------------------------------------------------------
export type Instant = string;          // ISO 8601 UTC
export type Cents = number;            // integer minor units of `currency`
export type BasisPoints = number;      // 10000 = 100%
/** 0.10 adds `software_feature`: hours from tiers and counts, priced at a labor rate. */
export type RecipeKey = "ramp_over_steps" | "area" | "linear" | "count" | "software_feature";
export type Confidence = "low" | "medium" | "high";
export type EstimateStatus = "draft" | "sent" | "viewed" | "approved" | "rejected" | "expired" | "converted";
export type EstimateSource = "public_tool" | "photo" | "staff";
export type UnitType = "per_linear_ft" | "per_sqft" | "per_unit" | "flat";
export type PricingBasis = "markup" | "margin";
export type RangeMode = "measured" | "percent";

export type WireErrorCode =
  | "invalid" | "spam_suspected" | "not_found" | "unauthorized" | "forbidden" | "origin_not_allowed"
  | "rate_limited" | "estimates_closed" | "photos_disabled" | "photo_invalid" | "photo_limit"
  | "photo_unavailable" | "takeoff_unavailable" | "product_unavailable" | "product_not_estimatable"
  | "invalid_measurement" | "invalid_options" | "invalid_supply_basis" | "invalid_recipe_config"
  | "invalid_price_range" | "discount_exceeds_subtotal" | "empty_estimate" | "no_customer_email"
  | "unpriced_lines" | "item_unavailable" | "option_unavailable" | "option_value_unavailable"
  | "component_unavailable" | "not_changeable" | "transition_not_allowed" | "quote_expired"
  | "already_answered" | "sample_already_loaded" | "settings_incomplete" | "quote_changed" | "managed_externally"
  | "invalid_estimate_rules"            // 0.10, 400: estimate rules whose wording or references don't hold
  | "internal";
export interface WireIssue { path: Array<string | number>; message: string; code?: string }
export interface WireErrorBody { error: { code: WireErrorCode; message: string; issues?: WireIssue[] } }

// ---- what the customer is asked (section 3) -----------------------------------
export interface CustomerFieldBase {
  key: string; label: string; help: string | null; required: boolean;
  presentation: "primary" | "secondary";   // secondary: behind a "More ways to measure" disclosure
}
export interface StepperField extends CustomerFieldBase {
  kind: "stepper"; min: number; max: number;
  /**
   * 0.10, software features only: the label of a "Not sure" answer, which
   * sends -1 (`NOT_SURE`). Absent when "not sure" isn't offered. A stepper
   * with `max: 1` is a yes/no question: Yes sends 1, No sends 0.
   */
  notSure?: string;
}
export interface NumberField extends CustomerFieldBase {
  kind: "number"; min: number; max: number; step: number; unit: "in" | "ft" | null; placeholder: string | null;
}
export interface ChoiceField extends CustomerFieldBase {
  kind: "choice"; choices: Array<{ value: string; label: string; sets: Record<string, number> }>;
}
export type CustomerField = StepperField | NumberField | ChoiceField;
export type CustomerInputs = Record<string, number | null>;
export interface LegacyMeasurement { widthIn?: number; heightIn?: number; sqFt?: number; linearFt?: number; units?: number }

// ---- public (createEstimatorHandlers) -------------------------------------------
export interface PublicOptionValue { id: string; label: string; priceModifier: Cents; isDefault: boolean }
export interface PublicProductOption { id: string; name: string; values: PublicOptionValue[] }
export interface PublicProduct {
  id: string; name: string; category: string | null; description: string | null;
  recipe: RecipeKey;
  fields: CustomerField[];
  quantity: { label: string; max: number } | null;     // null: don't ask "how many"
  isEstimatable: boolean;                               // false: "request a quote" (no price)
  photo: { reading: boolean; tip: string | null };
  options: PublicProductOption[];
  measurementMode: "area" | "linear" | "unit";          // 0.2, for 0.1 widgets
  /** 0.10, software features only: where the line sits in an estimate. Absent on every other recipe. */
  stage?: FeatureStage;
}
export interface PublicConfig {
  businessName: string; contactEmail: string | null; contactPhone: string | null;
  currency: string; locale: string; timeZone: string; brandColor: string | null;
  instantEstimatesEnabled: boolean;
  photos: { attach: boolean; reading: boolean; maxEdgePx: number; maxBytes: number; jpegQuality: number };
  emailsEnabled: boolean;
  minFillMs: number;
  products: PublicProduct[];
  /** The business's logo (from its company profile), or null. */
  logoUrl: string | null;
  /**
   * 0.10: the business has estimate rules (a base, a minimum, monthly lines
   * or modifiers), so every estimate is priced as a whole through
   * `calculate-estimate`, never line by line: the widget's tool prices
   * through it whatever `multiItem` says. The estimate-level questions
   * (modifiers a customer may ask for, how the software will be used, how
   * many companies), each list empty when the rules ask nothing public.
   * Absent for a business without rules.
   */
  estimate?: PublicEstimateQuestions;
}

export interface CalculateBody {
  productId: string;
  inputs?: CustomerInputs;
  quantity?: number;
  optionValueIds?: string[];
  takeoffId?: string | null;
  measurement?: LegacyMeasurement;      // 0.2 widgets
}
export interface PublicPrice {
  low: Cents; high: Cents; single: boolean; currency: string;
  explanation: string[]; assumption: string | null; resultPhrase: string | null;
  reasons: string[];                    // why it's a range; [] when single
  taxNote: string | null;               // "Plus 7.25% sales tax."; null at 0%
  /** 0.10, software features only: how the price was worked out, in words (never hours). Absent on every other recipe. */
  working?: string[];
}
export interface LegacyRange { sqFt: number; linearFt: number; units: number; subtotal: Cents; estimateLow: Cents; estimateHigh: Cents }
export interface CalculateResponse {
  status: "priced" | "needs_inputs" | "quote_only";
  missing: string[];
  price: PublicPrice | null;
  result: LegacyRange | null;           // 0.2 shape, for 0.1 widgets
}

export type PhotoMediaType = "image/jpeg" | "image/png" | "image/webp";
export interface PhotoBody { imageBase64: string; mediaType: PhotoMediaType; productId?: string }
export interface PhotoResponse { photoId: string }

export interface TakeoffBody {
  productId: string; imageBase64: string; mediaType: PhotoMediaType;
  inputs?: CustomerInputs | null;       // what the customer has typed: a measured job is never read
}
export interface TakeoffReading {
  takeoffId: string;
  recipe: RecipeKey;
  status: "read" | "unreadable";
  confidence: Confidence;
  seen: boolean;
  suggested: CustomerInputs;            // pre-fill these fields
  heightRangeIn: { low: number; high: number } | null;
  lowConfidence: boolean;
  usable: boolean;
  lines: string[];                      // 5.5, shown beside the photo
  fewerCheck: string | null;            // shown when the customer lowers the count the photo filled in
}
export type TakeoffStatus =
  | "read" | "unreadable" | "not_needed" | "not_supported" | "unavailable" | "limited" | "paused" | "busy";
export interface TakeoffResponse {
  status: TakeoffStatus;
  reading: TakeoffReading | null;       // read / unreadable only
  photoId: string | null;               // the business's copy, when kept
  message: string | null;               // 5.7's table
  cached: boolean;
  available: boolean;                   // 0.2: false when reading is off here
  result: null;                         // 0.2 field: always null (the model no longer measures)
}

export interface SubmitItem {
  productId: string;
  inputs?: CustomerInputs;
  quantity?: number;
  optionValueIds?: string[];
  takeoffId?: string | null;
  description?: string;                 // default: the product's name
  measurement?: LegacyMeasurement;      // 0.2 widgets
}
export interface SubmitBody {
  name: string; email?: string; phone?: string; address?: string; notes?: string;   // email or phone required
  items: SubmitItem[];                  // 1–20
  photoIds?: string[];                  // ≤ 3
  website?: string;                     // honeypot: empty or absent
  fillMs?: number;
  /** 0.10, as `CalculateEstimateBody`: unknown or staff-only modifier ids are ignored. */
  modifiers?: ModifierAnswer[];
  useType?: UseType;
  customerCompanyBand?: CustomerCompanyBand;
}
export interface SubmitResponse {
  estimateId: string; estimateNumber: string;
  range: { low: Cents; high: Cents; single: boolean };
  currency: string;
  emailed: boolean;                     // a copy is on its way (emails enabled and an email given)
  id: string; subtotal: Cents; taxAmount: Cents; total: Cents;   // 0.2 CreatedEstimate fields
}

export type PublicQuoteStatus = "open" | "accepted" | "declined" | "expired" | "updating";
export interface PublicQuoteLine {
  description: string; details: string[]; quantity: number; total: Cents;
  /** 0.10: an estimate-level line (a modifier the customer sees, or the minimum). Absent on an ordinary line. */
  kind?: "modifier" | "minimum";
}
/** 0.10: one monthly line under a quote's total, at the price the quote charges (outside the total). */
export interface PublicQuoteRecurring {
  label: string;
  monthly: Cents;
  /** Hours of changes the monthly price includes; null for a per-unit line. */
  includedChangeHours: number | null;
  termMonths: number | null;
  /** Is the first term required at this quote's one-time price? */
  required: "yes" | "no";
  /** A per-unit line's count and unit words; null otherwise. */
  units: number | null;
  unit: { one: string; many: string } | null;
}
export interface PublicQuote {
  status: PublicQuoteStatus;
  version: number;                      // the quote's send number: an answer names the version the customer saw
  estimateId: string;                   // for "book the work" links (VisitPicker's estimateId); the token holder is the customer
  number: string;
  businessName: string; contactEmail: string | null; contactPhone: string | null;
  brandColor: string | null; currency: string; locale: string; timeZone: string;
  customerName: string | null; jobAddress: string | null;
  message: string | null; footer: string | null;
  sentAt: Instant | null; validUntil: Instant | null;
  respondedAt: Instant | null; responseName: string | null;
  lines: PublicQuoteLine[];
  subtotal: Cents; discount: Cents; taxRateBp: BasisPoints; taxAmount: Cents; total: Cents;
  canRespond: boolean;                  // open and before validUntil
  /** The business's logo (from its company profile), or null. */
  logoUrl: string | null;
  /** 0.10: the monthly lines, shown below the total and outside it (Accept is for the one-time price). Absent when there are none. */
  recurring?: PublicQuoteRecurring[];
  /** 0.10: their sum, a month. Absent when there are none. */
  monthly?: Cents;
  /** 0.10: the starter's terms (the business's quote wording, filled in). Absent unless the quote is a starter. */
  starter?: string;
}
export interface QuoteResponse { quote: PublicQuote }
export interface AcceptQuoteBody { version: number; name?: string; note?: string; website?: string }
export interface DeclineQuoteBody { version: number; note?: string; website?: string }

// ---- 0.10: software features, estimate rules, multi-item estimates ---------------
/** Where a software-feature line sits in an estimate: modifiers apply to `feature` lines only. */
export type FeatureStage = "feature" | "addon" | "base";
/** Hours at the low, point (what a line is saved at) and high ends. Staff-only: never on a public wire. */
export interface FeatureHours { low: number; point: number; high: number }
/** How the customer will use the software: anything but `internal` is licensed on the call. */
export type UseType = "internal" | "customers_pay" | "source_copy" | "not_sure";
/** How many companies will use it. */
export type CustomerCompanyBand = "one" | "2_10" | "11_25" | "26_100" | "over_100" | "not_sure";
/** A customer's answer to one estimate-level question ("Brand styling?"). No answer means no. */
export interface ModifierAnswer { id: string; answer: "yes" | "not_sure" }
/** The estimate-level questions the public tool asks (`PublicConfig.estimate`). */
export interface PublicEstimateQuestions {
  modifiers: Array<{ id: string; label: string; question: string }>;
  askUseType: boolean;
  askCompanyBand: boolean;
}

/** `POST {base}/v1/calculate-estimate`: every line of a multi-item estimate, priced together. */
export interface CalculateEstimateBody {
  items: CalculateBody[];               // 1–20
  modifiers?: ModifierAnswer[];         // unknown or staff-only ids are ignored
  useType?: UseType;
  customerCompanyBand?: CustomerCompanyBand;
}
/** One monthly line of a public estimate, low to high. */
export interface PublicEstimateRecurring {
  label: string;
  monthlyLow: Cents; monthlyHigh: Cents;
  /** Hours of changes included a month, low to high; null for a per-unit line. */
  includedChangeHours: { low: number; high: number } | null;
  termMonths: number | null;
  /** "yes": the first term is required at every price in the range; "no": at none; "if_under": only below `requiredBelowCents` (and whenever a part is priced on the call, which can push the final price over it). */
  required: "yes" | "no" | "if_under";
  requiredBelowCents: Cents | null;
}
export interface PublicEstimatePrice {
  currency: string;
  /** Every line, in the order the estimate lists them; a hidden adjustment is already spread over the feature lines. */
  lines: Array<{
    productId: string; description: string; low: Cents; high: Cents; single: boolean;
    quoteOnly: boolean;                 // priced on the call: low and high are 0
    working: string[];                  // how it was worked out, in words (never hours)
    assumption: string | null;
  }>;
  /** The modifiers the customer sees ("Brand styling"), low to high. Never the minimum: see `minimumLifted`. */
  adjustments: Array<{ label: string; low: Cents; high: Cents }>;
  /** Before tax. */
  oneTime: { low: Cents; high: Cents; single: boolean };
  /** The estimate minimum lifted the low end (or the whole range). */
  minimumLifted: boolean;
  recurring: PublicEstimateRecurring[];
  monthly: { low: Cents; high: Cents };
  yearly: { low: Cents; high: Cents };
  /** The estimate-level working, in words: the modifiers, the minimum, licensing, and what a line priced on the call leaves out. */
  working: string[];
  /** The starter's public wording, filled in, when the estimate is a starter; else null. */
  starter: string | null;
  /** Software the customer's own customers pay for (or a source copy) is licensed on the call; the labor shown is unchanged. */
  licensedOnTheCall: boolean;
  reasons: string[];
  taxNote: string | null;
  /**
   * Lines priced on the call ("From scratch"): "none"; "part" (the one-time
   * price, the minimum and the monthly lines cover the parts priced here; the
   * rest is extra); "all" (every feature is priced on the call: `oneTime` is
   * 0 and not shown, no minimum, no monthly lines).
   */
  onCall: "none" | "part" | "all";
  /** "One-of-a-kind tool is extra: it's priced on the call, on top of the price here."; null for "none". */
  onCallNote: string | null;
}
export interface CalculateEstimateResponse {
  status: "priced" | "needs_inputs";
  /** Per item (its index in `items`), the keys still to answer. */
  missing: Array<{ index: number; keys: string[] }>;
  price: PublicEstimatePrice | null;
  /** needs_inputs with nothing missing: why there's no price ("Pick at least one feature…"). Absent otherwise. */
  message?: string;
}

// ---- staff (createEstimatorAdminHandlers) ---------------------------------------
export interface EstimatorSettingsWire {
  businessName: string; contactEmail: string | null; contactPhone: string | null;
  leadNotifyEmails: string[];
  currency: string; locale: string; timeZone: string; taxRateBp: BasisPoints;
  quoteValidDays: number; followUpDays: number; quoteFooter: string | null;
  defaultLaborRateCents: Cents | null;  // null without costs.view
  contingencyBp: BasisPoints;
  instantEstimatesEnabled: boolean; photosEnabled: boolean;
  aiDailyBudgetCents: Cents; aiPerRequesterDaily: number;
  brandColor: string | null;
  sampleLoadedAt: Instant | null; saved: boolean; updatedAt: Instant | null;
  /** The name, contact, zone and colour come from the company profile: read-only here, linking to href. null = editable here. */
  managedByCompany: { href: string | null } | null;
  /** The most a day of photo reading may cost on this site, in cents; null = no ceiling. */
  aiBudgetCeilingCents: number | null;
  /** Who gets the lead alerts is chosen in Alert settings (Tenancy 2b-1): show this link instead of the address list. null = the list is edited here. */
  alertRecipients: { href: string | null } | null;
}
export type EstimatorSettingsPatch = Partial<Omit<EstimatorSettingsWire, "sampleLoadedAt" | "saved" | "updatedAt" | "defaultLaborRateCents" | "managedByCompany" | "aiBudgetCeilingCents" | "alertRecipients">> & {
  defaultLaborRateCents?: Cents;
};

export type AdminNoticeCode =
  | "settings_not_saved" | "no_products" | "nothing_public" | "products_unpriced" | "labor_rate_zero" | "tax_default"
  | "emails_off" | "photos_no_store" | "reading_off" | "keys_without_origins";
export interface EstimatorDelivery { emails: boolean; followUps: boolean; note: string | null }
export interface AdminStatus {
  settingsSaved: boolean;
  products: { active: number; public: number };
  keys: { active: number; withoutOrigins: number };
  delivery: EstimatorDelivery;
  photos: { attach: boolean; reading: boolean };
  spend: { readingsToday: number; costTodayMicros: number; readingsMonth: number; costMonthMicros: number; dailyBudgetCents: Cents } | null;   // null without costs.view
  /** The most a day of photo reading may cost on this site (Tenancy 2a, D14), in cents; null = no ceiling. */
  aiBudgetCeilingCents: Cents | null;
  embedBaseUrl: string | null;
  notices: Array<{ code: AdminNoticeCode; message: string }>;
}
export interface UsageResponse {
  model: string | null;
  days: Array<{ date: string /* YYYY-MM-DD, UTC */; readings: number; costMicros: number }>;
  totals: { readings: number; costMicros: number; averageCostMicros: number };
}

export interface RampRecipeConfig {
  stepsLabel: string; stepsHelp: string | null;
  stepHeightLabel: string; stepHeightHelp: string | null;
  allowTotalRise: boolean; totalRiseLabel: string; totalRiseHelp: string | null;
  stepHeightIn: { typical: number; low: number; high: number };
  usePhotoStepHeight: boolean;          // price a photo's step height, kept inside low–high (false: the photo fills the count only)
  slopeRatio: number; roundUpToFt: number; landingEveryRiseIn: number; maxSteps: number;
  photoSubject: string; photoTip: string | null;
  resultNoun: { one: string; many: string };
}
export interface AreaRecipeConfig {
  unit: "ft" | "in"; widthLabel: string; lengthLabel: string; help: string | null;
  presets: Array<{ label: string; width: number; length: number }>;
  maxWidth: number; maxLength: number; resultNoun: { one: string; many: string };
}
export interface LinearRecipeConfig {
  unit: "ft" | "in"; lengthLabel: string; help: string | null; maxLength: number; resultNoun: { one: string; many: string };
}
export interface CountRecipeConfig {
  countLabel: string; help: string | null; noun: { one: string; many: string }; maxCount: number;
  photoSubject: string | null; photoTip: string | null;
}
/**
 * 0.10: a software feature. The customer picks a tier ("Stock",
 * "Tailored", "Extended") and answers counts; the hours come from
 * the owner's bands and are priced at the product's labor rate (1 hour per
 * hour). Hours never reach a customer: every sentence is in words.
 */
export interface SoftwareFeatureTier {
  /** A short key, unique in the product ("stock"): a starter names its tiers by key. */
  key: string;
  label: string;
  /** "on_call": priced by a person ("From scratch"), a quote-only line. A tier not listed is not offered. */
  hours: FeatureHours | "on_call";
}
export interface SoftwareFeatureCount {
  key: string;                          // the input's key; never "tier"
  label: string;                        // the question ("How many other apps should it connect to?")
  help: string | null;
  /** What the words call it ("3 connections (2 included)"); null: the label is used. */
  noun: { one: string; many: string } | null;
  /** per: the tier's hours × n. extra: + hoursEach × max(0, n − free). */
  mode: "per" | "extra";
  hoursEach: FeatureHours | null;       // extra mode only
  free: number;
  min: number;
  max: number;                          // 1: a yes/no question
  /** The counts a "not sure" is priced at; null: "not sure" isn't offered. */
  notSure: { low: number; typical: number; high: number } | null;
}
export interface SoftwareFeatureRecipeConfig {
  tierLabel: string; tierHelp: string | null;
  tiers: SoftwareFeatureTier[];         // [] : no tier question (an add-on of counts only)
  counts: SoftwareFeatureCount[];
  /** The tier a "not sure" is priced at; null: "not sure" isn't offered for the tier. */
  notSureTier: string | null;
  /** Any "not sure" answer scales the line's low and high hours, once (8000 and 13000 = 80% and 130%). */
  notSureWidenBp: { low: number; high: number };
  stage: FeatureStage;
  /** This feature brings its own base (a multi-company base): the estimate's base product isn't added. */
  replacesBase: boolean;
  resultNoun: { one: string; many: string };
}
export type RecipeConfig = RampRecipeConfig | AreaRecipeConfig | LinearRecipeConfig | CountRecipeConfig | SoftwareFeatureRecipeConfig;

// ---- 0.10: estimate rules (GET|POST {base}/v1/admin/estimate-rules) --------------------
/** A percentage of the feature work, asked once per estimate ("Brand styling": 10%–30%; "Fast track": 40%). */
export interface ModifierRuleWire {
  id: string; label: string;
  /** What the public tool asks ("Do you want a custom design?"). */
  question: string;
  lowBp: BasisPoints; pointBp: BasisPoints; highBp: BasisPoints;
  /** false: kept as its own line for staff, spread over the feature lines on everything a customer sees. */
  shownToCustomer: boolean;
  /** Asked on the public tool. false: staff add it. */
  public: boolean;
}
export type RecurringRuleWire = {
  id: string; label: string;
  termMonths: number | null;
  /** Below this one-time price the first term is required; null: never required. */
  requiredFirstTermBelowCents: Cents | null;
} & (
  | {
      kind: "percent_of_one_time";
      /** A year of it is this share of the one-time price, before tax; never below the floor a month. */
      yearlyBp: BasisPoints; floorMonthlyCents: Cents;
      /** Hours of changes included per whole floor a month. */
      includedChangeHoursPerFloor: number;
      /**
       * true: it follows the price AFTER a staff discount. Absent or false
       * (owner default B): the one-time price before any discount, so a
       * discount lowers the build, never the upkeep.
       */
      afterDiscount?: boolean;
      auto: true;                       // on every estimate
    }
  | { kind: "per_unit_monthly"; monthlyCentsEach: Cents; unit: { one: string; many: string }; auto: false }   // staff add it
);
export interface StarterRuleWire {
  /** A starter's feature lines are all on these tiers, with nothing beyond them. */
  tierKeys: string[];
  allowsModifiers: boolean;
  /** {price}, {upkeepFloor}, {months}, {warrantyDays}, {requiredBelow}, {upkeepTerm}; never {rate}. */
  publicWording: string;
  /** {price}, {rate}, {upkeepFloor}, {months}, {warrantyDays}, {requiredBelow}, {upkeepTerm}. */
  quoteWording: string;
}
export interface EstimateRulesWire {
  modifiers: ModifierRuleWire[];
  /** Added at its first tier to every estimate with a feature line, unless a feature replaces it. */
  baseProductId: string | null;
  minimum: { amountCents: Cents; label: string; starter: StarterRuleWire | null } | null;
  recurring: RecurringRuleWire[];
  /** The rate changes are billed at ({rate}); a price, not a cost. */
  changeRateCents: Cents | null;
  warrantyDays: number | null;
  /** Ask the public how the software will be used, and how many companies. */
  askUseType: boolean;
  askCompanyBand: boolean;
}
export interface EstimateRulesResponse { rules: EstimateRulesWire }
/** A modifier as an estimate applied it (a "not sure" is priced from 0 at the low end). */
export interface AppliedModifierWire { id: string; label: string; lowBp: BasisPoints; pointBp: BasisPoints; highBp: BasisPoints; shownToCustomer: boolean }
/** One monthly line on an estimate (staff and the event snapshot), low, point and high. */
export interface EstimateRecurringWire {
  ruleId: string; label: string; kind: "percent_of_one_time" | "per_unit_monthly";
  /** A per-unit line's count and unit words; null otherwise. */
  units: number | null;
  unit: { one: string; many: string } | null;
  monthlyLow: Cents; monthly: Cents; monthlyHigh: Cents;
  includedChangeHours: { low: number; high: number } | null;
  termMonths: number | null;
  /** On the staff detail and a `quote.sent` snapshot, decided at the final price (after the discount, discount or not), as the quote decides it; "if_under" while a line is priced on the call. */
  required: "yes" | "no" | "if_under";
  requiredBelowCents: Cents | null;
  /** In the event snapshot only: nothing is priced here yet, so no amount ($0) and never required. Absent otherwise. */
  pending?: true;
}

export interface RecipeInfo {
  key: RecipeKey; label: string; description: string; primaryKey: string;
  bases: Array<{ key: string; label: string }>;     // supplyBasesFor(recipe) with labels ("per ft of ramp", "per item", "once per job")
  photoReading: boolean;
}

export interface SupplyWire {
  id: string; name: string; unitType: UnitType;
  unitCost: Cents | null;                // null without costs.view
  supplier: string | null; sku: string | null; note: string | null;
  isActive: boolean; usedBy: Array<{ id: string; name: string }>;
  externalRef: string | null;            // the host's own reference (a SKU or service code), when it syncs this supply
  managedExternally: boolean;            // true: the cost comes from the host's own price list; the admin can't change it
  createdAt: Instant; updatedAt: Instant;
}
export interface SupplyInput { name: string; unitType: UnitType; unitCost: Cents; supplier?: string | null; sku?: string | null; note?: string | null }
export type SupplyPatch = Partial<SupplyInput>;
export interface SupplyMutationResponse { supply: SupplyWire; affectedProducts: Array<{ id: string; name: string }> }

export interface ProductSupplyWire {
  assignmentId: string; supplyId: string; name: string; unitType: UnitType;
  unitCost: Cents | null;                // null without costs.view
  quantityMilli: number; per: string | null; perLabel: string; sortOrder: number;
  roundUp: boolean;                      // bought whole: 5.25 posts are priced as 6
}
export interface AttachSupplyBody { supplyId: string; quantityMilli: number; per?: string; sortOrder?: number; roundUp?: boolean }
export interface UpdateAttachmentBody { quantityMilli?: number; per?: string; sortOrder?: number; roundUp?: boolean }

export interface AdminOptionValue { id: string; label: string; priceModifier: Cents; isDefault: boolean; sortOrder: number }
export interface AdminOption { id: string; name: string; optionType: string; showInEstimator: boolean; sortOrder: number; values: AdminOptionValue[] }
export interface OptionInput { name: string; optionType?: string; showInEstimator?: boolean; sortOrder?: number }
export type OptionPatch = Partial<OptionInput>;
export interface OptionValueInput { label: string; priceModifier?: Cents; isDefault?: boolean; sortOrder?: number }
export type OptionValuePatch = Partial<Omit<OptionValueInput, "isDefault">>;

export interface AdminProduct {
  id: string; name: string; category: string | null; description: string | null;
  recipe: RecipeKey; recipeInfo: RecipeInfo; recipeConfig: RecipeConfig;
  fields: CustomerField[];               // exactly what the customer is asked
  allowMultiple: boolean; multipleLabel: string | null; maxQuantity: number;
  supplies: ProductSupplyWire[];
  labor: { hoursPerUnitMilli: number; setupHoursMilli: number; rateCents: Cents | null; effectiveRateCents: Cents | null };   // rates null without costs.view
  wasteBp: BasisPoints | null; pricingBasis: PricingBasis; markupBp: BasisPoints | null; marginBp: BasisPoints | null;   // null without costs.view
  minimumCharge: Cents;
  rangeMode: RangeMode; contingencyBp: BasisPoints | null; estimateLowBp: BasisPoints; estimateHighBp: BasisPoints;
  example: ProductExample | null;        // the price at an everyday answer ("3 steps"), for the list; null for price-by-quote
  lumpCosts: { basePrice: Cents; pricePerSqFt: Cents | null; pricePerLinearFt: Cents | null; laborCost: Cents } | null;   // null without costs.view
  showInEstimator: boolean; isEstimatable: boolean; sortOrder: number; isActive: boolean;
  options: AdminOption[];
  createdAt: Instant; updatedAt: Instant;
}
export interface ProductInput {
  name: string; category?: string | null; description?: string | null;
  recipe: RecipeKey; recipeConfig?: Partial<RecipeConfig>;
  allowMultiple?: boolean; multipleLabel?: string | null; maxQuantity?: number;
  laborHoursPerUnitMilli?: number; laborSetupHoursMilli?: number; laborRateCents?: Cents | null;
  wasteBp?: BasisPoints; pricingBasis?: PricingBasis; markupBp?: BasisPoints; marginBp?: BasisPoints;
  minimumCharge?: Cents;
  rangeMode?: RangeMode; contingencyBp?: BasisPoints | null; estimateLowBp?: BasisPoints; estimateHighBp?: BasisPoints;
  basePrice?: Cents; pricePerSqFt?: Cents | null; pricePerLinearFt?: Cents | null; laborCost?: Cents;
  showInEstimator?: boolean; isEstimatable?: boolean; sortOrder?: number;
}
export type ProductPatch = Partial<ProductInput>;
export interface ProductExample {
  label: string;                         // "3 steps", "10 ft × 10 ft"
  price: Cents;                          // the point price at that answer
  marginBp: BasisPoints | null;          // null without costs.view
}

export interface ProductDraft extends ProductPatch {
  supplies?: Array<{ supplyId: string; quantityMilli: number; per: string; roundUp?: boolean }>;   // replaces the product's, in the preview only
  options?: Array<{ name: string; values: Array<{ label: string; priceModifier: Cents; isDefault?: boolean }> }>;
}
export interface PreviewBody {
  productId?: string | null; draft?: ProductDraft | null;
  inputs?: CustomerInputs | null; quantity?: number; optionValueIds?: string[];   // draft options are chosen by their default
}
export interface CostLine {
  kind: "supply" | "lump" | "waste" | "labor" | "setup" | "markup" | "margin" | "option" | "minimum";
  label: string; quantity: number | null; unit: string | null; unitCost: Cents | null; amount: Cents;
}
export interface PriceBreakdown {
  low: Cents; point: Cents; high: Cents; cost: Cents; marginBp: BasisPoints; minimumApplied: boolean;
  lines: CostLine[];
}
export interface PreviewResponse {
  fields: CustomerField[];
  status: "priced" | "needs_inputs" | "quote_only";
  missing: string[];
  customerView: PublicPrice | null;      // exactly what the customer would see
  breakdown: PriceBreakdown | null;      // null without costs.view
}
export interface SampleCatalogResponse { products: number; supplies: number }

export interface Correction { field: string; label: string; from: number; to: number | null }
export interface ReadingWire {
  takeoffId: string; status: "read" | "unreadable"; confidence: Confidence;
  lines: string[]; suggested: CustomerInputs; heightRangeIn: { low: number; high: number } | null;
  model: string | null; costMicros: number | null;   // costMicros null without costs.view
  createdAt: Instant;
}
export interface EstimateLineWire {
  id: string; productId: string | null; description: string;
  recipe: RecipeKey | null; inputs: CustomerInputs | null; inputsSummary: string | null;
  explanation: string[]; assumption: string | null; reasons: string[];
  quantity: number; unitPrice: Cents; laborPrice: Cents;
  total: Cents; lowTotal: Cents; highTotal: Cents; priceOverridden: boolean;
  options: Array<{ optionId: string; optionName: string; valueId: string; valueLabel: string; priceModifier: Cents }>;
  reading: ReadingWire | null;
  corrections: Correction[];
  cost: Cents | null;                    // null without costs.view
  notes: string | null; sortOrder: number;
  /** 0.10, software-feature lines only: the hours at each end; null without costs.view. Absent on other lines. */
  hours?: FeatureHours | null;
  /** 0.10, software-feature lines only. */
  stage?: FeatureStage;
  /** 0.10, estimate-level lines only (read-only: change the estimate's modifiers or minimum). Absent on ordinary lines. */
  kind?: "modifier" | "minimum";
  modifierId?: string | null;
  shownToCustomer?: boolean;
}
export interface EstimatePhoto { id: string; url: string; width: number; height: number; source: "public" | "staff"; takeoffId: string | null; createdAt: Instant }
export interface LinkedVisit { id: string; when: string; status: string; url: string | null }
export interface LinkedInvoice { id: string; number: string; status: string; url: string | null }
export type EstimateAction =
  | "edit" | "send" | "resend" | "revise" | "mark_accepted" | "mark_declined" | "reopen"
  | "copy_link" | "archive" | "unarchive" | "duplicate" | "convert" | "book_visit";
export interface EstimateSnapshot {
  id: string; number: string; status: EstimateStatus; source: EstimateSource;
  customerName: string | null; customerEmail: string | null; customerPhone: string | null;
  jobAddress: string | null; notes: string | null;
  currency: string; subtotal: Cents; discount: Cents; taxRateBp: BasisPoints; taxAmount: Cents; total: Cents;
  rangeLow: Cents; rangeHigh: Cents; rangeReasons: string[];
  validUntil: Instant | null; sentAt: Instant | null; viewedAt: Instant | null; respondedAt: Instant | null;
  approvedAt: Instant | null; rejectedAt: Instant | null; expiredAt: Instant | null; convertedAt: Instant | null;
  archivedAt: Instant | null;
  responseName: string | null; responseNote: string | null; quoteMessage: string | null; quoteSequence: number;
  photoCount: number;
  /** A hidden adjustment is already spread over the feature lines (`foldHiddenAdjustments`). */
  lines: Array<{ description: string; inputsSummary: string | null; quantity: number; total: Cents; lowTotal: Cents; highTotal: Cents;
                 options: string[]; assumption: string | null;
                 /** 0.10: an estimate-level line. Absent on an ordinary line. */
                 kind?: "modifier" | "minimum";
                 /** 0.10, on an estimate made under rules: every count within what's included ($0), or priced on the call. Absent otherwise. */
                 included?: true; onCall?: true }>;
  createdAt: Instant; updatedAt: Instant;
  /** 0.10, each only when set: the monthly lines, the starter's quote wording (only when the estimate is one), and the two answers. */
  recurring?: EstimateRecurringWire[];
  starter?: string;
  /**
   * 0.11.0: the starter's PUBLIC wording, filled in from the estimate's own
   * terms: what the visitor saw on the price card, never the change rate.
   * Only beside `starter`. `starter` is the quote's wording, for the office
   * and for a quote a customer was sent; what a customer reads before that
   * (the lead's copy) takes this one.
   */
  publicStarter?: string;
  useType?: UseType;
  customerCompanyBand?: CustomerCompanyBand;
  /** 0.10: the warranty days the estimate's terms name (as when it was made), when set. */
  warrantyDays?: number;
  /** 0.10: lines priced on the call, "part" or "all" (`PublicEstimatePrice.onCall`). Absent for none. */
  onCall?: "part" | "all";
}
export interface EstimateDetail extends Omit<EstimateSnapshot, "lines" | "publicStarter"> {
  internalNotes: string | null;
  cost: Cents | null; marginBp: BasisPoints | null;   // null without costs.view
  lines: EstimateLineWire[];
  photos: EstimatePhoto[];
  actions: EstimateAction[];
  sendWarnings: string[];                // before "Send quote": each line still showing a range, and what it is priced at
  links: { bookVisitUrl: string | null; visits: LinkedVisit[]; invoice: LinkedInvoice | null };
  timeline: Array<{ at: Instant; label: string }>;   // "Lead received", "Quote sent", "Viewed", "Accepted by Pat Lee", …
  // 0.7, past records: when and by whom an estimate made on an earlier day
  // was typed in (null when made the day it happened).
  enteredAt: Instant | null; enteredBy: string | null;
  // 0.10, present only on an estimate made under estimate rules (or given
  // them by staff): its modifiers, minimum and monthly total. `recurring`,
  // `starter`, `useType` and `customerCompanyBand` come from the snapshot's
  // fields, each only when set.
  modifiers?: AppliedModifierWire[];
  minimumCents?: Cents | null;
  monthly?: { low: Cents; point: Cents; high: Cents };
  licensedOnTheCall?: boolean;
}
export interface EstimateListRow {
  id: string; number: string; status: EstimateStatus; source: EstimateSource;
  customerName: string | null; customerEmail: string | null; jobAddress: string | null;
  total: Cents; rangeLow: Cents; rangeHigh: Cents; currency: string;
  photoCount: number; hasReading: boolean;
  validUntil: Instant | null; archivedAt: Instant | null; createdAt: Instant; updatedAt: Instant;
  /** 0.10, each only when set. */
  useType?: UseType;
  customerCompanyBand?: CustomerCompanyBand;
}
export type EstimateFilter = "all" | "leads" | "drafts" | "sent" | "accepted" | "declined" | "expired" | "converted" | "archived";
export interface EstimateListResponse { estimates: EstimateListRow[]; nextCursor: string | null; counts: Record<EstimateFilter, number> }

export interface LineInput {
  productId?: string | null; description?: string;   // a product line takes the product's name by default; a free line needs one
  inputs?: CustomerInputs | null; quantity?: number; optionValueIds?: string[];
  unitPrice?: Cents | null; laborPrice?: Cents; notes?: string | null;
}
export type LinePatch = Partial<LineInput>;
export interface CreateEstimateBody {
  customerName?: string | null; customerEmail?: string | null; customerPhone?: string | null;
  jobAddress?: string | null; notes?: string | null; internalNotes?: string | null;
  discount?: Cents; taxRateBp?: BasisPoints;
  items?: LineInput[];                   // may be empty: an empty draft to fill in
  /** 0.10 (estimate rules): staff may apply any modifier in the rules, hidden ones included. */
  modifiers?: ModifierAnswer[];
  useType?: UseType;
  customerCompanyBand?: CustomerCompanyBand;
}
export interface EstimatePatch {
  customerName?: string | null; customerEmail?: string | null; customerPhone?: string | null;
  jobAddress?: string | null; notes?: string | null; internalNotes?: string | null;
  discount?: Cents; taxRateBp?: BasisPoints;
  // 0.10: set by staff on a draft. Modifiers, the minimum and the monthly
  // lines re-price the estimate (its adjustment lines are rewritten).
  useType?: UseType | null;
  customerCompanyBand?: CustomerCompanyBand | null;
  modifiers?: ModifierAnswer[];
  /** null: no minimum on this estimate. */
  minimumCents?: Cents | null;
  /** The monthly lines, by rule id (a per-unit rule takes `units`); replaces the estimate's list. */
  recurring?: Array<{ ruleId: string; units?: number }>;
}
export interface SendQuoteBody { validDays?: number; message?: string | null }
export interface StatusBody { status: "approved" | "rejected" | "draft"; note?: string | null; notify?: boolean }
export interface EstimateMutationResponse { estimate: EstimateDetail; warnings: string[] }
export interface QuoteLinkResponse { url: string }
export interface ConvertResponse { invoice: LinkedInvoice; estimate: EstimateDetail }
export interface ExpireResponse { expired: number }

export interface KeyWire {
  id: string; label: string; keyPrefix: string; allowedOrigins: string[];
  revokedAt: Instant | null; lastUsedAt: Instant | null; createdAt: Instant;
}
export interface IssueKeyBody { label: string; allowedOrigins?: string[] }
export interface IssuedKeyResponse { key: KeyWire; plaintext: string }   // the only time the key is shown
export interface UpdateKeyBody { label?: string; allowedOrigins?: string[] }
