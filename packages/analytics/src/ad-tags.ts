/**
 * Ad-tag ID formats (0.9, w5) — pure, zero-dependency, like `./ad-shared`:
 * the admin form's inline errors and `getAdTagIds`' re-validation of a saved
 * row read the SAME rules, so neither can drift from the other. Ported from
 * TrailDek's src/lib/tracking/ids.ts.
 *
 * Eight fields, not the four of `./ads`' `AdPlatform`: "google" there is one
 * script tag that takes a GA4 id and/or a Google Ads id together; here they
 * are several separate, independently validated settings (a GA4 property, a
 * Google Ads account, and that account's purchase/sign-up/lead conversion
 * labels — one per `AdConversionKind` `./ad-shared` and `./ads` already
 * fire), because an admin typing them in one at a time needs its own error
 * for each, and `./ads`' `<AdTags googleConversions>` takes one `send_to`
 * value per kind.
 *
 * Every field may also be left empty: an empty ID means that platform's tag
 * (or server send) never runs.
 */

import type { AdConversionKind } from "./ad-shared.js";

export type AdTagField =
  | "metaPixelId"
  | "ga4MeasurementId"
  | "googleAdsId"
  | "googleAdsPurchaseLabel"
  | "googleAdsSignUpLabel"
  | "googleAdsLeadLabel"
  | "tiktokPixelId"
  | "pinterestTagId"
  | "linkedinPartnerId"
  | "linkedinPurchaseConversionId"
  | "linkedinSignUpConversionId"
  | "linkedinLeadConversionId"
  | "linkedinPurchaseCapiConversionId"
  | "linkedinSignUpCapiConversionId"
  | "linkedinLeadCapiConversionId";

export const AD_TAG_FIELDS: readonly AdTagField[] = [
  "metaPixelId",
  "ga4MeasurementId",
  "googleAdsId",
  "googleAdsPurchaseLabel",
  "googleAdsSignUpLabel",
  "googleAdsLeadLabel",
  "tiktokPixelId",
  "pinterestTagId",
  "linkedinPartnerId",
  "linkedinPurchaseConversionId",
  "linkedinSignUpConversionId",
  "linkedinLeadConversionId",
  "linkedinPurchaseCapiConversionId",
  "linkedinSignUpCapiConversionId",
  "linkedinLeadCapiConversionId",
];

/** Which Google Ads conversion-label field backs which `AdConversionKind`, in the order `./ads`' `CONVERSION_KINDS` uses. */
export const GOOGLE_ADS_LABEL_FIELD_FOR_KIND: Readonly<Record<AdConversionKind, AdTagField>> = {
  purchase: "googleAdsPurchaseLabel",
  sign_up: "googleAdsSignUpLabel",
  lead: "googleAdsLeadLabel",
};

const GOOGLE_ADS_LABEL_FIELDS: readonly AdTagField[] = ["googleAdsPurchaseLabel", "googleAdsSignUpLabel", "googleAdsLeadLabel"];

/**
 * Which LinkedIn conversion-rule-id field backs which `AdConversionKind` (0.10,
 * w+linkedin). Unlike Meta/TikTok/GA4's one pixel/property id for every kind,
 * LinkedIn requires a SEPARATE conversion rule — created by hand in Campaign
 * Manager (Ad Account → Measurement → Conversion tracking) or via the
 * `/conversions` API — per event type, each with its own numeric id:
 * https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads-reporting/conversions-api
 *
 * This is the INSIGHT TAG half only (the browser pixel's `conversion_id`,
 * `./ads`' `<AdTags linkedinConversions>` prop) — see
 * `LINKEDIN_CAPI_CONVERSION_ID_FIELD_FOR_KIND` below for the server half,
 * and why they are now two different fields per kind, not one shared id.
 */
export const LINKEDIN_CONVERSION_ID_FIELD_FOR_KIND: Readonly<Record<AdConversionKind, AdTagField>> = {
  purchase: "linkedinPurchaseConversionId",
  sign_up: "linkedinSignUpConversionId",
  lead: "linkedinLeadConversionId",
};

const LINKEDIN_CONVERSION_ID_FIELDS: readonly AdTagField[] = ["linkedinPurchaseConversionId", "linkedinSignUpConversionId", "linkedinLeadConversionId"];

/**
 * Which LinkedIn CONVERSIONS API conversion-rule-id field backs which
 * `AdConversionKind` (0.10) — the SERVER half,
 * `./server-conversions`' `ServerConversionIds.linkedin`
 * (`toLinkedInCapiConversions`'s result).
 *
 * This used to be the SAME id as `LINKEDIN_CONVERSION_ID_FIELD_FOR_KIND`
 * above (one conversion rule, fired from both the browser and the server).
 * That was wrong: LinkedIn's own deduplication doc requires a SEPARATE
 * conversion rule PER DATA SOURCE (one created for the Insight Tag, one
 * created with `conversionMethod: "CONVERSIONS_API"`), paired only by a
 * shared `eventId` — never by sharing the rule id itself:
 * https://learn.microsoft.com/en-us/linkedin/marketing/conversions/deduplication
 * ("For any conversion that you want to send through multiple methods...
 * you must create a conversion rule for EACH data source (browser and
 * server)... we discard the duplicate event [by eventId] and only count
 * the conversion once.") The Conversions API's own rule-creation call
 * confirms a rule is created with exactly one `conversionMethod`:
 * https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads-reporting/conversions-api
 * ("set `conversionMethod` to `CONVERSIONS_API` for streaming conversion
 * events through API").
 *
 * Not independently verified against a live account: whether LinkedIn
 * silently drops (rather than errors on) a `/conversionEvents` call against
 * a rule that was created for the Insight Tag instead. Treat the two ids
 * as never interchangeable regardless — create one rule of each kind.
 */
export const LINKEDIN_CAPI_CONVERSION_ID_FIELD_FOR_KIND: Readonly<Record<AdConversionKind, AdTagField>> = {
  purchase: "linkedinPurchaseCapiConversionId",
  sign_up: "linkedinSignUpCapiConversionId",
  lead: "linkedinLeadCapiConversionId",
};

export const AD_TAG_FIELD_RULES: Readonly<Record<AdTagField, { pattern: RegExp; message: string }>> = {
  metaPixelId: {
    pattern: /^\d{8,20}$/,
    message: "A Meta Pixel ID is 8 to 20 numbers, with no letters or spaces.",
  },
  ga4MeasurementId: {
    pattern: /^G-[A-Z0-9]{4,20}$/i,
    message: 'A GA4 Measurement ID starts with "G-", like G-AB12CD34EF.',
  },
  googleAdsId: {
    pattern: /^AW-\d{6,15}$/,
    message: 'A Google Ads tag ID starts with "AW-", like AW-123456789.',
  },
  googleAdsPurchaseLabel: {
    pattern: /^[A-Za-z0-9_-]{4,64}$/,
    message: "A conversion label is letters, numbers, dashes and underscores only.",
  },
  googleAdsSignUpLabel: {
    pattern: /^[A-Za-z0-9_-]{4,64}$/,
    message: "A conversion label is letters, numbers, dashes and underscores only.",
  },
  googleAdsLeadLabel: {
    pattern: /^[A-Za-z0-9_-]{4,64}$/,
    message: "A conversion label is letters, numbers, dashes and underscores only.",
  },
  tiktokPixelId: {
    // TikTok's pixel codes are about 20 capital letters and numbers.
    pattern: /^[A-Z0-9]{16,24}$/i,
    message: "A TikTok Pixel ID is about 20 capital letters and numbers, with no spaces.",
  },
  pinterestTagId: {
    pattern: /^\d{8,20}$/,
    message: "A Pinterest Tag ID is 8 to 20 numbers, with no letters or spaces.",
  },
  // 0.10 (w+linkedin): the Partner ID Campaign Manager shows under the Insight
  // Tag is plain digits (examples throughout LinkedIn's own docs: "12345",
  // "5041322"); its exact length isn't documented, so this is deliberately as
  // loose as Meta's/Pinterest's own numeric-id rule. Not verified against a
  // live account.
  linkedinPartnerId: {
    pattern: /^\d{4,15}$/,
    message: "A LinkedIn Partner ID is numbers only, as Campaign Manager shows it under the Insight Tag.",
  },
  // A conversion rule's id, from its Campaign Manager URL or the `id` field
  // `POST /conversions` returns (examples in LinkedIn's docs: "104012",
  // "123") — plain digits, not the "urn:lla:llaPartnerConversion:…" wrapper
  // ./server-conversions builds from it.
  linkedinPurchaseConversionId: {
    pattern: /^\d{1,15}$/,
    message: "A LinkedIn conversion ID is numbers only, from that conversion rule in Campaign Manager.",
  },
  linkedinSignUpConversionId: {
    pattern: /^\d{1,15}$/,
    message: "A LinkedIn conversion ID is numbers only, from that conversion rule in Campaign Manager.",
  },
  linkedinLeadConversionId: {
    pattern: /^\d{1,15}$/,
    message: "A LinkedIn conversion ID is numbers only, from that conversion rule in Campaign Manager.",
  },
  // 0.10: the CONVERSIONS API's own conversion
  // rule id — a SEPARATE rule from linkedinPurchaseConversionId etc. above,
  // per LinkedIn's deduplication doc (see
  // LINKEDIN_CAPI_CONVERSION_ID_FIELD_FOR_KIND's doc comment). Same id
  // format (plain digits from Campaign Manager or the rule's `id` field),
  // but NOT gated on linkedinPartnerId: the Conversions API send doesn't
  // need the Insight Tag's Partner ID at all, only its own access token
  // (LINKEDIN_CAPI_ACCESS_TOKEN) — see adTagFieldErrors below.
  linkedinPurchaseCapiConversionId: {
    pattern: /^\d{1,15}$/,
    message: "A LinkedIn Conversions API conversion ID is numbers only, from that conversion rule in Campaign Manager — a separate rule from the Insight Tag one above.",
  },
  linkedinSignUpCapiConversionId: {
    pattern: /^\d{1,15}$/,
    message: "A LinkedIn Conversions API conversion ID is numbers only, from that conversion rule in Campaign Manager — a separate rule from the Insight Tag one above.",
  },
  linkedinLeadCapiConversionId: {
    pattern: /^\d{1,15}$/,
    message: "A LinkedIn Conversions API conversion ID is numbers only, from that conversion rule in Campaign Manager — a separate rule from the Insight Tag one above.",
  },
};

export const LABEL_NEEDS_ADS_ID_MESSAGE = "Add the Google Ads tag ID (AW-…) too. The label only works with it.";
export const LINKEDIN_CONVERSION_NEEDS_PARTNER_ID_MESSAGE = "Add the LinkedIn Partner ID too. A conversion ID only works with it.";

/** Field → plain-words error for every value that doesn't fit its format, for the admin form's inline errors as the owner types. */
export function adTagFieldErrors(values: Readonly<Record<AdTagField, string>>): Partial<Record<AdTagField, string>> {
  const errors: Partial<Record<AdTagField, string>> = {};
  for (const field of AD_TAG_FIELDS) {
    const value = values[field].trim();
    if (value && !AD_TAG_FIELD_RULES[field].pattern.test(value)) errors[field] = AD_TAG_FIELD_RULES[field].message;
  }
  for (const field of GOOGLE_ADS_LABEL_FIELDS) {
    if (!errors[field] && values[field].trim() && !values.googleAdsId.trim()) errors[field] = LABEL_NEEDS_ADS_ID_MESSAGE;
  }
  for (const field of LINKEDIN_CONVERSION_ID_FIELDS) {
    if (!errors[field] && values[field].trim() && !values.linkedinPartnerId.trim()) errors[field] = LINKEDIN_CONVERSION_NEEDS_PARTNER_ID_MESSAGE;
  }
  return errors;
}

/** What the storefront (or the server send) gets: an ID, or null when that tag must not load or send. */
export type PublicAdTagIds = Record<AdTagField, string | null>;

export const NO_AD_TAG_IDS: PublicAdTagIds = {
  metaPixelId: null,
  ga4MeasurementId: null,
  googleAdsId: null,
  googleAdsPurchaseLabel: null,
  googleAdsSignUpLabel: null,
  googleAdsLeadLabel: null,
  tiktokPixelId: null,
  pinterestTagId: null,
  linkedinPartnerId: null,
  linkedinPurchaseConversionId: null,
  linkedinSignUpConversionId: null,
  linkedinLeadConversionId: null,
  linkedinPurchaseCapiConversionId: null,
  linkedinSignUpCapiConversionId: null,
  linkedinLeadCapiConversionId: null,
};

/**
 * Saved settings → the public ID set. All nulls when the master switch is
 * off or this isn't a live deployment (local dev and previews must never
 * send test traffic to the ad accounts: pass `isLocalRun()` from
 * `@adminigloo/env`, or your own deployment check, as `nonProduction`). Each
 * ID is checked against its format again here — a stored value is only
 * trusted as far as that, never because it came from the database — so
 * empty, non-text or badly formed values become null, and a conversion
 * label without its Google Ads ID is dropped.
 */
export function toPublicAdIds(settings: { enabled: boolean } & Record<AdTagField, unknown>, options: { nonProduction: boolean }): PublicAdTagIds {
  if (settings.enabled !== true || options.nonProduction) return NO_AD_TAG_IDS;
  const pick = (field: AdTagField): string | null => {
    const value = settings[field];
    if (typeof value !== "string") return null;
    const id = value.trim();
    return id && AD_TAG_FIELD_RULES[field].pattern.test(id) ? id : null;
  };
  const googleAdsId = pick("googleAdsId");
  const linkedinPartnerId = pick("linkedinPartnerId");
  return {
    metaPixelId: pick("metaPixelId"),
    ga4MeasurementId: pick("ga4MeasurementId"),
    googleAdsId,
    googleAdsPurchaseLabel: googleAdsId ? pick("googleAdsPurchaseLabel") : null,
    googleAdsSignUpLabel: googleAdsId ? pick("googleAdsSignUpLabel") : null,
    googleAdsLeadLabel: googleAdsId ? pick("googleAdsLeadLabel") : null,
    tiktokPixelId: pick("tiktokPixelId"),
    pinterestTagId: pick("pinterestTagId"),
    linkedinPartnerId,
    linkedinPurchaseConversionId: linkedinPartnerId ? pick("linkedinPurchaseConversionId") : null,
    linkedinSignUpConversionId: linkedinPartnerId ? pick("linkedinSignUpConversionId") : null,
    linkedinLeadConversionId: linkedinPartnerId ? pick("linkedinLeadConversionId") : null,
    // The Conversions API ids need no Partner ID beside them (unlike the
    // three above) — the Insight Tag and the Conversions API are
    // independent integrations; a site can run the server-side send with
    // no Insight Tag installed at all. See AD_TAG_FIELD_RULES' doc comment.
    linkedinPurchaseCapiConversionId: pick("linkedinPurchaseCapiConversionId"),
    linkedinSignUpCapiConversionId: pick("linkedinSignUpCapiConversionId"),
    linkedinLeadCapiConversionId: pick("linkedinLeadCapiConversionId"),
  };
}

/**
 * The public ID set → `./ads`' `<AdTags googleConversions>` prop: one
 * `"AW-.../label"` `send_to` value per `AdConversionKind` that has both a
 * Google Ads ID and that kind's own label set (both already true of
 * anything `toPublicAdIds`/`getAdTagIds` hand back — this never re-validates,
 * only reshapes). A kind with no label configured is left out of the
 * result entirely, exactly like leaving it out of a hand-built object, so
 * `./ads`' own `current.googleConversions[kind]` lookup finds nothing and
 * that kind's Google Ads conversion simply doesn't fire (GA4's own event
 * still does, unconditionally — see `./ads`' `send()`).
 */
export function toGoogleAdsConversions(
  ids: Pick<PublicAdTagIds, "googleAdsId" | "googleAdsPurchaseLabel" | "googleAdsSignUpLabel" | "googleAdsLeadLabel">,
): Partial<Record<AdConversionKind, string>> {
  const result: Partial<Record<AdConversionKind, string>> = {};
  if (!ids.googleAdsId) return result;
  for (const [kind, field] of Object.entries(GOOGLE_ADS_LABEL_FIELD_FOR_KIND) as [AdConversionKind, AdTagField][]) {
    const label = ids[field as "googleAdsPurchaseLabel" | "googleAdsSignUpLabel" | "googleAdsLeadLabel"];
    if (label) result[kind] = `${ids.googleAdsId}/${label}`;
  }
  return result;
}

/**
 * The public ID set → the per-kind LinkedIn conversion rule id for the
 * INSIGHT TAG ONLY (0.10): `./ads`'
 * `<AdTags linkedinConversions>` prop takes this shape, to fire
 * `window.lintrk("track", { conversion_id, event_id })` from the browser.
 *
 * `./server-conversions`' `ServerConversionIds.linkedin` does NOT take this
 * — it takes `toLinkedInCapiConversions`'s result below, from a different
 * set of fields. The two used to share one id per kind; that was wrong (see
 * `LINKEDIN_CAPI_CONVERSION_ID_FIELD_FOR_KIND`'s doc comment for why).
 *
 * Unlike `toGoogleAdsConversions`, there's no combining step — each kind's
 * own id IS the whole value (LinkedIn's `conversion_id` doesn't need the
 * partner id folded in) — so this only drops a kind with no id of its own,
 * and returns nothing at all with no partner id (both already true of
 * anything `toPublicAdIds`/`getAdTagIds` hand back) — the Insight Tag never
 * loads without a Partner ID, so a conversion id with nothing to fire it
 * from is pointless to keep.
 */
export function toLinkedInConversions(
  ids: Pick<PublicAdTagIds, "linkedinPartnerId" | "linkedinPurchaseConversionId" | "linkedinSignUpConversionId" | "linkedinLeadConversionId">,
): Partial<Record<AdConversionKind, string>> {
  const result: Partial<Record<AdConversionKind, string>> = {};
  if (!ids.linkedinPartnerId) return result;
  for (const [kind, field] of Object.entries(LINKEDIN_CONVERSION_ID_FIELD_FOR_KIND) as [AdConversionKind, AdTagField][]) {
    const id = ids[field as "linkedinPurchaseConversionId" | "linkedinSignUpConversionId" | "linkedinLeadConversionId"];
    if (id) result[kind] = id;
  }
  return result;
}

/**
 * The public ID set → the per-kind LinkedIn CONVERSIONS API conversion rule
 * id (0.10) — `./server-conversions`'
 * `ServerConversionIds.linkedin` takes this shape, fed to
 * `buildLinkedInPayload`'s `conversion` URN. A SEPARATE rule from
 * `toLinkedInConversions`' Insight-Tag ids above, created with
 * `conversionMethod: "CONVERSIONS_API"` — see
 * `LINKEDIN_CAPI_CONVERSION_ID_FIELD_FOR_KIND`'s doc comment.
 *
 * Not gated on `linkedinPartnerId` (unlike `toLinkedInConversions`): the
 * Conversions API send is independent of the browser Insight Tag, so a site
 * with no Insight Tag installed at all can still send server-side, as long
 * as it has these ids and `LINKEDIN_CAPI_ACCESS_TOKEN`.
 */
export function toLinkedInCapiConversions(
  ids: Pick<PublicAdTagIds, "linkedinPurchaseCapiConversionId" | "linkedinSignUpCapiConversionId" | "linkedinLeadCapiConversionId">,
): Partial<Record<AdConversionKind, string>> {
  const result: Partial<Record<AdConversionKind, string>> = {};
  for (const [kind, field] of Object.entries(LINKEDIN_CAPI_CONVERSION_ID_FIELD_FOR_KIND) as [AdConversionKind, AdTagField][]) {
    const id = ids[field as "linkedinPurchaseCapiConversionId" | "linkedinSignUpCapiConversionId" | "linkedinLeadCapiConversionId"];
    if (id) result[kind] = id;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Hashed-email matching: OPT-IN, off until the privacy policy covers it (0.9)
// ---------------------------------------------------------------------------

/**
 * The ONE other setting that lives on the same one-row-per-tenant
 * `analytics_ad_tags` row as the IDs above, but isn't an ID: whether
 * `./server-conversions`' `sendServerConversion` may include a SHA-256 hash
 * of the customer's email — and, tied to the SAME switch (the conservative
 * reading of this bundle's own privacy clause, which names "hashed email,
 * IP, user agent" together as one disclosure, not three separate ones) —
 * the visitor's IP address and user agent, in its Meta/TikTok sends for
 * better match quality. OFF by default: turning this on is a privacy-policy
 * decision, not a code decision, so nothing here flips it on by itself.
 */
export interface AdPrivacySettings {
  readonly sendHashedEmail: boolean;
}

export const NO_AD_PRIVACY_SETTINGS: AdPrivacySettings = { sendHashedEmail: false };

/**
 * Saved settings → the live switch value. False whenever the master switch
 * is off or this isn't a live deployment — the SAME two gates
 * `toPublicAdIds` applies to every ID, so a preview deployment can never
 * send a real hashed email any more than it can send a real pixel ID.
 */
export function toAdPrivacySettings(settings: { enabled: boolean; sendHashedEmail?: unknown }, options: { nonProduction: boolean }): AdPrivacySettings {
  if (settings.enabled !== true || options.nonProduction) return NO_AD_PRIVACY_SETTINGS;
  return { sendHashedEmail: settings.sendHashedEmail === true };
}
