-- @adminigloo/analytics: upgrade 0.8 -> 0.9 (server-side ad conversions, w1;
-- admin-editable ad tag IDs, w5). The schema did not change between 0.4 and
-- 0.8, so this runs directly on a 0.4 (or later) database.
--
-- Two new tables, nothing existing touched, nothing rewritten, nothing
-- dropped:
--   analytics_ad_conversions — the claim-before-send lock `sendServerConversion`
--     uses, one row per (tenant, conversion, platform, event) actually
--     attempted.
--   analytics_ad_tags — one row per tenant, the admin-editable alternative to
--     env-var pixel IDs for a `businessModel: "companies"` app.
--
-- Under another prefix (aig_analytics_ …), replace "analytics_" throughout.
-- A project made with create-app gets the same from `pnpm db:generate`.
--
-- Safe to run twice.

create table if not exists "analytics_ad_conversions" (
  "id" text primary key,
  "tenant_id" text not null,
  "conversion_key" text not null,
  "platform" text not null,
  "event_name" text not null,
  "event_id" text not null,
  "kind" text not null,
  "status" text not null,
  "skip_reason" text,
  "error" text,
  "attempts" integer not null default 1,
  "response" text,
  "sent_at" timestamptz,
  "created_at" timestamptz not null default now(),
  "updated_at" timestamptz not null default now()
);

create unique index if not exists "analytics_ad_conversions_key_idx" on "analytics_ad_conversions" ("tenant_id", "conversion_key", "platform", "event_name");

create index if not exists "analytics_ad_conversions_tenant_time_idx" on "analytics_ad_conversions" ("tenant_id", "created_at");

create index if not exists "analytics_ad_conversions_status_idx" on "analytics_ad_conversions" ("status", "created_at");

create table if not exists "analytics_ad_tags" (
  "tenant_id" text primary key,
  "meta_pixel_id" text,
  "ga4_measurement_id" text,
  "google_ads_id" text,
  "google_ads_purchase_label" text,
  "tiktok_pixel_id" text,
  "pinterest_tag_id" text,
  "updated_at" timestamptz not null default now(),
  "updated_by" text
);
