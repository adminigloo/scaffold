-- @adminigloo/analytics: upgrade 0.9 -> 0.10 (LinkedIn ad tags: Partner ID
-- plus a separate conversion rule id per kind for the Insight Tag, and
-- (w+linkedin-capi-split) a further separate conversion rule id per kind
-- for the Conversions API — LinkedIn's own deduplication doc requires one
-- rule per data source, never one id shared between the browser and the
-- server). Nothing else changed between 0.9 and 0.10.
--
-- Seven new, nullable columns on the existing analytics_ad_tags table, added
-- with ADD COLUMN IF NOT EXISTS: no existing row is touched, nothing is
-- rewritten, nothing is dropped. A row with none of these set behaves
-- exactly as it did on 0.9 (LinkedIn's tags simply never load/send for it).
--
-- Under another prefix (aig_analytics_ …), replace "analytics_" throughout.
-- A project made with create-app gets the same from `pnpm db:generate`.
--
-- Safe to run twice.

alter table "analytics_ad_tags" add column if not exists "linkedin_partner_id" text;
alter table "analytics_ad_tags" add column if not exists "linkedin_purchase_conversion_id" text;
alter table "analytics_ad_tags" add column if not exists "linkedin_sign_up_conversion_id" text;
alter table "analytics_ad_tags" add column if not exists "linkedin_lead_conversion_id" text;
alter table "analytics_ad_tags" add column if not exists "linkedin_purchase_capi_conversion_id" text;
alter table "analytics_ad_tags" add column if not exists "linkedin_sign_up_capi_conversion_id" text;
alter table "analytics_ad_tags" add column if not exists "linkedin_lead_capi_conversion_id" text;
