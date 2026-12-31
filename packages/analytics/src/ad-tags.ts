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
  | "pinterestTagId";

export const AD_TAG_FIELDS: readonly AdTagField[] = [
  "metaPixelId",
  "ga4MeasurementId",
  "googleAdsId",
  "googleAdsPurchaseLabel",
  "googleAdsSignUpLabel",
  "googleAdsLeadLabel",
  "tiktokPixelId",
  "pinterestTagId",
];

/** Which Google Ads conversion-label field backs which `AdConversionKind`, in the order `./ads`' `CONVERSION_KINDS` uses. */
export const GOOGLE_ADS_LABEL_FIELD_FOR_KIND: Readonly<Record<AdConversionKind, AdTagField>> = {
  purchase: "googleAdsPurchaseLabel",
  sign_up: "googleAdsSignUpLabel",
  lead: "googleAdsLeadLabel",
};

const GOOGLE_ADS_LABEL_FIELDS: readonly AdTagField[] = ["googleAdsPurchaseLabel", "googleAdsSignUpLabel", "googleAdsLeadLabel"];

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
};

export const LABEL_NEEDS_ADS_ID_MESSAGE = "Add the Google Ads tag ID (AW-…) too. The label only works with it.";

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
  return {
    metaPixelId: pick("metaPixelId"),
    ga4MeasurementId: pick("ga4MeasurementId"),
    googleAdsId,
    googleAdsPurchaseLabel: googleAdsId ? pick("googleAdsPurchaseLabel") : null,
    googleAdsSignUpLabel: googleAdsId ? pick("googleAdsSignUpLabel") : null,
    googleAdsLeadLabel: googleAdsId ? pick("googleAdsLeadLabel") : null,
    tiktokPixelId: pick("tiktokPixelId"),
    pinterestTagId: pick("pinterestTagId"),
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
