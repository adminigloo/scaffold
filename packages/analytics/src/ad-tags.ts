/**
 * Ad-tag ID formats (0.9, w5) — pure, zero-dependency, like `./ad-shared`:
 * the admin form's inline errors and `getAdTagIds`' re-validation of a saved
 * row read the SAME rules, so neither can drift from the other. Ported from
 * TrailDek's src/lib/tracking/ids.ts.
 *
 * Six fields, not the four of `./ads`' `AdPlatform`: "google" there is one
 * script tag that takes a GA4 id and/or a Google Ads id together; here they
 * are three separate, independently validated settings (a GA4 property, a
 * Google Ads account, and that account's purchase conversion label), because
 * an admin typing them in one at a time needs its own error for each.
 *
 * Every field may also be left empty: an empty ID means that platform's tag
 * (or server send) never runs.
 */

export type AdTagField = "metaPixelId" | "ga4MeasurementId" | "googleAdsId" | "googleAdsPurchaseLabel" | "tiktokPixelId" | "pinterestTagId";

export const AD_TAG_FIELDS: readonly AdTagField[] = ["metaPixelId", "ga4MeasurementId", "googleAdsId", "googleAdsPurchaseLabel", "tiktokPixelId", "pinterestTagId"];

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
  if (!errors.googleAdsPurchaseLabel && values.googleAdsPurchaseLabel.trim() && !values.googleAdsId.trim()) {
    errors.googleAdsPurchaseLabel = LABEL_NEEDS_ADS_ID_MESSAGE;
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
 * empty, non-text or badly formed values become null, and a purchase label
 * without its Google Ads ID is dropped.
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
    tiktokPixelId: pick("tiktokPixelId"),
    pinterestTagId: pick("pinterestTagId"),
  };
}
