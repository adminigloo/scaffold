-- @adminigloo/search-console 0.1.0 — fresh install, default (empty) table prefix.
--
-- These are the exact table and column names two earlier apps' own
-- ported Search Console code already uses, so an app that
-- already has `gsc_daily` and `gsc_url_status` from that code can run this
-- file with no migration: every statement is additive and IF NOT EXISTS, a
-- no-op once applied.
--
-- Matches the Drizzle definitions in ../src/schema.ts
-- (defineSearchConsoleTables with no prefix). For a prefixed install, change
-- every identifier below to match `defineSearchConsoleTables({ prefix })`,
-- or generate the DDL with drizzle-kit instead of running this file.
--
-- Run on the preview database branch first, then production, before the
-- code that reads these tables deploys.

-- One row per (date, page, query) from GSC's searchanalytics.query.
-- Populated by the daily pull (pullSearchAnalytics /
-- runSearchConsoleCronStep); delete + insert per day keeps it idempotent.
CREATE TABLE IF NOT EXISTS "gsc_daily" (
  "id" serial PRIMARY KEY NOT NULL,
  "date" date NOT NULL,
  "page" text NOT NULL,
  "query" text NOT NULL,
  "clicks" integer DEFAULT 0 NOT NULL,
  "impressions" integer DEFAULT 0 NOT NULL,
  "ctr" real DEFAULT 0 NOT NULL,
  "position" real DEFAULT 0 NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_gsc_daily_date" ON "gsc_daily" ("date");
CREATE INDEX IF NOT EXISTS "idx_gsc_daily_page" ON "gsc_daily" ("page");
CREATE INDEX IF NOT EXISTS "idx_gsc_daily_query" ON "gsc_daily" ("query");
CREATE UNIQUE INDEX IF NOT EXISTS "idx_gsc_daily_date_page_query" ON "gsc_daily" ("date", "page", "query");

-- One row per URL from Google's URL Inspection API. Upserted by url (the
-- primary key) by the same cron step, so a URL always shows its latest
-- check, not a growing history.
CREATE TABLE IF NOT EXISTS "gsc_url_status" (
  "url" text PRIMARY KEY NOT NULL,
  "verdict" text,
  "coverage_state" text,
  "last_crawl_time" timestamp,
  "google_canonical" text,
  "checked_at" timestamp DEFAULT now() NOT NULL
);
