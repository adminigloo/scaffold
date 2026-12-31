-- @adminigloo/analytics 0.10.0: every table, under the default prefix (analytics_),
-- for a host that doesn't run drizzle-kit. A project made with create-app
-- doesn't need this: its migrations come from the schema.
-- Upgrading from 0.9? Run upgrade-0.9-to-0.10.sql instead (from 0.8, which is
-- the same shape as 0.4, run upgrade-0.8-to-0.9.sql first; from 0.3,
-- upgrade-0.2-to-0.3.sql then upgrade-0.3-to-0.4.sql before that).
--
-- Every row carries its company in tenant_id ('*' is the site's own numbers).
-- No IP address, user agent or cookie is stored anywhere.
-- Under another prefix, replace "analytics_" throughout.


create table if not exists "analytics_sessions" (
  "id" text primary key,
  "tenant_id" text not null,
  "visitor_key" text not null,
  "last_doc_id" text,
  "started_at" timestamptz not null default now(),
  "last_seen_at" timestamptz not null default now(),
  "landing_path" text not null,
  "referrer_host" text,
  "utm_source" text,
  "utm_medium" text,
  "utm_campaign" text,
  "utm_content" text,
  "utm_term" text,
  "click_id_kind" text,
  "source_bucket" text not null,
  "country" text,
  "device" text,
  "browser" text,
  "os" text,
  "page_view_count" integer not null default 0,
  "event_count" integer not null default 0,
  "duration_ms" integer not null default 0,
  "is_engaged" boolean not null default false,
  "converted" boolean not null default false,
  "internal_reason" text,
  "actor_key" text,
  "classifier_version" integer,
  "site_id" text,
  "import_key" text
);

create table if not exists "analytics_page_views" (
  "id" bigserial primary key,
  "session_id" text not null,
  "tenant_id" text not null,
  "path" text not null,
  "content_type" text,
  "content_key" text,
  "sequence" integer not null default 1,
  "occurred_at" timestamptz not null default now()
);

create table if not exists "analytics_events" (
  "id" bigserial primary key,
  "session_id" text not null,
  "tenant_id" text not null,
  "name" text not null,
  "path" text not null,
  "label" text,
  "value" double precision,
  "metric_id" text,
  "occurred_at" timestamptz not null default now()
);

create table if not exists "analytics_crawler_hits" (
  "id" bigserial primary key,
  "tenant_id" text not null,
  "bot_name" text not null,
  "bot_kind" text not null,
  "operator" text,
  "path" text not null,
  "country" text,
  "verified" boolean not null default false,
  "bucket_start" timestamptz not null,
  "hits" integer not null default 1,
  "last_at" timestamptz not null default now()
);

create table if not exists "analytics_salts" (
  "day" text primary key,
  "salt" text not null,
  "created_at" timestamptz not null default now()
);

create table if not exists "analytics_rate" (
  "tenant_id" text not null,
  "net_key" text not null,
  "window_start" timestamptz not null,
  "sessions" integer not null default 0,
  "hits" integer not null default 0,
  CONSTRAINT "analytics_rate_tenant_id_net_key_window_start_pk" primary key ("tenant_id", "net_key", "window_start")
);

create table if not exists "analytics_sites" (
  "tenant_id" text primary key,
  "tracking_since" timestamptz not null default now()
);

create table if not exists "analytics_annotations" (
  "id" text primary key,
  "tenant_id" text not null,
  "day" text not null,
  "label" text not null,
  "kind" text not null default 'note',
  "created_by" text,
  "created_at" timestamptz not null default now()
);

create table if not exists "analytics_websites" (
  "id" text primary key,
  "tenant_id" text not null,
  "name" text not null,
  "domains" text[] not null,
  "site_key" text not null,
  "created_by" text,
  "created_at" timestamptz not null default now(),
  "removed_at" timestamptz
);

-- 0.9 (w1): server-side ad conversions — the claim-before-send lock and record.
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

-- 0.9 (w5): admin-editable ad tag IDs, one row per tenant.
-- 0.10 (w+linkedin): + LinkedIn's Partner ID and its three per-kind conversion rule ids.
-- 0.10.1 (w+linkedin-capi-split): + three MORE conversion rule ids, for the
-- Conversions API — LinkedIn needs a separate rule per data source (Insight
-- Tag vs. server), not one id shared between both.
create table if not exists "analytics_ad_tags" (
  "tenant_id" text primary key,
  "meta_pixel_id" text,
  "ga4_measurement_id" text,
  "google_ads_id" text,
  "google_ads_purchase_label" text,
  "google_ads_sign_up_label" text,
  "google_ads_lead_label" text,
  "tiktok_pixel_id" text,
  "pinterest_tag_id" text,
  "linkedin_partner_id" text,
  "linkedin_purchase_conversion_id" text,
  "linkedin_sign_up_conversion_id" text,
  "linkedin_lead_conversion_id" text,
  "linkedin_purchase_capi_conversion_id" text,
  "linkedin_sign_up_capi_conversion_id" text,
  "linkedin_lead_capi_conversion_id" text,
  "send_hashed_email" boolean not null default false,
  "updated_at" timestamptz not null default now(),
  "updated_by" text
);

-- 0.9 (w2): ad spend, one row per (tenant, platform, day, level, entity).
create table if not exists "analytics_ad_spend_daily" (
  "id" text primary key,
  "tenant_id" text not null,
  "platform" text not null,
  "date" text not null,
  "level" text not null,
  "entity_id" text not null default '',
  "account_id" text,
  "campaign_id" text,
  "campaign_name" text,
  "adset_id" text,
  "adset_name" text,
  "ad_id" text,
  "ad_name" text,
  "spend_cents" integer not null default 0,
  "impressions" integer,
  "clicks" integer,
  "currency" text not null default 'USD',
  "source" text not null,
  "created_at" timestamptz not null default now(),
  "updated_at" timestamptz not null default now()
);

create index if not exists "analytics_sessions_tenant_started_idx" on "analytics_sessions" ("tenant_id", "started_at");

create index if not exists "analytics_sessions_tenant_visitor_idx" on "analytics_sessions" ("tenant_id", "visitor_key", "last_seen_at");

create index if not exists "analytics_sessions_tenant_doc_idx" on "analytics_sessions" ("tenant_id", "last_doc_id");

create index if not exists "analytics_sessions_tenant_source_idx" on "analytics_sessions" ("tenant_id", "source_bucket", "started_at");

create index if not exists "analytics_sessions_started_idx" on "analytics_sessions" ("started_at");

create index if not exists "analytics_sessions_tenant_site_idx" on "analytics_sessions" ("tenant_id", "site_id", "started_at");
create unique index if not exists "analytics_sessions_tenant_import_idx" on "analytics_sessions" ("tenant_id", "import_key") where import_key is not null;

do $$ begin
  ALTER TABLE "analytics_page_views" ADD CONSTRAINT "analytics_page_views_session_id_analytics_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "analytics_sessions" ("id") ON DELETE cascade ON UPDATE no action;
exception when duplicate_object then null;
end $$;

create index if not exists "analytics_page_views_tenant_time_idx" on "analytics_page_views" ("tenant_id", "occurred_at");

create index if not exists "analytics_page_views_session_idx" on "analytics_page_views" ("session_id");

create index if not exists "analytics_page_views_tenant_path_idx" on "analytics_page_views" ("tenant_id", "path", "occurred_at");

do $$ begin
  ALTER TABLE "analytics_events" ADD CONSTRAINT "analytics_events_session_id_analytics_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "analytics_sessions" ("id") ON DELETE cascade ON UPDATE no action;
exception when duplicate_object then null;
end $$;

create index if not exists "analytics_events_tenant_name_time_idx" on "analytics_events" ("tenant_id", "name", "occurred_at");

create index if not exists "analytics_events_session_idx" on "analytics_events" ("session_id");

create unique index if not exists "analytics_crawler_hits_bucket_idx" on "analytics_crawler_hits" ("tenant_id", "bot_name", "path", "bucket_start", "verified");

create index if not exists "analytics_crawler_hits_tenant_time_idx" on "analytics_crawler_hits" ("tenant_id", "bucket_start");

create index if not exists "analytics_crawler_hits_bucket_time_idx" on "analytics_crawler_hits" ("bucket_start");

create index if not exists "analytics_annotations_tenant_day_idx" on "analytics_annotations" ("tenant_id", "day");

create unique index if not exists "analytics_websites_key_idx" on "analytics_websites" ("site_key");

create index if not exists "analytics_websites_tenant_idx" on "analytics_websites" ("tenant_id", "created_at");

create unique index if not exists "analytics_ad_conversions_key_idx" on "analytics_ad_conversions" ("tenant_id", "conversion_key", "platform", "event_name");

create index if not exists "analytics_ad_conversions_tenant_time_idx" on "analytics_ad_conversions" ("tenant_id", "created_at");

create index if not exists "analytics_ad_conversions_status_idx" on "analytics_ad_conversions" ("status", "created_at");

create unique index if not exists "analytics_ad_spend_daily_key_idx" on "analytics_ad_spend_daily" ("tenant_id", "platform", "date", "level", "entity_id");

create index if not exists "analytics_ad_spend_daily_tenant_date_idx" on "analytics_ad_spend_daily" ("tenant_id", "date");
