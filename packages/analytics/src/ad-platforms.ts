/**
 * Ad platforms (0.9, w2): which one a tagged visit came from, and the URL
 * tags that make an ad's own clicks land in the Paid Campaigns report under
 * the same name the ad spend import uses — so a campaign's spend and its
 * visits join up.
 *
 * Pure, zero-dependency: `./reports` (server) and `./dashboard` (client)
 * both import this one definition, the same way both already share
 * `./sources`. The platform list matches `analytics_ad_spend_daily`'s
 * `platform` column.
 */

/** Platforms `analytics_ad_spend_daily` can carry spend for. */
export const AD_PLATFORMS = ["meta", "tiktok", "google", "pinterest", "linkedin"] as const;

export type AdPlatform = (typeof AD_PLATFORMS)[number];

/** A visit's or a spend row's platform: one of the ad platforms, or "other" for anything else (untagged, or a platform with no import yet). */
export type ReportPlatform = AdPlatform | "other";

export const PLATFORM_LABELS: Record<ReportPlatform, string> = {
  meta: "Meta (Facebook + Instagram)",
  tiktok: "TikTok",
  google: "Google",
  pinterest: "Pinterest",
  linkedin: "LinkedIn",
  other: "Other / untagged",
};

export function isAdPlatform(value: string): value is AdPlatform {
  return (AD_PLATFORMS as readonly string[]).includes(value);
}

/**
 * utm_source values each platform's ads are tagged with. Meta's own
 * {{site_source_name}} macro gives fb, ig, an (Audience Network) or msg;
 * people also type facebook, instagram or meta by hand. An "_ads"/"-ads"
 * ending (facebook_ads, googleads — both already read as `paid` by
 * `classifySource`) is stripped before the lookup.
 */
const SOURCE_TO_PLATFORM: Record<string, AdPlatform> = {
  facebook: "meta",
  fb: "meta",
  instagram: "meta",
  ig: "meta",
  meta: "meta",
  an: "meta",
  messenger: "meta",
  msg: "meta",
  tiktok: "tiktok",
  google: "google",
  adwords: "google",
  youtube: "google",
  pinterest: "pinterest",
  // 0.10 (w+linkedin): "li" is how some hand-built links abbreviate it; LinkedIn's own ad
  // click has no {{site_source_name}}-style macro that fills utm_source automatically
  // (unlike Meta's), so this only ever matches a utm_source someone typed by hand.
  linkedin: "linkedin",
  linkedin_ads: "linkedin",
  li: "linkedin",
};

/**
 * Which platform a visit or a spend row belongs to, read from a utm_source
 * (or, for spend, the platform column it was imported/entered under). Case
 * and surrounding spaces don't matter. Anything else, or none, is "other".
 */
export function platformFromUtmSource(utmSource: string | null | undefined): ReportPlatform {
  const source = (utmSource ?? "").trim().toLowerCase();
  if (!source) return "other";
  const direct = SOURCE_TO_PLATFORM[source];
  if (direct) return direct;
  const bare = source.replace(/[-_]?ads$/, "");
  return SOURCE_TO_PLATFORM[bare] ?? "other";
}

/**
 * URL parameters to paste into an ad's tracking settings, so every click
 * carries the campaign/ad set/ad NAME the platform reports spend under —
 * the only thing the Paid Campaigns report can join spend to visits by (see
 * `./reports`' `getPaidCampaigns`). Only platforms with a verified macro
 * syntax are listed; Google Ads' and Pinterest's own tracking-template
 * syntax were not confirmed against a live account, so nothing is guessed
 * here for them — tag their links with plain utm_source/utm_medium/
 * utm_campaign/utm_content by hand instead, spelled exactly as the
 * campaign/ad is named in that platform.
 */
export const AD_LINK_TAGS = [
  {
    platform: "meta" as const,
    label: "Meta (Facebook + Instagram)",
    params: "utm_source=facebook&utm_medium=paid_social&utm_campaign={{campaign.name}}&utm_term={{adset.name}}&utm_content={{ad.name}}",
    where: "In Ads Manager, open each ad, go to Tracking → URL parameters, and paste this in (it applies to every link in the ad).",
  },
  {
    platform: "tiktok" as const,
    label: "TikTok",
    params: "utm_source=tiktok&utm_medium=paid_social&utm_campaign=__CAMPAIGN_NAME__&utm_term=__AID_NAME__&utm_content=__CID_NAME__",
    where: "In TikTok Ads Manager, edit the ad and add this to the end of its destination URL (after a ?), or paste it into the ad's URL parameters / tracking settings.",
  },
  // 0.10 (w+linkedin): LinkedIn DOES have real dynamic macros — CAMPAIGN_NAME,
  // CREATIVE_ID, CREATIVE_NAME (CREATIVE_NAME from API version 202606) — but
  // unlike Meta/TikTok there is no Campaign Manager UI field to paste a
  // tracking template into. Setting them requires a PUT to the
  // /adTrackingParameters API (rw_ads scope), campaign-by-campaign or once
  // for the whole ad account (202608+):
  // https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads-reporting/dynamic-utm-tracking
  // That's an API integration, not something this helper card can hand an
  // owner to paste in — so, like Google Ads and Pinterest, LinkedIn is left
  // off the macro list below and tagged by hand instead: type the exact
  // campaign and ad name into the ad's own destination-URL field when
  // building it in Campaign Manager (any query string typed there reaches
  // the landing page unchanged — confirmed via LinkedIn's "Legacy Static UTM
  // Tracking" docs, which describe appending utm_ params to that same URL:
  // https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads-reporting/utm-tracking).
  // Not verified against a live LinkedIn ad account.
] as const;
