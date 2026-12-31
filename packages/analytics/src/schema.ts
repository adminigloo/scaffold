import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  doublePrecision,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { createdAt, idColumn } from "@adminigloo/db";

/**
 * First-party traffic analytics, in the app's own database. Every table is
 * tenant-scoped (plain text tenant_id, no FK — the tenants table lives in
 * @adminigloo/tenancy and an install may not have it).
 *
 * WHAT IS NEVER STORED: an IP address, a User-Agent string, a cookie or device
 * id, a referrer path or query, a URL query string, a capability token in a
 * path (normalizePath redacts them), or an email/phone/token-shaped label or
 * UTM value (scrubbed at ingest). The visitor key is an HMAC under a random
 * salt that exists for one day and is then deleted — after which no key can
 * be linked back to anyone, by anyone, including the site owner. The one
 * exception is `actor_key`, written only when the app's `onSession` hook
 * returns one (see its column note).
 *
 * High-volume rows use bigserial ids; sessions use uuidv7 so rows can point at one.
 *
 * TABLE NAMES come from a prefix (`defineAnalyticsTables({ prefix })`). The
 * default, `analytics_`, reproduces 0.1's names EXACTLY — every table, index,
 * primary-key and foreign-key name — so an app that migrated 0.1 sees only
 * the three new nullable session columns when it regenerates. A snapshot test
 * pins every one of those names. Another prefix (`aig_analytics_` for an app
 * that already has an `analytics_sessions` of its own) gives a second,
 * independent set that can live in the same database.
 */

/** The 0.1 names. */
export const DEFAULT_ANALYTICS_PREFIX = "analytics_";

/** Postgres truncates identifiers past 63 bytes, which makes drizzle-kit see a rename on every push. */
const PG_MAX_IDENTIFIER = 63;

export interface DefineAnalyticsTablesOptions {
  /**
   * Default `"analytics_"` (the 0.1 names). Lower-case letters, digits and
   * underscores, at most 32 characters; end it with `_`.
   */
  prefix?: string;
}

/**
 * The analytics tables under `prefix`. Every name is built from it; where
 * Drizzle's own derived name (a foreign key's `<table>_<col>_<table>_<col>_fk`)
 * would pass Postgres' 63-character limit under a long prefix, a shorter
 * `<prefix><table>_<what>_fk` is used instead — never for the default prefix.
 */
export function defineAnalyticsTables(options: DefineAnalyticsTablesOptions = {}) {
  const prefix = options.prefix ?? DEFAULT_ANALYTICS_PREFIX;
  if (typeof prefix !== "string" || !/^[a-z_][a-z0-9_]*$/.test(prefix) || prefix.length > 32) {
    throw new Error(
      `@adminigloo/analytics: table prefix must be lower-case letters, digits and underscores, at most 32 characters (got ${JSON.stringify(prefix)}).`,
    );
  }
  const name = (suffix: string) => `${prefix}${suffix}`;
  /** Drizzle's own derived name when it fits, else the short one. */
  const fitted = (derived: string, short: string) => (derived.length <= PG_MAX_IDENTIFIER ? derived : short);

  const sessions = pgTable(
    name("sessions"),
    {
      id: idColumn(),
      tenantId: text("tenant_id").notNull(),
      /** HMAC(daily salt, ip ‖ ua ‖ tenant), 32 hex. Unlinkable once that day's salt is purged. */
      visitorKey: text("visitor_key").notNull(),
      /**
       * The beacon's per-document id — held only in a JS variable, never stored
       * on the device. Resolving by it first keeps a visit whole across the salt
       * rollover and IP changes (Wi-Fi to cellular) inside one document.
       */
      lastDocId: text("last_doc_id"),
      startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
      /** Last page view, event or leave; a session ends after 30 minutes without one. */
      lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
      landingPath: text("landing_path").notNull(),
      /** Host only (`google.com`, `android-app:com.linkedin.android`), null for direct or self. */
      referrerHost: text("referrer_host"),
      utmSource: text("utm_source"),
      utmMedium: text("utm_medium"),
      utmCampaign: text("utm_campaign"),
      utmContent: text("utm_content"),
      utmTerm: text("utm_term"),
      /** Which ad click id the landing URL carried (`gclid`) — never its value. */
      clickIdKind: text("click_id_kind"),
      /** First-touch bucket: offline | paid | email | aiAssistant | organic | social | referral | direct. */
      sourceBucket: text("source_bucket").notNull(),
      country: text("country"),
      device: text("device"),
      browser: text("browser"),
      os: text("os"),
      pageViewCount: integer("page_view_count").notNull().default(0),
      /** Interaction events — clicks, outbound links, conversions; web vitals are not counted. */
      eventCount: integer("event_count").notNull().default(0),
      /** Foreground time only, summed from the beacon's visible-time deltas (GA4's engagement time). */
      durationMs: integer("duration_ms").notNull().default(0),
      isEngaged: boolean("is_engaged").notNull().default(false),
      converted: boolean("converted").notNull().default(false),
      // ---- 0.2: additive and nullable, so a 0.1 table takes them with three ALTERs.
      /**
       * What the app's `onSession` hook said about this visit at intake (the
       * reason `audience.observe` returned: "role", "automation", …); the first
       * non-null answer wins. A RECORD, never a filter: what counts is decided
       * by the audience marks at read time, so a mark cleared later (a customer
       * restored) counts this session again even though this column still says
       * why it was once left out.
       */
      internalReason: text("internal_reason"),
      /**
       * A pseudonymous key for the signed-in person behind the visit — written
       * ONLY when the app's `onSession` hook returns one (e.g. the audience's
       * `userKey(userId)`, an HMAC). The package never derives it and no 0.2
       * report reads it. Setting it makes a person's signed-in visits linkable
       * for as long as sessions are kept: leave it unset to stay fully
       * cookieless.
       */
      actorKey: text("actor_key"),
      /**
       * Which source classifier wrote `source_bucket` (`SOURCE_CLASSIFIER_VERSION`).
       * Null: a 0.1 row. `reclassifySources` re-runs the classifier over rows
       * below the current version.
       */
      classifierVersion: integer("classifier_version"),
      // ---- 0.3: additive and nullable — one ALTER and one index.
      /**
       * Which of the tenant's registered websites (`…websites.id`) the visit
       * landed on, when its beacon came in through a site key (a company's own
       * website). Null: the tenant's own pages on this deployment (a company's
       * /t/{web address} pages, a single site's own pages) — and every 0.1 and
       * 0.2 row. A FILTER, never the scope: the tenant is the scope, and every
       * read still starts from `tenant_id`.
       */
      siteId: text("site_id"),
      // ---- 0.4: additive and nullable — one ALTER and one index.
      /**
       * A visit brought in from the business's past records (`importVisits`):
       * the importer's own key for it, so importing the same file twice brings
       * each visit in once. Null for every visit the beacon counted.
       */
      importKey: text("import_key"),
    },
    (table) => [
      index(name("sessions_tenant_started_idx")).on(table.tenantId, table.startedAt),
      index(name("sessions_tenant_visitor_idx")).on(table.tenantId, table.visitorKey, table.lastSeenAt),
      index(name("sessions_tenant_doc_idx")).on(table.tenantId, table.lastDocId),
      index(name("sessions_tenant_source_idx")).on(table.tenantId, table.sourceBucket, table.startedAt),
      // The retention purge runs across tenants by age.
      index(name("sessions_started_idx")).on(table.startedAt),
      // 0.3: one website's visits in a range (the dashboard's website filter).
      index(name("sessions_tenant_site_idx")).on(table.tenantId, table.siteId, table.startedAt),
      // 0.4: an imported visit is brought in once per key, per tenant.
      uniqueIndex(name("sessions_tenant_import_idx")).on(table.tenantId, table.importKey).where(sql`import_key is not null`),
    ],
  );

  const pageViews = pgTable(
    name("page_views"),
    {
      id: bigserial("id", { mode: "number" }).primaryKey(),
      sessionId: text("session_id").notNull(),
      tenantId: text("tenant_id").notNull(),
      path: text("path").notNull(),
      /** A content dimension read from the path by the app's rules (`feature` / `feedback`). */
      contentType: text("content_type"),
      contentKey: text("content_key"),
      /** 1 for the landing page, 2 for the next… */
      sequence: integer("sequence").notNull().default(1),
      occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      foreignKey({
        name: fitted(`${name("page_views")}_session_id_${name("sessions")}_id_fk`, name("page_views_session_fk")),
        columns: [table.sessionId],
        foreignColumns: [sessions.id],
      }).onDelete("cascade"),
      index(name("page_views_tenant_time_idx")).on(table.tenantId, table.occurredAt),
      index(name("page_views_session_idx")).on(table.sessionId),
      index(name("page_views_tenant_path_idx")).on(table.tenantId, table.path, table.occurredAt),
    ],
  );

  const events = pgTable(
    name("events"),
    {
      id: bigserial("id", { mode: "number" }).primaryKey(),
      sessionId: text("session_id").notNull(),
      tenantId: text("tenant_id").notNull(),
      /** `click`, `outbound`, `web_vital`, `conversion`, or an app's own name. */
      name: text("name").notNull(),
      path: text("path").notNull(),
      /** What was clicked (a `data-track` label, or a button's own words on public pages), the outbound host, or the vital (LCP/INP/CLS). */
      label: text("label"),
      value: doublePrecision("value"),
      /**
       * web-vitals' per-page-load metric id. CLS and INP report more than once
       * per load (every time the page is hidden); p75 takes the max per id so
       * one load is one sample. On a server-side `conversion` (0.5), its
       * `once` key instead — what makes it count once — or null.
       */
      metricId: text("metric_id"),
      occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      foreignKey({
        name: fitted(`${name("events")}_session_id_${name("sessions")}_id_fk`, name("events_session_fk")),
        columns: [table.sessionId],
        foreignColumns: [sessions.id],
      }).onDelete("cascade"),
      index(name("events_tenant_name_time_idx")).on(table.tenantId, table.name, table.occurredAt),
      index(name("events_session_idx")).on(table.sessionId),
    ],
  );

  /**
   * Requests from crawlers, logged server-side from the request's own
   * User-Agent — they never run the beacon. No cookies, no IP stored. One row
   * per (bot, path, 10-minute bucket) with a hit counter, so a flood of forged
   * "GPTBot" requests cannot grow the table or the public numbers without bound.
   * `verified`: the request IP was in the operator's published ranges.
   */
  const crawlerHits = pgTable(
    name("crawler_hits"),
    {
      id: bigserial("id", { mode: "number" }).primaryKey(),
      tenantId: text("tenant_id").notNull(),
      botName: text("bot_name").notNull(),
      /** ai-assistant | ai-search | ai-training | search | social | seo-tool | other */
      botKind: text("bot_kind").notNull(),
      operator: text("operator"),
      path: text("path").notNull(),
      country: text("country"),
      verified: boolean("verified").notNull().default(false),
      bucketStart: timestamp("bucket_start", { withTimezone: true }).notNull(),
      hits: integer("hits").notNull().default(1),
      lastAt: timestamp("last_at", { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      uniqueIndex(name("crawler_hits_bucket_idx")).on(table.tenantId, table.botName, table.path, table.bucketStart, table.verified),
      index(name("crawler_hits_tenant_time_idx")).on(table.tenantId, table.bucketStart),
      index(name("crawler_hits_bucket_time_idx")).on(table.bucketStart),
    ],
  );

  /**
   * One random salt per day, shared by every server instance (so a visitor is
   * one visitor wherever their requests land) and deleted the day after next —
   * the moment a stored key becomes unlinkable for good.
   */
  const salts = pgTable(name("salts"), {
    day: text("day").primaryKey(),
    salt: text("salt").notNull(),
    createdAt: createdAt(),
  });

  /**
   * The ingest's own throttle, in Postgres so it holds across instances with no
   * Redis: hourly counters per network key (an HMAC of the IP under the day's
   * salt). Emptied by the daily maintenance.
   */
  const rate = pgTable(
    name("rate"),
    {
      tenantId: text("tenant_id").notNull(),
      netKey: text("net_key").notNull(),
      windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
      sessions: integer("sessions").notNull().default(0),
      hits: integer("hits").notNull().default(0),
    },
    (table) => [
      primaryKey({
        name: fitted(`${name("rate")}_tenant_id_net_key_window_start_pk`, name("rate_pk")),
        columns: [table.tenantId, table.netKey, table.windowStart],
      }),
    ],
  );

  /** Per-tenant facts that outlive the retention window — when tracking began. */
  const sites = pgTable(name("sites"), {
    tenantId: text("tenant_id").primaryKey(),
    trackingSince: timestamp("tracking_since", { withTimezone: true }).notNull().defaultNow(),
  });

  /**
   * Notes pinned to a date — a deploy, a launch, a campaign — drawn on the trend
   * chart so a spike has its reason next to it.
   */
  const annotations = pgTable(
    name("annotations"),
    {
      id: idColumn(),
      tenantId: text("tenant_id").notNull(),
      /** YYYY-MM-DD in the report zone. */
      day: text("day").notNull(),
      label: text("label").notNull(),
      /** deploy | content | campaign | note */
      kind: text("kind").notNull().default("note"),
      createdBy: text("created_by"),
      createdAt: createdAt(),
    },
    (table) => [index(name("annotations_tenant_day_idx")).on(table.tenantId, table.day)],
  );

  /**
   * 0.3: THE SITE REGISTER — a tenant's websites (a company's own site,
   * greenacres.com), each with the web addresses its beacon may come from and
   * a PUBLIC site key the snippet carries. One deployment serves every
   * tenant's websites: a beacon names its site by the key, and is counted
   * only when the page it came from is on one of that site's addresses
   * (`resolveSite`). The key is not a secret — it is in the page source of
   * the website — so it decides WHICH site, never WHO may read anything.
   *
   * Removing a website sets `removed_at`: its key stops counting at once,
   * and its visits stay in the reports. Nothing is deleted.
   */
  const websites = pgTable(
    name("websites"),
    {
      id: idColumn(),
      tenantId: text("tenant_id").notNull(),
      /** What the owner calls it ("Our website"). */
      name: text("name").notNull(),
      /** Host names, lower-cased, without "www." (both forms count). At least one. */
      domains: text("domains").array().notNull(),
      /** The public site key the snippet carries: "aws_" + 24 random characters. Unique across every tenant. */
      siteKey: text("site_key").notNull(),
      createdBy: text("created_by"),
      createdAt: createdAt(),
      removedAt: timestamp("removed_at", { withTimezone: true }),
    },
    (table) => [
      uniqueIndex(name("websites_key_idx")).on(table.siteKey),
      index(name("websites_tenant_idx")).on(table.tenantId, table.createdAt),
    ],
  );

  /**
   * 0.9: ONE ROW PER (tenant, conversion, platform, event) ACTUALLY ATTEMPTED
   * — the claim-before-send lock for `./server-conversions`' `sendServerConversion`,
   * and the admin's "what did we send" table.
   *
   * `conversionKey` is the caller's own id for the conversion (an order
   * number, a sign-up id) — never assumed to be unique on its own, because
   * this table is shared by every tenant on a deployment (the same free-form
   * string from two different companies must never collide): the unique
   * index is `(tenant_id, conversion_key, platform, event_name)`, not just
   * the three TrailDek's single-tenant table used.
   *
   * `status`:
   *   - "sent" — the platform accepted it (`response` keeps its receipt).
   *   - "failed" — the call errored; `error` says why, `attempts` counts
   *     tries (a failed row may be retried up to `MAX_SEND_ATTEMPTS`, after
   *     `SEND_LEASE_MS` has passed since the last try).
   *   - "skipped" — not sent on purpose; `skipReason` says why (no-consent,
   *     no-public-id, no-secret, internal-or-test, too-old). Skipped rows are
   *     final: the caller decided, not the network.
   */
  const adConversions = pgTable(
    name("ad_conversions"),
    {
      id: idColumn(),
      tenantId: text("tenant_id").notNull(),
      conversionKey: text("conversion_key").notNull(),
      /** meta | tiktok | ga4 | linkedin. */
      platform: text("platform").notNull(),
      eventName: text("event_name").notNull(),
      /** The id the browser tag used for the same event, so each platform counts it once either way. */
      eventId: text("event_id").notNull(),
      kind: text("kind").notNull(),
      status: text("status").notNull(),
      skipReason: text("skip_reason"),
      error: text("error"),
      attempts: integer("attempts").notNull().default(1),
      /** The platform's receipt (counts, trace ids). Never customer data — hashed identifiers are sent, not stored. */
      response: text("response"),
      sentAt: timestamp("sent_at", { withTimezone: true }),
      createdAt: createdAt(),
      updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      uniqueIndex(name("ad_conversions_key_idx")).on(table.tenantId, table.conversionKey, table.platform, table.eventName),
      index(name("ad_conversions_tenant_time_idx")).on(table.tenantId, table.createdAt),
      index(name("ad_conversions_status_idx")).on(table.status, table.createdAt),
    ],
  );

  /**
   * 0.9 (w5): ONE ROW PER TENANT — admin-editable ad tag IDs, the alternative
   * to env vars for an app whose `businessModel` is "companies" (env can't
   * differ per company). `getAdTagIds` reads this first and falls back to the
   * `NEXT_PUBLIC_*` env vars when a field here is null, so a single-tenant
   * app that never writes a row behaves exactly as it did on env alone.
   *
   * Every value is re-validated against `AD_TAG_FIELD_RULES` at read time
   * (`getAdTagIds`/`toPublicAdIds`), never trusted just because it is in the
   * database — the same three-layer rule TrailDek's `toPublicTrackingIds` used.
   */
  const adTags = pgTable(name("ad_tags"), {
    tenantId: text("tenant_id").primaryKey(),
    metaPixelId: text("meta_pixel_id"),
    ga4MeasurementId: text("ga4_measurement_id"),
    googleAdsId: text("google_ads_id"),
    googleAdsPurchaseLabel: text("google_ads_purchase_label"),
    googleAdsSignUpLabel: text("google_ads_sign_up_label"),
    googleAdsLeadLabel: text("google_ads_lead_label"),
    tiktokPixelId: text("tiktok_pixel_id"),
    pinterestTagId: text("pinterest_tag_id"),
    /**
     * 0.10 (w+linkedin): LinkedIn's Partner ID, from Campaign Manager's
     * Insight Tag page, plus a SEPARATE conversion rule id per
     * `AdConversionKind` — LinkedIn requires its own conversion rule (made by
     * hand in Campaign Manager, or via its `/conversions` API) for each event
     * type, unlike every other platform here's one pixel/property id for all
     * three kinds: https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads-reporting/conversions-api
     *
     * 0.10: three MORE conversion-rule-id columns
     * below, for the Conversions API — LinkedIn's own deduplication doc
     * requires a separate rule per data source (Insight Tag vs. server),
     * paired only by eventId, never by sharing one rule id between them:
     * https://learn.microsoft.com/en-us/linkedin/marketing/conversions/deduplication
     */
    linkedinPartnerId: text("linkedin_partner_id"),
    linkedinPurchaseConversionId: text("linkedin_purchase_conversion_id"),
    linkedinSignUpConversionId: text("linkedin_sign_up_conversion_id"),
    linkedinLeadConversionId: text("linkedin_lead_conversion_id"),
    linkedinPurchaseCapiConversionId: text("linkedin_purchase_capi_conversion_id"),
    linkedinSignUpCapiConversionId: text("linkedin_sign_up_capi_conversion_id"),
    linkedinLeadCapiConversionId: text("linkedin_lead_capi_conversion_id"),
    /**
     * OPT-IN, default false: whether `sendServerConversion` may include a
     * SHA-256 hash of the customer's email (and, tied to the same switch,
     * the visitor's IP/user agent) in its Meta/TikTok sends for match
     * quality. Turning this on is a privacy-policy decision — see
     * `./ad-tags`' `toAdPrivacySettings` and `AdTagSettingsForm`'s warning.
     */
    sendHashedEmail: boolean("send_hashed_email").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: text("updated_by"),
  });

  /**
   * 0.9 (w2): daily ad spend, one row per (tenant, platform, day, level,
   * entity). Filled by `./ad-spend`'s `runMetaAdSpendImport` (level "ad",
   * source "api") or by hand with `recordManualAdSpend` (level "manual",
   * source "manual") for a platform with no import yet.
   *
   * `level` + `entity_id` identify the row within a platform/day: an ad's
   * own id for "ad", a campaign's own id for "campaign" (not written by
   * either function above today, reserved for a future campaign-level
   * import), and "" for a hand-entered total with no further detail. `date`
   * is the ad account's own day (Meta reports in the account's own time
   * zone, not UTC).
   *
   * `./reports`' `getPaidCampaigns` joins this to `sessions` by PLATFORM and
   * the NORMALIZED campaign/ad NAME (never an id — a visit only ever carries
   * the name, in its utm_campaign/utm_content) — see that function's own
   * doc comment for the name-matching requirement this rests on.
   */
  const adSpendDaily = pgTable(
    name("ad_spend_daily"),
    {
      id: idColumn(),
      tenantId: text("tenant_id").notNull(),
      /** meta | tiktok | google | pinterest | linkedin. */
      platform: text("platform").notNull(),
      /** YYYY-MM-DD, the ad account's own day. */
      date: text("date").notNull(),
      /** ad | campaign | manual. */
      level: text("level").notNull(),
      /** An ad's or campaign's own id for "ad"/"campaign"; "" for "manual". */
      entityId: text("entity_id").notNull().default(""),
      accountId: text("account_id"),
      campaignId: text("campaign_id"),
      campaignName: text("campaign_name"),
      adsetId: text("adset_id"),
      adsetName: text("adset_name"),
      adId: text("ad_id"),
      adName: text("ad_name"),
      spendCents: integer("spend_cents").notNull().default(0),
      impressions: integer("impressions"),
      clicks: integer("clicks"),
      currency: text("currency").notNull().default("USD"),
      /** api | manual. */
      source: text("source").notNull(),
      createdAt: createdAt(),
      updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      uniqueIndex(name("ad_spend_daily_key_idx")).on(table.tenantId, table.platform, table.date, table.level, table.entityId),
      index(name("ad_spend_daily_tenant_date_idx")).on(table.tenantId, table.date),
    ],
  );

  return { prefix, sessions, pageViews, events, crawlerHits, salts, rate, sites, annotations, websites, adConversions, adTags, adSpendDaily };
}

export type AnalyticsTables = ReturnType<typeof defineAnalyticsTables>;

/** The default set — the 0.1 names. Spread the named exports below into your Drizzle schema. */
export const analyticsTables: AnalyticsTables = defineAnalyticsTables();

export const analyticsSessions = analyticsTables.sessions;
export const analyticsPageViews = analyticsTables.pageViews;
export const analyticsEvents = analyticsTables.events;
export const analyticsCrawlerHits = analyticsTables.crawlerHits;
export const analyticsSalts = analyticsTables.salts;
export const analyticsRate = analyticsTables.rate;
export const analyticsSites = analyticsTables.sites;
export const analyticsAnnotations = analyticsTables.annotations;
export const analyticsWebsites = analyticsTables.websites;
export const analyticsAdConversions = analyticsTables.adConversions;
export const analyticsAdTags = analyticsTables.adTags;
export const analyticsAdSpendDaily = analyticsTables.adSpendDaily;
