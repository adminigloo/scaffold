# @adminigloo/estimator

Instant estimates for a business that prices jobs from measurements: ramps,
concrete pads, handrail, fencing, glass. A customer answers questions they can
actually answer ("How many steps go up to the door?"), and sees a real price
range in a second, worked out from the business's own supply costs, labor and
markup. They can add a photo; it is kept for the business, and an AI reads it
for **counts only** ("We counted 3 steps up, including the last one onto the
porch or landing"). The code does every calculation and explains it in plain
words. The business gets the lead by email, edits it, sends a formal quote by
link, and the customer accepts or declines online. A follow-up goes if nobody
answers, and the quote expires when it should.

Every function is scoped to a tenant (one business). This package is the
server: the functions, two HTTP handlers, and the emails (`./comms`). The
screens are `@adminigloo/estimator-widget`.

```
@adminigloo/estimator            functions, types, permission keys, the two HTTP handlers (and the tables, re-exported)
@adminigloo/estimator/schema     the drizzle pgTables
@adminigloo/estimator/comms      the emails: lead, copy, quote, follow-up, accepted, expired, office notices (needs @adminigloo/comms)
@adminigloo/estimator/anthropic  the photo reading on Claude Haiku 4.5 (needs @anthropic-ai/sdk)
```

Peers: `drizzle-orm` (^0.45) and `zod` (**^4**: the package's type
declarations are built against zod 4; see [Install](#install) if your app is
on zod 3). `@adminigloo/comms` (for `./comms`) and `@anthropic-ai/sdk` (for
`./anthropic`) are optional peers: an app that sends its own mail, or reads no
photos, never installs them. No database driver is a dependency: bring your
own drizzle instance (node-postgres, postgres.js, Neon, PGlite).

## What you get

The scenario this release is tested against, end to end
(`src/__tests__/business-scenario.test.ts`), for a wheelchair-ramp company:

1. **The owner sets up the price book** in the admin: products built from
   their supplies (cost × how much per foot of ramp, per item or per job;
   posts and platforms bought whole), labor hours × a rate plus setup, waste,
   markup or a target margin, a minimum, the range rule, options. Or they
   click **Load a sample catalog**: it arrives **off the website**, so made-up
   prices reach no customer until the owner turns each product on. Nothing
   seeds itself from a public page.
2. **A customer gets an instant estimate** by answering what they know. The
   code shows its working: "3 steps × 7–8 in each (estimated) = 21–24 in rise →
   ADA 1:12 slope (1 ft of ramp per inch of rise) → 21–24 ft of ramp". A photo
   pre-fills the step count, which the customer can change.
3. **The lead is saved** with the photo, the reading and the customer's
   corrections. The office gets a new-lead email; the customer gets a copy.
4. **Staff open it** in a queue, edit the lines (re-priced from the price book,
   totals recomputed in one transaction) and **send a quote** by link, told
   first which lines rest on an assumption.
5. **The customer accepts or declines** online — the version they were shown,
   nothing else; staff are told. No answer → a follow-up after N days,
   withdrawn the moment they answer. Quotes expire, and every expiry is
   announced.
6. **An accepted quote is one click** from booking the visit (scheduling) and
   from an invoice (invoicing). The package exposes the seams.
7. **Public writes are protected**: a honeypot, a minimum fill time, website
   keys that work only on the business's own site, a rate-limit seam, a daily
   photo cap per visitor, and an AI budget that fails closed.

**Nothing reaches a customer until the business is set up.** Until the owner
saves the business's name in Settings (whose first-run form asks for the tax
rate and the default labor rate in the same save), the estimate page and the
embed say "Instant estimates aren't available right now", and a quote can't be
sent (`settings_incomplete`). A product that would price at $0 is answered as
"priced by a person" on the public side, never as $0.

| You install / import | You get | You wire yourself |
| --- | --- | --- |
| `@adminigloo/estimator` + `./schema` | The price book (products, the supplies library, options), measurement recipes, the price build, settings, leads, staff estimates, quotes with hashed, versioned links, photos (through your file store), the reading pipeline with its cache, budget and limits, events, two HTTP handlers, permission keys. | The fourteen tables in your migration. A photo store adapter (a few lines over your file storage). |
| `+ ./comms` (with `@adminigloo/comms` 0.7) | Seven emails, each a plain-text template the owner edits plus a designed HTML part (the company's logo, color and address, the quote's lines and totals, one button instead of a raw link), a follow-up queued for the cron and withdrawn on any answer, and no quote link ever left in the delivery log. | Comms' three tables, your mail sender, and the cron route (see [Emails](#emails-comms)). |
| `+ ./anthropic` (with `@anthropic-ai/sdk`) | The photo reading: one small call per photo on Claude Haiku 4.5. | Your `new Anthropic()` client (the package never reads a key). |
| `+ @adminigloo/estimator-widget` | `<EstimateTool>`, `<QuoteView>`, and the admin: price book, queue, editor, settings, embed keys. | The two routes below. |
| `+ @adminigloo/notifications` (Tenancy 2b-1) | The bell's alerts about leads and quote answers (`estimatorAlertKinds`, `estimatorAlertsFor`), and the office emails sent to the people chosen in Alert settings (`officeRecipients`, `officeSent`). See [Alerts and files](#alerts-and-files-tenancy-2b-1). | Pass the fragment to `defineAlertRegistry` and the drafts to `alerts.notify` before the comms listener runs. |
| `+ @adminigloo/storage` (Tenancy 2b-1) | Customers' estimate photos kept privately with their estimate (`estimatorPhotoPurpose`), staff's own photos kept apart from them (`estimatorStaffPhotoPurpose`), both filed on the estimate (`attach`), and other files on an estimate (`estimatorFileRecords`), the estimate's permissions deciding who sees them. A full store answered in the estimator's own words. | Add both purposes and the record type to `createStorage`, pass `storage.purposeStore("estimator.photo")` as the `photoStore` and `storage.purposeStore("estimator.staff-photo")` as the admin handlers' `staffPhotoStore`. |
| `create-adminigloo-app --estimator` | All of the above, wired, for one business. | — |

## Not included

- Payments or deposits when a quote is accepted (that's the invoicing chunk).
- E-signature. Accepting records the name the customer typed and when.
- SMS. Every message is email; staff can copy the quote link and text it.
- Currency conversion. One currency per business, shown as set.
- A script tag or iframe widget for non-React sites (WordPress, Wix,
  Squarespace), and installing from the public npm registry.
- PDF files. The quote page prints cleanly ("Print or save as PDF").
- More than one item per estimate from the website widget (staff add lines in
  the editor).
- Photo readings for areas and lengths: a size guessed from a photo without a
  scale isn't a number to price from. Those photos are still kept.
- Per-line tax rules (taxable materials, untaxed labor). One rate per estimate.
- Product images, a category table, required options, and percentage or
  per-unit option prices.
- A customer record (CRM). An estimate stores the name, email, phone and
  address as typed.
- Turning an estimate into a job or project, beyond booking the visit and
  invoicing it.
- What Tenancy 2b-1 leaves out (alerts, and photos and files per company,
  are in 0.5): see [Not included (Tenancy 2b-1)](#not-included-tenancy-2b-1).
  (The estimator itself is per company since 0.4: see
  [Companies](#companies-tenancy-2a).)
- Payments to companies, plans and billing per company, custom domains,
  impersonation, per-company SEO and search indexing of company pages.
- A PDF attached to the quote email. The email carries the quote itself (its
  lines and totals) and a button to the quote page, which prints cleanly.
- Win-rate or pipeline reports.
- A two-way price-list sync. Supplies can be fed FROM your own price list
  (below); changes made in the price book are announced (`onPriceBookChange`)
  for you to write back yourself.
- Supplies sold in fixed lengths ("comes in 8-ft pieces"). "Round up to whole
  units" covers what is bought each; a length is priced by the foot.

## Install

The packages are published to GitHub Packages. The same block works for npm
and pnpm. In your app's **repo** `.npmrc` (commit it: it holds no secret, the
token is read from the environment):

```
@adminigloo:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

`GITHUB_TOKEN` is a GitHub token with `read:packages`, set in your shell and in
CI. Then:

```bash
npm install @adminigloo/estimator drizzle-orm zod      # or: pnpm add …
npm install @adminigloo/comms                          # for the emails
npm install @anthropic-ai/sdk                          # for photo reading
npm install @adminigloo/estimator-widget react react-dom
npm install -D drizzle-kit                             # if drizzle owns your migrations
```

**Docker.** A clean image has no token: pass it as a BuildKit secret, never a
build argument (an argument stays in the image's history):

```dockerfile
# syntax=docker/dockerfile:1
COPY package.json package-lock.json .npmrc ./
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc npm ci
```

```bash
docker build --secret id=npmrc,src=$HOME/.npmrc .
```

**zod.** The package needs zod 4 (`^4.0.0`). On zod 3.24 or older, npm stops
with `ERESOLVE`; don't answer it with `--legacy-peer-deps`. Upgrade to zod 4,
and if your own code isn't ready for zod 4's API, change its imports to
`zod/v3` (zod 4 ships the v3 API there), which keeps your schemas working
unchanged.

## Schema and migration

Fourteen tables, keyed by a plain-text `tenant_id` (no foreign keys, so no
other package is forced on you; the day salts are the site's and have none). Money is integer cents, ratios are basis
points (10 000 = 100%), instants are `timestamptz`.

| Table | What it holds |
| --- | --- |
| `estimator_settings` | One row per business: name, contact, tax, currency, quote rules, lead alerts, photo and AI settings, brand colour. |
| `estimator_products` | What you sell, with its measurement recipe, labor, pricing and range rule. |
| `estimator_components` | The supplies library: name, cost per supplier unit, supplier, SKU, note, your own reference (for a sync). |
| `estimator_product_components` | A supply on a product: how much, per what (`rampFt`, `job`, …), and whether it is bought whole. |
| `estimator_options`, `estimator_option_values` | Choices a customer (or staff) picks, each adding a price. |
| `estimator_estimates`, `estimator_estimate_items` | Leads, staff estimates and quotes, with each line's inputs, derivation, range, cost and photo reading. |
| `estimator_quote_tokens` | The SHA-256 of every quote link, with the quote version it was sent for. |
| `estimator_photos` | Photos kept for the business (the bytes are in your store). |
| `estimator_takeoffs` | Every photo reading: what the model saw (normalized), tokens, cost, and who asked as a key that changes every UTC day and is cleared after the next (0.8). Also the cache. |
| `estimator_requester_salts` | One random salt per UTC day for those keys (0.8); deleted after two days, so an old key can't be matched to an address. |
| `estimator_photo_requests` | Every request to read a photo, refused ones too: outcome, a coarse place, the user agent, the day's key (cleared after the day). Kept 30 days (0.8, only with `withPhotoRequestLog`). |
| `estimator_client_keys` | Website keys, with the websites each works on. |

**Drizzle owns your migrations.** Point drizzle at the schema and generate:

```ts
// drizzle.config.ts
schema: ["./src/db/schema.ts", "./node_modules/@adminigloo/estimator/dist/schema.js", "./node_modules/@adminigloo/comms/dist/schema.js"],
```

```bash
npx drizzle-kit generate && npx drizzle-kit migrate
```

### Your migrations are owned by Prisma, Rails, Knex…

Another migration tool that owns the `public` schema will see these tables as
drift: Prisma's next `migrate dev` writes `DROP TABLE` for them, or asks to
reset the database. Keep them out of its sight, in **their own Postgres
schema**:

1. Create the schema and the tables once (a migration of your own tool that
   only runs this SQL, or by hand):

   ```sql
   CREATE SCHEMA IF NOT EXISTS adminigloo;
   SET search_path TO adminigloo;
   -- then the CREATE statements below
   ```

2. Give the estimator its own pool with that schema first on the path; nothing
   in the package names a schema, so every query lands there:

   ```ts
   import { Pool } from "pg";
   import { drizzle } from "drizzle-orm/node-postgres";
   const estimatorDb = drizzle(new Pool({ connectionString: process.env.DATABASE_URL, options: "-c search_path=adminigloo" }));
   createEstimatorHandlers({ db: estimatorDb, … });
   ```

Prisma (introspecting `public` only) never sees them. The full CREATE script
for the fourteen tables (a test runs it and compares it with the package's
schema, so it can't drift from what the package queries):

<!-- fresh-install-sql -->
```sql
CREATE TABLE "estimator_settings" (
  "id" text PRIMARY KEY,
  "tenant_id" text NOT NULL,
  "business_name" text NOT NULL DEFAULT '',
  "contact_email" text,
  "contact_phone" text,
  "lead_notify_emails" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "currency" text NOT NULL DEFAULT 'USD',
  "locale" text NOT NULL DEFAULT 'en-US',
  "time_zone" text NOT NULL DEFAULT 'UTC',
  "tax_rate_bp" integer NOT NULL DEFAULT 825,
  "quote_valid_days" integer NOT NULL DEFAULT 30,
  "follow_up_days" integer NOT NULL DEFAULT 3,
  "quote_footer" text,
  "default_labor_rate_cents" bigint NOT NULL DEFAULT 0,
  "contingency_bp" integer NOT NULL DEFAULT 0,
  "instant_estimates_enabled" boolean NOT NULL DEFAULT false,
  "photos_enabled" boolean NOT NULL DEFAULT true,
  "ai_daily_budget_cents" integer NOT NULL DEFAULT 100,
  "ai_per_requester_daily" integer NOT NULL DEFAULT 5,
  "brand_color" text,
  "sample_loaded_at" timestamp with time zone,
  "saved_at" timestamp with time zone,
  "estimate_rules" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX "estimator_settings_tenant_idx" ON "estimator_settings" ("tenant_id");

CREATE TABLE "estimator_products" (
  "id" text PRIMARY KEY,
  "tenant_id" text NOT NULL,
  "category" text,
  "name" text NOT NULL,
  "description" text,
  "measurement_mode" text NOT NULL DEFAULT 'area',
  "recipe" text,
  "recipe_config" jsonb,
  "allow_multiple" boolean NOT NULL DEFAULT true,
  "multiple_label" text,
  "max_quantity" integer NOT NULL DEFAULT 10,
  "base_price" bigint NOT NULL DEFAULT 0,
  "price_per_sqft" bigint,
  "price_per_linear_ft" bigint,
  "labor_cost" bigint NOT NULL DEFAULT 0,
  "labor_hours_per_unit_milli" integer NOT NULL DEFAULT 0,
  "labor_setup_hours_milli" integer NOT NULL DEFAULT 0,
  "labor_rate_cents" bigint,
  "waste_bp" integer NOT NULL DEFAULT 0,
  "pricing_basis" text NOT NULL DEFAULT 'markup',
  "markup_bp" integer NOT NULL DEFAULT 0,
  "margin_bp" integer NOT NULL DEFAULT 0,
  "minimum_charge" bigint NOT NULL DEFAULT 0,
  "range_mode" text NOT NULL DEFAULT 'percent',
  "contingency_bp" integer,
  "estimate_low_bp" integer NOT NULL DEFAULT 9000,
  "estimate_high_bp" integer NOT NULL DEFAULT 11500,
  "show_in_estimator" boolean NOT NULL DEFAULT true,
  "is_estimatable" boolean NOT NULL DEFAULT true,
  "sort_order" integer NOT NULL DEFAULT 0,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX "estimator_products_tenant_idx" ON "estimator_products" ("tenant_id", "is_active");

CREATE TABLE "estimator_components" (
  "id" text PRIMARY KEY,
  "tenant_id" text NOT NULL,
  "name" text NOT NULL,
  "unit_type" text NOT NULL DEFAULT 'flat',
  "unit_cost" bigint NOT NULL DEFAULT 0,
  "supplier" text,
  "sku" text,
  "note" text,
  "external_ref" text,
  "managed_externally" boolean NOT NULL DEFAULT false,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX "estimator_components_tenant_idx" ON "estimator_components" ("tenant_id", "is_active");
CREATE UNIQUE INDEX "estimator_components_tenant_ref_uniq" ON "estimator_components" ("tenant_id", "external_ref");

CREATE TABLE "estimator_product_components" (
  "id" text PRIMARY KEY,
  "product_id" text NOT NULL,
  "component_id" text NOT NULL,
  "quantity_milli" integer NOT NULL DEFAULT 1000,
  "per" text,
  "round_up" boolean NOT NULL DEFAULT false,
  "sort_order" integer NOT NULL DEFAULT 0,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX "estimator_product_components_product_idx" ON "estimator_product_components" ("product_id");

CREATE TABLE "estimator_options" (
  "id" text PRIMARY KEY,
  "product_id" text NOT NULL,
  "name" text NOT NULL,
  "option_type" text NOT NULL DEFAULT 'custom',
  "show_in_estimator" boolean NOT NULL DEFAULT true,
  "sort_order" integer NOT NULL DEFAULT 0,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX "estimator_options_product_idx" ON "estimator_options" ("product_id");

CREATE TABLE "estimator_option_values" (
  "id" text PRIMARY KEY,
  "option_id" text NOT NULL,
  "label" text NOT NULL,
  "price_modifier" bigint NOT NULL DEFAULT 0,
  "is_default" boolean NOT NULL DEFAULT false,
  "sort_order" integer NOT NULL DEFAULT 0,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX "estimator_option_values_option_idx" ON "estimator_option_values" ("option_id");

CREATE TABLE "estimator_estimates" (
  "id" text PRIMARY KEY,
  "tenant_id" text NOT NULL,
  "estimate_number" text NOT NULL,
  "status" text NOT NULL DEFAULT 'draft',
  "customer_name" text,
  "customer_email" text,
  "customer_phone" text,
  "job_address" text,
  "subtotal" bigint NOT NULL DEFAULT 0,
  "tax_rate_bp" integer NOT NULL DEFAULT 825,
  "tax_amount" bigint NOT NULL DEFAULT 0,
  "discount" bigint NOT NULL DEFAULT 0,
  "total" bigint NOT NULL DEFAULT 0,
  "range_low" bigint NOT NULL DEFAULT 0,
  "range_high" bigint NOT NULL DEFAULT 0,
  "range_reasons" jsonb,
  "currency" text NOT NULL DEFAULT 'USD',
  "cost" bigint,
  "notes" text,
  "internal_notes" text,
  "source" text NOT NULL DEFAULT 'staff',
  "photo_url" text,
  "quote_message" text,
  "quote_sequence" integer NOT NULL DEFAULT 0,
  "valid_until" timestamp with time zone,
  "sent_at" timestamp with time zone,
  "viewed_at" timestamp with time zone,
  "responded_at" timestamp with time zone,
  "approved_at" timestamp with time zone,
  "rejected_at" timestamp with time zone,
  "expired_at" timestamp with time zone,
  "converted_at" timestamp with time zone,
  "archived_at" timestamp with time zone,
  "expiry_notified_at" timestamp with time zone,
  "response_name" text,
  "response_note" text,
  "created_by" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "entered_at" timestamp with time zone,
  "entered_by" text,
  "use_type" text,
  "customer_company_band" text,
  "modifiers" jsonb,
  "minimum_cents" bigint,
  "recurring" jsonb,
  "terms" jsonb
);
CREATE INDEX "estimator_estimates_tenant_idx" ON "estimator_estimates" ("tenant_id", "status");
CREATE UNIQUE INDEX "estimator_estimates_tenant_number_uniq" ON "estimator_estimates" ("tenant_id", "estimate_number");
CREATE INDEX "estimator_estimates_tenant_created_idx" ON "estimator_estimates" ("tenant_id", "created_at");
CREATE INDEX "estimator_estimates_tenant_valid_idx" ON "estimator_estimates" ("tenant_id", "status", "valid_until");

CREATE TABLE "estimator_estimate_items" (
  "id" text PRIMARY KEY,
  "estimate_id" text NOT NULL,
  "product_id" text,
  "description" text NOT NULL,
  "measurement" jsonb,
  "quantity" integer NOT NULL DEFAULT 1,
  "unit_price" bigint NOT NULL DEFAULT 0,
  "labor_price" bigint NOT NULL DEFAULT 0,
  "total" bigint NOT NULL DEFAULT 0,
  "low_total" bigint NOT NULL DEFAULT 0,
  "high_total" bigint NOT NULL DEFAULT 0,
  "price_overridden" boolean NOT NULL DEFAULT false,
  "cost" bigint,
  "recipe" text,
  "inputs" jsonb,
  "derived" jsonb,
  "takeoff_id" text,
  "corrections" jsonb,
  "selected_options" jsonb,
  "option_snapshot" jsonb,
  "sort_order" integer NOT NULL DEFAULT 0,
  "notes" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "line_kind" text NOT NULL DEFAULT 'item',
  "modifier_id" text
);
CREATE INDEX "estimator_estimate_items_estimate_idx" ON "estimator_estimate_items" ("estimate_id");

CREATE TABLE "estimator_client_keys" (
  "id" text PRIMARY KEY,
  "tenant_id" text NOT NULL,
  "label" text NOT NULL,
  "key_prefix" text NOT NULL,
  "key_hash" text NOT NULL,
  "allowed_origins" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "revoked_at" timestamp with time zone,
  "last_used_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX "estimator_client_keys_hash_idx" ON "estimator_client_keys" ("key_hash");
CREATE INDEX "estimator_client_keys_tenant_idx" ON "estimator_client_keys" ("tenant_id");

CREATE TABLE "estimator_quote_tokens" (
  "id" text PRIMARY KEY,
  "tenant_id" text NOT NULL,
  "estimate_id" text NOT NULL,
  "token_hash" text NOT NULL,
  "quote_sequence" integer,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX "estimator_quote_tokens_hash_idx" ON "estimator_quote_tokens" ("token_hash");
CREATE INDEX "estimator_quote_tokens_estimate_idx" ON "estimator_quote_tokens" ("tenant_id", "estimate_id");

CREATE TABLE "estimator_photos" (
  "id" text PRIMARY KEY,
  "tenant_id" text NOT NULL,
  "estimate_id" text,
  "file_id" text NOT NULL,
  "url" text NOT NULL,
  "content_type" text NOT NULL,
  "size_bytes" integer NOT NULL,
  "width" integer NOT NULL,
  "height" integer NOT NULL,
  "sha256" text NOT NULL,
  "source" text NOT NULL DEFAULT 'public',
  "requester_hash" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "linked_at" timestamp with time zone
);
CREATE INDEX "estimator_photos_estimate_idx" ON "estimator_photos" ("tenant_id", "estimate_id");
CREATE INDEX "estimator_photos_hash_idx" ON "estimator_photos" ("tenant_id", "sha256");
CREATE INDEX "estimator_photos_created_idx" ON "estimator_photos" ("tenant_id", "created_at");
CREATE INDEX "estimator_photos_requester_idx" ON "estimator_photos" ("tenant_id", "requester_hash", "created_at");

CREATE TABLE "estimator_takeoffs" (
  "id" text PRIMARY KEY,
  "tenant_id" text NOT NULL,
  "product_id" text NOT NULL,
  "recipe" text NOT NULL,
  "photo_hash" text NOT NULL,
  "photo_id" text,
  "status" text NOT NULL DEFAULT 'pending',
  "observation" jsonb,
  "confidence" text,
  "model" text,
  "input_tokens" integer NOT NULL DEFAULT 0,
  "output_tokens" integer NOT NULL DEFAULT 0,
  "cost_micros" bigint NOT NULL DEFAULT 0,
  "cost_estimated" boolean NOT NULL DEFAULT false,
  "requester_hash" text,
  "error" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "completed_at" timestamp with time zone
);
CREATE UNIQUE INDEX "estimator_takeoffs_photo_idx" ON "estimator_takeoffs" ("tenant_id", "product_id", "photo_hash");
CREATE INDEX "estimator_takeoffs_tenant_created_idx" ON "estimator_takeoffs" ("tenant_id", "created_at");
CREATE INDEX "estimator_takeoffs_requester_idx" ON "estimator_takeoffs" ("tenant_id", "requester_hash", "created_at");

CREATE TABLE "estimator_requester_salts" (
  "day" text PRIMARY KEY,
  "salt" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE "estimator_photo_requests" (
  "id" text PRIMARY KEY,
  "tenant_id" text NOT NULL,
  "product_id" text,
  "outcome" text NOT NULL,
  "http_status" integer NOT NULL,
  "network_key" text NOT NULL,
  "country" text,
  "region" text,
  "city" text,
  "user_agent" text,
  "bot_like" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX "estimator_photo_requests_tenant_created_idx" ON "estimator_photo_requests" ("tenant_id", "created_at");
CREATE INDEX "estimator_photo_requests_network_idx" ON "estimator_photo_requests" ("tenant_id", "network_key", "created_at");
```

With `./comms`, its three tables, in the same schema:

```sql
CREATE TABLE "comms_templates" (
  "id" text PRIMARY KEY,
  "tenant_id" text NOT NULL,
  "key" text NOT NULL,
  "channel" text NOT NULL DEFAULT 'email',
  "subject" text,
  "body" text NOT NULL,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX "comms_templates_tenant_key_idx" ON "comms_templates" ("tenant_id", "key");

CREATE TABLE "comms_messages" (
  "id" text PRIMARY KEY,
  "tenant_id" text NOT NULL,
  "channel" text NOT NULL,
  "to_address" text NOT NULL,
  "template_key" text,
  "subject" text,
  "body" text NOT NULL,
  "status" text NOT NULL,
  "error" text,
  "provider_id" text,
  "missing_vars" jsonb,
  "scheduled_id" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX "comms_messages_tenant_idx" ON "comms_messages" ("tenant_id", "created_at");
CREATE INDEX "comms_messages_recipient_idx" ON "comms_messages" ("tenant_id", "to_address", "template_key", "created_at");
CREATE INDEX "comms_messages_scheduled_idx" ON "comms_messages" ("scheduled_id");

CREATE TABLE "comms_scheduled" (
  "id" text PRIMARY KEY,
  "tenant_id" text NOT NULL,
  "channel" text NOT NULL DEFAULT 'email',
  "to_address" text NOT NULL,
  "template_key" text NOT NULL,
  "vars" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "send_at" timestamp with time zone NOT NULL,
  "status" text NOT NULL DEFAULT 'pending',
  "ref_type" text,
  "ref_id" text,
  "dedupe_key" text,
  "min_interval_ms" bigint,
  "expires_at" timestamp with time zone,
  "attempts" integer NOT NULL DEFAULT 0,
  "last_error" text,
  "claimed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX "comms_scheduled_due_idx" ON "comms_scheduled" ("status", "send_at");
CREATE INDEX "comms_scheduled_ref_idx" ON "comms_scheduled" ("tenant_id", "ref_type", "ref_id");
CREATE UNIQUE INDEX "comms_scheduled_dedupe_idx" ON "comms_scheduled" ("tenant_id", "dedupe_key") WHERE "dedupe_key" IS NOT NULL;
```

## How prices are built

A product's price comes from what the business actually pays. For one set of
quantities (the recipe's, below):

1. **Supplies per item**: each supply's cost × its quantity per unit of
   measure × the quantity (`per` = a measurement like `rampFt`, or `item`). A
   supply marked **bought whole** (`roundUp`, on by default for an "each"
   supply) is rounded UP to whole units per item first: a post every 4 ft on a
   21-ft ramp is 6 posts, not 5.25.
2. **Other costs** (0.2's base price and per-unit rates), once per item.
3. **Supplies per job** (`per` = `job`): once.
4. **Waste** % on what is bought by the foot or square foot (not a permit, a
   delivery, a landing, or anything bought whole: rounding up is the spare).
5. **Labor**: hours per unit of measure × the rate (× items), plus setup hours
   once. The rate is the product's, else the settings' default. Hours at a $0
   rate are flagged in the admin ("labor is priced at $0").
6. **Cost** = all of the above.
7. **Price** = cost × (1 + markup), or cost ÷ (1 − target margin).
8. **Options** are added after markup: a "+$120" option adds $120.
9. Never below the **minimum**.

The worked example (the sample "Modular aluminum ramp": aluminum section
$95.00/ft, handrail $18.00 × 2 per ft, a post every 4 ft at $42.00 (bought
whole), a top landing $640, a resting landing $640 each, permit $150 and
delivery $85 per job, 0.35 h per ft + 2 h setup at $65/h, 5% waste, 40%
markup, $1,500 minimum):

| Ramp | Section + handrail | Waste | Posts (whole) | Job + landings | Labor + setup | Cost | Price |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 21 ft | $2,751.00 | $137.55 | 6 × $42 = $252.00 | $875.00 | $607.75 | $4,623.30 | **$6,472.62** |
| 23 ft | $3,013.00 | $150.65 | 6 × $42 = $252.00 | $875.00 | $653.25 | $4,943.90 | **$6,921.46** |
| 24 ft | $3,144.00 | $157.20 | 6 × $42 = $252.00 | $875.00 | $676.00 | $5,104.20 | **$7,145.88** |
| 32 ft, 1 landing | $4,192.00 | $209.60 | 8 × $42 = $336.00 | $1,515.00 | $858.00 | $7,110.60 | **$9,954.84** |

**The range is the measurement's own uncertainty, priced** (not a flat
percentage). "3 steps, height unknown" is 7–8 in a step → 21–24 in of rise →
priced at 21 ft and at 24 ft: **$6,472.62 – $7,145.88**. The line is saved,
and quoted, at the owner's **typical** step, 7.5 in (the middle of the band):
22.5 in → 23 ft, **$6,921.46**, never at the cheapest end of its own range.
"3 steps × 7.5 in" is that one number. An owner can add a contingency %
(default 0) that widens what is shown, never the price. A product can still
use 0.2's percentage band ("Percentage band (older)"); then the line is saved
at the band's midpoint.

The admin's **Test a quote** shows every line of the cost, the price and the
margin; the product list shows each product's price for an everyday answer
("3 steps: $6,921, margin 28.6%"). Customers only ever see prices: a cost, a
supply price, a markup or a margin never leaves the server on a public route,
and staff without `estimator.costs.view` see prices only (and can test the
saved product, not unsaved price changes).

### Already have a price list?

If your business already keeps what things cost in your own system (a
`services` table, an ERP), feed the supplies FROM it instead of keeping two
lists. A nightly job, by your own reference (a SKU, a service code):

```ts
import { upsertComponentByRef } from "@adminigloo/estimator";

for (const row of await db.select().from(services)) {
  await upsertComponentByRef(estimatorDb, tenantId, row.code, {
    name: row.name,
    unitType: "per_unit",          // per_linear_ft | per_sqft | per_unit | flat
    unitCost: row.costCents,       // what the business PAYS: markup goes on top
    supplier: "Our price list",
  });
}
```

One statement per row (`ON CONFLICT (tenant_id, external_ref) DO UPDATE`), so
a re-run changes nothing and two runs can't make two rows. A synced supply is
**managed outside**: the price book shows where its cost comes from and
refuses a cost change there (`managed_externally`), so the next sync never
silently undoes an owner's edit. Attach each supply to products once, in the
price book; every price using it moves when the sync changes its cost.
`getComponentByRef` reads one back. Going the other way, the staff handler's
`onPriceBookChange` hears every saved change (`{ tenantId, kind: "product" |
"supply" | "sample", id, action, userId }`) for a host that mirrors the price
book into its own records.

If your list holds SELL prices rather than costs, put them on the product
(Price → Other costs, or a supply with a 0% markup) knowing the admin will
then show a 0% margin.

## What customers are asked

Each product has a **recipe**: the questions a customer can answer with their
eyes or a tape measure, and the code that turns the answers into what is
priced. The widget shows the server's fields and sentences exactly; it never
works anything out itself.

| Recipe | The customer is asked | The code works out |
| --- | --- | --- |
| **Steps up to a door (ramp)** | "How many steps go up to the door?" (required; "2 steps and the porch is 3"), "Height of one step (optional)", and behind "More ways to measure", the total height | rise = steps × height; feet of ramp at the slope (ADA 1:12: a foot of ramp per inch of rise), rounded up to whole feet; a resting landing for every 30 in of rise |
| **Width × length** | Width and length (in feet, or inches), or a common size | square feet and the edge |
| **A length** | One length they can measure | feet |
| **A count** | "How many?" in the owner's words ("How many doorways need one?") | the count |

**Without a measured height**, the owner's step height band is used (default
7–8 in, typical 7.5), and the price says so plainly: "Based on an estimated
step height of 7–8 in. Measure one step and enter it for a tighter estimate."
With a height (or the total), the range collapses to one number. A total that
can't be the steps given (under 4.5 or over 9 in a step: "3" meant as 3 feet)
is questioned on its field, never silently priced. No text a customer reads
for a ramp mentions a "length of run".

"How many ramps?" is shown only for a product the owner marks as sold in
multiples. Every label, help text, the typical step height and its range,
whether the photo's step height is used, the slope, the rounding, the landing
rule, what the photo should show and the photo tip are the owner's to change
in the price book, with a live preview of exactly what the customer will be
asked.

## Photos

**Kept for the business.** A customer's photo (and any staff add) is stored
through a `photoStore` you pass in, linked to the estimate on submit, and shown
in the editor. A visitor may leave at most 12 photos in any 24 hours, sent
with a lead or not (the business at most 500 from all its visitors;
`photoLimits` on the handler), counted in the database. A photo is named in
plain words on the way to the store ("Customer photo.jpg", "Estimate
photo.jpg" for one staff added): `filename` is a name a person reads, not a
unique key, so keep the bytes under a key of your own. Unsubmitted photos are deleted after 48 hours (`purgeOrphanPhotos`,
from the cron; pass `timeBudgetMs` and it keeps going, a batch at a time,
until they are gone or the time is up).

```ts
const photoStore: EstimatorPhotoStore = {
  put: async ({ tenantId, bytes, contentType, filename }) => {/* save; return { fileId, url } */},
  delete: async ({ tenantId, fileId }) => {/* remove */},
  urlFor: ({ url }) => url, // optional: a signed URL for staff
  attach: async ({ tenantId, fileId, record }) => {/* optional (0.5): file it on its estimate */},
};
```

With `@adminigloo/storage` 0.2 the store is `storage.purposeStore("estimator.photo")`
(see [Alerts and files](#alerts-and-files-tenancy-2b-1)): the photo is kept
privately, put on its estimate once the lead is saved (`attach`), and a store
that is full, or refuses the file, is answered with the estimator's own
sentence, never an error page.

**The AI does no math.** The model is asked only to count risers and judge one
riser's height, and answers a tiny strict JSON
(`{"seen":true,"risers":3,"riserHeightIn":{"low":7.5,"high":8.5},"confidence":"medium"}`).
The code checks it, pre-fills the count, and does the rest. A low-confidence
height is never priced from, and a photo's height is kept inside the owner's
own band: 7.5–8.5 in on a 7–8 in band prices 7.5–8; a 9–12 in guess prices the
owner's 7–8 and says what the photo showed. The owner can switch the photo's
height off ("the photo fills the count only").

**As cheap as possible.** Claude Haiku 4.5 by default (`claude-haiku-4-5`, $1 /
$5 per million tokens); the browser shrinks the photo to ≤ 768 px first; a few
short prompt lines; 150 output tokens at most; no thinking; one try, 12
seconds at most. That is about **$0.001 a photo** (run the eval below for the
real figure on your photos). And:

- the same photo for the same product is **read once** (the cache);
- **no reading at all** when the customer has already typed the measurement;
- a **daily budget** per business (default $1.00) and a **daily cap per
  person** (default 5): both fail closed with "please count the steps and
  enter the number". A reading in progress counts against the budget at the
  most it can cost, so a burst of visitors can't overrun it;
- every call is a row with its tokens and cost, and `recordUsage` hears it.

```ts
import Anthropic from "@anthropic-ai/sdk";
import { createAnthropicTakeoffRunner } from "@adminigloo/estimator/anthropic";
const takeoff = { model: createAnthropicTakeoffRunner({ client: new Anthropic() }), recordUsage };
```

Give the route at least 30 seconds (`maxDuration` on Vercel): a reading gives
up after 12.

**The accuracy eval** (`eval/takeoff/`, not published, never run by `pnpm test`):
`node eval/takeoff/run.mjs --yes` reads a set of photos (the founder's porch —
two steps and a deck, three risers — and others you add) and reports how often
the count and the height were right, and what each photo cost. Without `--yes`
it only shows what it would send and cost, and how many real photos it found.
It shrinks photos exactly as the widget does (with `sharp`, a dev dependency)
and refuses to run without it. See `eval/takeoff/README.md`.

## Quotes

- **Send** (`sendQuote`): a draft with lines and the customer's email becomes
  `sent`, good for `quoteValidDays` (or what staff choose). The customer is
  emailed a link to `/quote/[token]`. Refused (`settings_incomplete`) until the
  business has saved its name. The estimate's `sendWarnings` name, BEFORE the
  send, every line still showing a range and what it is priced at ("Line 1 is
  priced at 3 steps, 7.5 in each (estimated), 23 ft of ramp. The range was
  $6,473 – $7,146…"); the quote's line says the same basis.
- **The link** opens the quote with no account: the business's name, the lines,
  the total with tax, the date it's good until, Accept / Decline with a note.
  Only hashes of the links are stored; every email mints its own.
- **Versions.** Every send is a new version (`PublicQuote.version`). An
  answer names the version the customer saw, and an accept from a page showing
  an older one is refused (`quote_changed`) with the new one shown. A link from
  before the quote was sent again stops working, so a quote emailed to the wrong
  address is cut off by correcting the address and sending it again.
- **First view** marks it `viewed`. **Accept / decline** is one atomic update: a
  double tap accepts once; a decline after an accept is refused; past its date
  it expires and says to call.
- **Revise** takes a sent quote back to a draft (its link says "We're updating
  this quote"); send it again when ready. **Resend** emails a fresh link
  without changing the date or the version.
- **Follow-up**: N days after sending (`followUpDays`, default 3), if nobody has
  answered. Withdrawn on any answer, revise or expiry.
- **Expiry**: `expireQuotes` (the cron, the admin, and lazily on view). Each
  expiry is announced and then stamped; a run cut off part-way leaves the rest
  for the next run (`timeBudgetMs` stops it cleanly), so no customer or office
  goes untold.

## Settings

`getEstimatorSettings` / `updateEstimatorSettings`, one row per business:
business name, contact email and phone, lead alert addresses (up to 5),
currency, locale, time zone, tax rate (0–30%), quote validity, follow-up days,
quote footer, default labor rate, default contingency, instant estimates on/off,
photos on/off, the daily AI budget and per-person cap, brand colour. A business
that never saved settings reads the defaults (8.25% tax, UTC, instant estimates
off) and — until a save with the business's name — takes no leads and sends no
quote (`estimatorReady`). Its public estimate page opens only once the owner
also switches instant estimates on (`publicEstimatesOpen`; off by default since
0.9, see below). The admin's notices say so, and what
else is left: a product that prices at $0, labor hours at a $0 rate, no
product on the website yet, photo reading off and why.

## HTTP handlers

Both are one `handle(req)` routed by path suffix; mount each at any base with a
catch-all route.

```ts
// app/api/estimator/[...path]/route.ts — the website (and the embed on other sites)
const { handle } = createEstimatorHandlers({ db, tenantId: "primary", photoStore, takeoff, onEvent, rateLimit, requesterKey });
export { handle as GET, handle as POST, handle as OPTIONS };

// app/api/admin/estimator/[...path]/route.ts — staff
const { handle } = createEstimatorAdminHandlers({ db, tenantId: "primary", authorize, photoStore, photoReading: true, onEvent, quoteUrl });
```

**Public** (`{base}/v1/…`): `GET config`, `POST options`, `POST calculate`
(never calls the model), `POST photo` (201), `POST takeoff`, `POST submit`
(201), `GET quote/:token`, `POST quote/:token/accept`, `POST quote/:token/decline`
(both with `version`). With `x-adminigloo-key` it serves the embed on the
business's own website: the key's allowed websites are checked and CORS
answers that page. Without a key it serves the business's own pages
(same-origin: a POST from any other page is refused, a page on another
subdomain of the same domain included, since it carries the signed-in
session cookie; your own website uses the key). Every body is read with a
cap, counted as it arrives (a photo body about 900 KB), so a server with no
platform limit is never made to hold a huge request. The lead form's
honeypot and minimum fill time run before any database work.

**The rate limit.** `rateLimit(req, bucket, { tenantId, keyId })` is asked per
bucket (`read`, `calculate`, `photo`, `takeoff`, `submit`, `respond`); `false`
or a throw is a 429. **Without `rateLimit` every public route is unlimited**:
only the AI budget, the per-visitor reading count and the photo cap (all in
the database) still hold. The smallest one, per instance:

```ts
const hits = new Map<string, number[]>();
const LIMITS = { read: 120, calculate: 120, photo: 20, takeoff: 10, submit: 5, respond: 10 } as const; // per hour
const rateLimit = (req: Request, bucket: keyof typeof LIMITS) => {
  const key = `${bucket}:${clientIpKey(req) ?? "none"}`;
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 3_600_000);
  recent.push(now);
  hits.set(key, recent);
  return recent.length <= LIMITS[bucket];
};
```

Use a shared store (Redis, Upstash) when you run more than one instance.

**Who is asking.** `requesterKey(req)` names the visitor for the per-person
reading count and the photo cap. The default, `clientIpKey`, reads the address
your nearest proxy appended to `X-Forwarded-For`. Match it to what sits in
front of your app:

| In front of the app | `requesterKey` |
| --- | --- |
| Vercel, or one proxy (nginx, a load balancer) | the default (`clientIpKey`) |
| Two proxies, each appending (Cloudflare → nginx) | `createClientIpKey({ trustProxy: 2 })` |
| Cloudflare, every request through it | `createClientIpKey({ cloudflare: true })` (reads `CF-Connecting-IP`) |
| A Cloudflare tunnel to the app | `createClientIpKey({ cloudflare: true })` |
| Nothing (a laptop, a test) | the default: no address, so `null` |

The key is never stored: rows keep an HMAC of it under that UTC day's random
salt, cleared after the next day ([0.8](#who-asked-without-keeping-who-they-are)).
A request it can't place (`null`) shares **one shared bucket** with every other
such request: behind a proxy you haven't told it about, every visitor counts as
the same person and is refused after a few readings. `cloudflare: true` is only
for an app that really can't be reached except through Cloudflare (anyone else
can send that header).

**Staff** (`{base}/v1/admin/…`): status, usage, photo requests (0.8), settings, products (and their
supplies, options, reorder, preview), supplies, the sample catalog, estimates
(search, create, edit lines, photos, send, resend, revise, status, link,
archive, duplicate, convert), expire, website keys. Each route asks
`authorize(req, permission, tenantId)` for one permission
(`ESTIMATOR_ADMIN_ROUTE_PERMISSIONS`); routes that can carry a cost also ask
`estimator.costs.view` and strip costs, markups, margins and the default labor
rate without it. `photoReadingOff` ("not_installed", "no_key",
"model_unpriced") words the "photo reading is off" notice. No CORS, ever.

**The wire.** Every request and response body is a TypeScript type the package
exports (`import type { CalculateBody, CalculateResponse, PublicQuote, … } from
"@adminigloo/estimator"`, from `src/wire.ts`): a host writing its own
transport (server actions, tRPC) builds against those. Errors are `{ error: {
code, message, issues? } }`; `WIRE_ERROR_STATUS` maps each code to its HTTP
status. An unexpected error is a 500 with a fixed message, reported to
`onError`, never its own text.

## Emails (`./comms`)

```ts
import { createEstimatorCommsListener } from "@adminigloo/estimator/comms";
const estimatorComms = createEstimatorCommsListener({
  db, senders,
  quoteUrl: (token) => `${APP_URL}/quote/${token}`,
  adminEstimateUrl: (id) => `${APP_URL}/admin/estimates/${id}`,
  bookUrl: (estimate) => `${APP_URL}/book-visit?estimate=${estimate.id}`,
  followUpRuns: { dailyAtUtc: "14:00" },   // when your cron runs (below)
});
// onEvent: estimatorComms.onEvent on both handlers.
```

| Event | Customer | Office |
| --- | --- | --- |
| A lead | a copy of their estimate | "New lead: Pat Lee, $8,610 – $9,955" with why it's a range, the photo reading, what the customer changed, the photo count, a link |
| Quote sent | the quote, with its link | — |
| Accepted | thanks, and the next step (book the visit) | "Quote accepted", with their note |
| Declined | — | "Quote declined", with their note |
| Expired | that it expired | "Quote expired" |

Seven templates (`estimate_lead_customer`, `estimate_lead_staff`, `quote_sent`,
`quote_follow_up`, `quote_accepted_customer`, `quote_expired_customer`,
`quote_staff_notice`), inserted once per business and never overwritten, so an
owner's edits in the comms admin stay.

### What the emails look like (0.11)

Each email is two parts. The **plain text** is the template, with the quote
link in full. The **HTML part** is designed (comms 0.7's
`renderEmailDocument`): the company's logo and name under a bar of its brand
color, a greeting and one plain line, then the quote itself, as the customer's
quote page shows it (`peekQuote`): its number, date and good-until date, every
line with what it rests on, its quantity and amount, the discount, subtotal,
sales tax and a bold total, the monthly lines in a card of their own, and the
business's terms (`quoteFooter`). One button where the text has a raw link:
"Review and accept" on the quote and its follow-up, "Pick a time for the work"
(with a small "View or print your quote" link) on the thank-you, "Ask for an
updated quote" (a `mailto:`, else a `tel:`) on the expiry note. The footer
has the company's address, phone (`tel:`) and email (`mailto:`). The
customer's copy of a lead shows the estimate's lines as ranges and the range
as its total. The office's emails open with a summary card (a new lead and its
range; a quote accepted, declined or lapsed and its total), then the customer
(name, `mailto:` email, `tel:` phone, address, notes), the lines, and a
button into the app.

- The logo shows only from an https URL (the company's logo, through
  `company`); without one, the name stands alone. With its own size
  (`company(tenantId).logoWidth` / `logoHeight`, which Tenancy 0.9.3's
  `companyProfile` records on upload) it is written at the size it is drawn,
  and Outlook for Windows shows it too; without, Outlook for Windows shows the
  name alone. The address comes from `company(tenantId).address` (one line, or
  Tenancy's parts). The office's own emails have the name alone in the footer.
- The number on the quote card, in the office's summary and in the preview
  line is the one the subject shows (`vars.estimateNumber`, as the text was
  rendered), not the stored row's: a host that shows numbers differently from
  how they're stored (a "Q-" prefix over the stored "EST-") maps them in the
  event and in its `beforeSend` wrapper, and the HTML follows, the queued
  follow-up included.
- A line of several shows the price of one ("2 × $200.00") when it divides
  into whole cents, else "Qty 2".
- An owner who edited a template sees their words in the HTML too, with the
  link lines taken out (the button carries the link): what they wrote before
  the link opens the email in place of the designed opening, and what they
  wrote after it (a sign-off) closes it, under the quote and the button:
  `estimatorOwnerWords` (`{ opening, closing }`).
- Everything a customer or the business typed is HTML-escaped, and a customer's
  link-shaped text is broken, as in the text.
- A host that sends through its own mailer builds the same HTML with
  `estimatorEmailParts` and `estimatorEmailHtml`. Office emails go to the lead alert
addresses (or `staffEmails`), never for a change staff made themselves.
Anything a visitor typed (name, address, notes, an accept note) is one line
with any link broken, in the office's emails as much as the customer's.

### The cron

One route, called once a day (or more often), with a shared secret:

```ts
// app/api/cron/estimator/route.ts
export const maxDuration = 60;
export async function POST(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response("unauthorized", { status: 401 });
  }
  try {
    await runDueMessages(db, senders, { beforeSend: async (row) => (await estimatorComms.beforeSend(row)) ?? "send" });
  } finally {
    await estimatorComms.redactSent();
  }
  const expired = await expireQuotes(db, tenantId, { onEvent: estimatorComms.onEvent, timeBudgetMs: 20_000 });
  const photos = await purgeOrphanPhotos(db, photoStore, { timeBudgetMs: 20_000 });
  return Response.json({ expired: expired.expired, announced: expired.announced, photosDeleted: photos.deleted });
}
```

Refuse every call while `CRON_SECRET` is unset, or a stranger can send your
follow-ups. Vercel Cron sends `Authorization: Bearer $CRON_SECRET` itself.
Anywhere else, a scheduler calls it, for example GitHub Actions:

```yaml
# .github/workflows/estimator-cron.yml
on:
  schedule:
    - cron: "0 14 * * *"   # 14:00 UTC
jobs:
  run:
    runs-on: ubuntu-latest
    steps:
      - run: curl -fsS -X POST -H "Authorization: Bearer ${{ secrets.CRON_SECRET }}" https://your-site.example/api/cron/estimator
```

Tell the listener when that is (`followUpRuns: { dailyAtUtc: "14:00" }`, or
`{ everyMinutes: 15 }`): a follow-up goes on the last run at or before its
day. GitHub's schedules can run late, or be skipped when GitHub is busy; a
follow-up then goes on the next run, and nothing is lost (expiries that
weren't announced are announced next time).

`beforeSend` re-checks a follow-up at send time (answered, revised, expired →
skipped) and adds a fresh link; `redactSent` scrubs every link from the
delivery log.

## Events

`lead.received`, `quote.sent`, `quote.viewed`, `quote.accepted`,
`quote.declined`, `quote.expired`, `quote.revised`, `estimate.converted`: one
envelope (`{ id, type, tenantId, estimateId, occurredAt, actor, data: {
estimate, notify, via?, note? } }`), delivered **after commit**, awaited in
order, contained (a throwing listener never fails the action), with no link,
key, cost or internal note in it, and none for a no-op.

## Permissions

`estimatorPermissions` (tenant keys, for your `definePermissions`):
`estimator.view` (everyone), `estimator.estimates.manage` (owner, admin,
member), `estimator.costs.view` (owner, admin), `estimator.pricebook.manage`
(owner, admin), `estimator.settings.manage` (owner, admin).

## Booking the visit and invoicing

`createEstimatorAdminHandlers` takes `links.bookVisitUrl` (scheduling 0.4's
`VisitPicker` with `estimateId`), `links.visits`, `links.invoice`, and
`convertToInvoice` — your function that, in one transaction, builds the
invoice (`invoiceInputFromEstimate` from `@adminigloo/invoicing`) and calls
`markEstimateConverted`. An accepted quote then offers "Book the visit" and
"Make an invoice".

## Companies (Tenancy 2a)

One deployment quotes for many companies. Everything below is optional:
without it, 0.4 behaves exactly as 0.3 for one business.

| Option | On | What it does |
| --- | --- | --- |
| `company(tenantId)` | both handlers, the comms listener, `resolveEstimatorSettings` | The business's name, time zone, contact details, logo and color from the host's company profile, and (0.11, optional) its `address` for the emails' footer and its logo's own `logoWidth` / `logoHeight` (pixels; Tenancy 0.9.3 records them) so the emails can size the logo for Outlook for Windows. They override the estimator's own; the settings screen shows them read-only under "These come from your company settings." (`companySettingsHref`). A throw is reported and treated as no company for that request. |
| `admit(tenantId, req)` | public handlers | Asked once per request on BOTH paths, the web address and the website embed key, before any other work. `{ open: false, message }` answers 409 `estimates_closed` with that sentence. |
| `aiBudgetCeilingCents` | both handlers | The site's ceiling on photo-reading spend per company per day: the budget a reading checks is the lower of the company's own setting and this, applied before any photo is read. The settings screen says "Up to $x.xx a day on this site." Default: no ceiling. |
| `quoteUrl`, `links.bookVisitUrl` | staff handlers, comms listener | May be async: links are built from the company's web address. |
| `staffEmails` | comms listener | A list, or `(tenantId) => list`: where "new estimate" notices go. With tenancy: the company's own inbox. A reply to one reaches the customer it is about. |
| `invoiceAccess(req, need, tenantId)` | staff handlers | The host's INVOICE permission, asked beside the estimator's own: "Turn into an invoice" needs `"manage"` (else 403 "You can't raise invoices…"), and an estimate's page shows the invoice it became only with `"view"`. Same answers as `authorize`. Without it, the estimator's own permission decides. |
| `aiSiteBudgetCents` | public handlers | A daily ceiling on photo reading for EVERY business the handler serves together, beside each one's own: past it, every business's reading pauses until tomorrow (UTC). Default: none. |
| `siteNotices: "company"` | staff handlers | The site's own setup gaps (no AI key, no file storage) in a company's words — "isn't available on this site yet" — never a setting it can't change. |

Under a path that names its company (`resolveTenant`), an embed key counts only
if it is THAT company's: another company's key is "not found", and its "last
used" is left alone (`verifyClientKey(db, key, { tenantId })`). The web address
decides, never the key.

The sample price book comes for a trade: `loadSampleCatalog(db, tenantId, {
trade: "lawn" | "cleaning" | "ramps" })` (the route takes `{ trade }`; none is
0.3's ramps sample), and `SAMPLE_CATALOGS` holds all three.

**Route tables and checklist items.** `ESTIMATOR_ADMIN_ROUTES` and
`ESTIMATOR_PUBLIC_ROUTES` list every route with its permission (another
company's id in a path answers 404). `estimatorChecklistItems({ priceBook,
settings, embed })` gives the setup steps ("Add the work you sell and its
prices", "Set your tax rate and quote rules", …) for tenancy's checklist.

With `@adminigloo/tenancy`:

```ts
import { createEstimatorAdminHandlers, createEstimatorHandlers } from "@adminigloo/estimator";
import { createEstimatorCommsListener } from "@adminigloo/estimator/comms";
import { createCompanyRouteSeams, createPublicCompanySeams } from "@adminigloo/tenancy/server";

const company = (id: string) => tenancy.companyProfile(id);
const quoteUrl = async (token: string, id: string) => `${origin}${(await company(id))?.publicPath}/quote/${token}`;
const AI_CEILING = 500; // $5.00 a day per company
const listener = createEstimatorCommsListener({
  db, senders, quoteUrl, company,
  staffEmails: async (id) => (await company(id))?.inbox ?? [],
});

const pub = createPublicCompanySeams({ tenancy });               // /api/t/{web address}/estimator/…
export const publicEstimator = createEstimatorHandlers({
  db, resolveTenant: pub.resolveTenant, admit: pub.admit, company,
  aiBudgetCeilingCents: AI_CEILING, photoStore, takeoff, onEvent: listener.onEvent,
});

const seams = createCompanyRouteSeams({ tenancy, principal: (req) => getSignedInUser(req) });   // /api/app/{id}/estimator/…
export const staffEstimator = createEstimatorAdminHandlers({
  db, resolveTenant: seams.resolveTenant, authorize: seams.authorize, company,
  companySettingsHref: "/app/settings#company",
  aiBudgetCeilingCents: AI_CEILING, quoteUrl, photoStore, onEvent: listener.onEvent,
});
```

An embed key names its own company, so a request through the key skips
`resolveTenant`; `admit` still runs for it (a suspended company's website
widget says it isn't taking estimates).

**A foreign host** passes its own `resolveTenant(req)`,
`authorize(req, permission, tenantId)` (returning `{ userId }`, `false`, or a
`Response`), `admit`, `company` and `staffEmails` from its own tables.

## Alerts and files (Tenancy 2b-1)

0.5 lets a company hear about its leads in the app (a bell, with
`@adminigloo/notifications`) and keep its estimate photos privately
(`@adminigloo/storage`). Everything here is optional: a host passing none of
it gets 0.4's behaviour. The estimator imports neither package; the shapes are
declared here and match theirs exactly.

### The alert kinds

| Kind | Alert settings says | Default | The email |
| --- | --- | --- | --- |
| `estimator.lead` | "Someone asks for an estimate" | In the app and by email | the estimator's office email (`estimate_lead_staff`) |
| `estimator.quote.accepted` | "A customer accepts a quote" | In the app and by email | the office notice (`quote_staff_notice`) |
| `estimator.quote.declined` | "A customer declines a quote" | In the app and by email | the office notice |
| `estimator.quote.expired` | "A quote lapses unanswered" | In the app and by email | the office notice |

All are under "Estimates", for the "New estimate requests and quote answers"
group (key `estimates`, chosen from people with `estimator.view`); until the
owner chooses people for it, it is the company's owner. Staff-made changes
alert nobody.

`estimatorAlertsFor(event, { hrefs: { estimate: "/app/estimates/{id}" }, locale })`
is pure (the event has everything):

| Event | Title | Body |
| --- | --- | --- |
| a lead | "New estimate request: Pat Rivera, $480 – $620 + tax (EST-2026-0001)": the price as the office email and the customer were told it (before tax, "+ tax" when tax applies) and the estimate's number | up to three lines ("Modular aluminum ramp × 1"), "and 2 more", the address, "Phone: (801) 555-0101" |
| accepted | "Pat Rivera accepted quote 1042 ($549.50)" | "Their note: …" when they left one |
| declined | "Pat Rivera declined quote 1042" | "Their note: …" |
| lapsed | "Quote 1042 for Pat Rivera lapsed unanswered" | none |

The range is the one the customer saw, in whole units of the business's money
(`locale` is the business's); when the low and high are the same it is the
estimate's total, and a lead with no price yet says "no price yet".

```ts
import { estimatorAlertKinds, estimatorAlertsFor } from "@adminigloo/estimator";

const ALERT_REGISTRY = defineAlertRegistry([estimatorAlertKinds /* , … the other packages' fragments */]);

// Alerts FIRST, then the comms listener: the office email claims the alert's email.
const onEvent = async (event: EstimatorEvent) => {
  const settings = await getEstimatorSettings(db, event.tenantId);
  await alerts.notify(estimatorAlertsFor(event, { hrefs: { estimate: "/app/estimates/{id}" }, locale: settings.locale }));
  await estimatorComms.onEvent(event);
};
```

### Office emails through the one setting

```ts
const estimatorComms = createEstimatorCommsListener({
  db, senders, quoteUrl, company,
  staffEmails: async (id) => (await company(id))?.inbox ?? [], // used only if officeRecipients throws
  officeRecipients: (notice) => alerts.claimEmails(notice),
  officeSent: async (notice, result) => {
    if (result.status === "failed" && result.retryable) await alerts.releaseClaim({ ...notice, to: result.to });
  },
});
```

Exactly as scheduling's: `officeRecipients(notice)` decides who gets the lead
email and the quote notices (the saved "Lead alerts" list is not read, `[]`
sends nothing, a throw is reported as `office-recipients` and the email goes
to `staffEmails`). The notice carries the alert's `kind` and `dedupeKey`
(the mapper's own), the event's id and `assignedUserIds: []`. Each email goes
through comms' `deliverNow` with 2a's template, reply-to (the customer) and
idempotency key, and `officeSent` hears `sent`, `skipped` or `failed` and
whether trying again could help; a send past `sendTimeoutMs` is not handed
over (it may have gone) and is reported as `office-timeout`. Without
`officeRecipients`, 0.4 exactly.

**Settings.** `createEstimatorAdminHandlers({ …, alertsHref: "/app/alerts/settings" })`:
`GET settings` answers `alertRecipients: { href }`, the "Lead alerts" panel
links to Alert settings instead of its address list, and a save drops
`leadNotifyEmails` (never an error; a body of only that saves nothing).

### Photos and files

```ts
import { estimatorFileRecords, estimatorPhotoPurpose, estimatorStaffPhotoPurpose } from "@adminigloo/estimator";

const storage = createStorage({
  /* … */
  purposes: [...STORAGE_BUILT_IN_PURPOSES, estimatorPhotoPurpose, estimatorStaffPhotoPurpose],
  records: [...estimatorFileRecords(db, { estimateHref: "/app/estimates/{id}" })],
});
createEstimatorHandlers({ /* … */ photoStore: storage.purposeStore("estimator.photo") });
createEstimatorAdminHandlers({
  /* … */
  photoStore: storage.purposeStore("estimator.photo"),
  staffPhotoStore: storage.purposeStore("estimator.staff-photo"),
});
```

- **`estimatorPhotoPurpose`** (`estimator.photo`, "Estimate photo"): private;
  JPEG, PNG or WebP up to 4 MB; counted in the company's storage but never
  refused because the company is full (a customer's photo is a lead), and
  never more than a fifth of the room, so visitors can't fill the space the
  crew's job photos need. It isn't listed on the Files screen until it is on
  its estimate, and it is removed from the estimate's Photos panel, not from
  Files.
- **`estimatorStaffPhotoPurpose`** (`estimator.staff-photo`, "Estimate photo
  added by staff"): the photos staff add to an estimate, through the admin
  handlers' `staffPhotoStore`. Kept apart from customers' photos, so a share
  filled by strangers' leads never refuses the business's own photos;
  counted and refused like the crew's job photos. Without `staffPhotoStore`,
  staff photos go to `photoStore` as in 0.4. A staff photo added before you
  pass it stays where it is: storage's purpose stores open and remove any of
  the company's files by id, so it still shows and goes.
- **Photos go on their estimate.** Once a lead with photos is saved, and once
  staff add a photo, each is put on its estimate (`attach`), so the Files
  screen says "Estimate 1042 · Pat Rivera" and the estimate's permissions
  decide who opens it. A store that won't is reported (step `photo-attach`)
  and changes nothing else.
- **A full store is the estimator's own sentence.** A storage refusal
  (`name: "StorageError"`, checked by name, never `instanceof`) becomes:
  full → `photo_limit` ("You've added as many photos as we can take today.
  Send your estimate without more, and the business can ask for them."; staff
  read where room can be made: "The owner can free some up on the Files
  screen, or remove photos from estimates" when the company is full, and
  "Remove photos you don't need from your estimates" when the share kept
  for estimate photos is, since Files can't remove those); the wrong type or
  too big → `photo_invalid` with the usual sentence; storage switched off →
  `photos_disabled`. The public photo route answers 4xx, never 500; a photo
  reading keeps going without the copy; the lead still goes in.
- **`estimatorFileRecords`**: one record type, `estimator.estimate`
  ("Estimate", "Estimates"). `estimator.view` sees an estimate's files,
  `estimator.estimates.manage` adds and removes them; nobody is assigned.
  `find` is one query in the company, labelled "Estimate 1042 · Pat Rivera".

**A foreign host** without these packages passes its own `photoStore` (with
or without `attach`) and, if it has its own inbox, reads the alert drafts as
plain data; `officeRecipients` may read its own table of who hears about new
leads.

### Not included (Tenancy 2b-1)

- **The feedback board per company, and the complete board** — Tenancy 2b-2.
  It will keep screenshots as these private files and send its alerts through
  these notifications. Until then, feedback screenshots stay on the public
  Blob store as in 2a.
- **The assistant answering customers on a public page.** Each company's assistant is its team's, behind sign-in (Tenancy 2b-3).
- **SEO reports, AI-citation tracking and book-a-call (booking) per company** —
  Tenancy 2b-4b and 2b-4c. Website visits and search basics are per company
  since Tenancy 2b-4a (`--analytics`, `--seo`).
- **Text (SMS) and push alerts.** Alerts come in the app and by email — S9.
- **Plans, limits and billing enforcement** — the billing chunk. Each
  company's storage allowance is one setting for everyone
  (`FILES_ALLOWANCE_MB`) until then; the seam the billing chunk fills is
  there.
- **Stripe Connect** (customers paying a company by card).
- **Custom domains.**
- **Virus scanning of uploads.** Files are checked for their type and size
  only.
- **Uploads over 4 MB, and uploads straight from the browser to storage.**
  Phone photos are made smaller before they're sent; other files over 4 MB are
  refused with a plain sentence.
- **Serving files straight from S3 or R2 by presigned link.** Every private
  file is sent through the site's own route.
- **Thumbnails.** Photos are shown at their (shrunk) size.
- **Turning a kind of alert off.** Each kind comes in the app, or in the app
  and by email; who gets the work alerts is the owner's choice.
- **Alerts from your other companies in the bell.** The bell shows the
  company you're working in.
- **A daily or weekly digest of alerts.**
- **Customers seeing files** (photos on their quote or invoice page).
- **Editing the wording of the team alert email** beyond the Messages screen
  (it is the `team_alert` message there).
- **Carrying 2a's per-feature alert address lists over.** With alerts
  installed, the people (and extra addresses) are chosen again in Alert
  settings; the old lists are no longer read.
- **Alert settings in a single-business project without an admin shell.** Its
  staff get the bell; the office emails keep 2a's lists.
- **A transactional outbox.** Alerts are written right after the change they
  report (D8); the events package (S2) brings the outbox.
- **Crew alerts when the office moves, reassigns or cancels their visit.**
  Only a customer's change alerts the crew.
- **An alert when a customer opens a quote** (invoices only).
- **A history of cron runs, and an alert when a cron fails.**
- **Alerts for the platform owner** (a new company, a company out of
  storage). A company's storage refusal is reported in `/admin/errors` once a
  day.
- **Giving one company more storage than the others.** `FILES_ALLOWANCE_MB`
  is one number until the billing chunk.
- **Checking an address before it gets a company's alert emails.** The owner
  adds up to five per group; the company's team sending allowance bounds what
  they get.

## Past records with their real dates (0.7)

A business moving its old quotes in gives each one the day it really
happened, on the staff side only (no public route takes a date):

- `createEstimate(db, input, createdBy, { occurredAt })` and
  `POST v1/admin/estimates` with `occurredAt`: the estimate is made on that
  day (its number is that year's).
- `setEstimateStatus(db, tenantId, { id, status }, { occurredAt })` and
  `POST v1/admin/estimates/{id}/status` with `occurredAt`: sent, accepted,
  declined or reopened on that day. `"sent"` with a date records that the
  quote went out then and emails nobody; the customer is never told.

A date in the future, before 2000, or before the estimate was made is
refused (400 `invalid`, naming `occurredAt`). The estimate keeps the real
day in its usual columns, and `entered_at` / `entered_by` say when and by
whom it was typed in; the staff detail shows "Entered from past records".
A past quote whose time ran out before it was typed in expires without
telling anyone: no "your quote has expired" email about last year's quote.
A date alone ("2025-06-14") is that calendar day where the business is
(its time zone): it is saved as noon there, so every screen in that zone
shows the 14th, and "today" is today there. A full timestamp
("2025-06-14T15:00:00Z") is the instant it names. Giving a past date on the
staff routes needs its own permission, `estimator.history` ("Enter past records",
owner and admin by default); without it the route answers 403.
Upgrading from 0.6: run your migration generator, or

```sql
ALTER TABLE "estimator_estimates" ADD COLUMN IF NOT EXISTS "entered_at" timestamp with time zone;
ALTER TABLE "estimator_estimates" ADD COLUMN IF NOT EXISTS "entered_by" text;
```

## 0.8: visitors' keys, a ready first screen, the photo log

### Who asked, without keeping who they are

The per-visitor reading count and photo cap need to know that two requests
came from the same visitor, and nothing more. **Before 0.8** each takeoff and
public photo kept `sha256(tenantId + ":" + ip)`: no secret, kept forever, and
with a known tenant id and only 2^32 IPv4 addresses, anyone with a copy of
the table could work every visitor's address back out.

From 0.8 the stored `requester_hash` is `"r1:"` + 32 hex of an HMAC-SHA256 of
`tenantId|requesterKey` under a random salt that exists for one UTC day
(`estimator_requester_salts`). The same visitor gets the same key all day, so
the limits hold; the next day's key is unrelated. Once a row is older than
yesterday's start its key is set to null and the old salts are deleted, so a
key can't be checked against a guess any more. Yesterday's key is kept a day
because the photo cap is a rolling 24 hours (a photo at 23:30 UTC still
counts at 00:30).

| Function | What it does |
| --- | --- |
| `requesterHashFor(db, tenantId, key, at)` | The key for that visitor that UTC day (makes the day's salt the first time). |
| `requesterHashesFor(db, tenantId, key, at)` | Today's key, then yesterday's: what a rolling 24-hour count matches. `keepPublicPhoto(…, { requesterHashes })` takes it; `requesterHash` still works. |
| `clearRequesterHashes(db, { now, tenantId? })` | Nulls keys from before yesterday and every pre-0.8 key, deletes old salts. |

The package clears after a takeoff or a public photo (the first write of a UTC
day per tenant per process), and **`purgeOrphanPhotos` now clears every
tenant's old keys too**, so the daily cron you already run handles a quiet
day (clearing only on write left a quiet day's keys until the next photo).
Pass `clearKeys: false` to skip it.

### `./pure`: the math without the server

```ts
import { rampLengthFt, restingLandings, riseFromSteps } from "@adminigloo/estimator/pure";
```

The same functions the price build uses (`snap`, `round2`, `fmt`, `fmtRange`,
`riseFromSteps`, `rampLengthFt`, `restingLandings`, `toFeet`, `areaSqFt`,
`perimeterFt`; the root re-exports the same objects). It loads no zod and no
drizzle-orm (a test reads its module graph), so a browser calculator can use
it: through the package root those two came along, a 494 KB chunk on each of
adminigloo-studio's calculator pages by its own build. The built entry is about
1.5 KB. From 0.10 it also carries `cents` and an estimate's order of
operations (`composeEstimate`, `composeRecurring`, `foldHiddenAdjustments`,
`isStarter`, `requiredFirstTerm`, `splitByLargestRemainder`), which load
nothing but the arithmetic.

### The public config without a request

`GET v1/config` is now a pure function of the settings and the products
(`buildPublicConfig`), so a page can hand the widget its config and draw the
first question in its first HTML, not a loading card waiting on a cold
function and database (`<EstimateTool config={…}>`, estimator-widget 0.9):

```ts
// a server component, at request time: the same options you give createEstimatorHandlers
const config = await publicConfigFor(db, tenantId, { photoStore, takeoff, emailsEnabled, minFillMs }).catch(() => null);
```

For a sample or demo business, with no database at build time: load a catalog
under ids that never change, and build its config in code. A test holds
`publicConfigFromCatalog` equal to the handler's answer for every sample
trade, photo reading on and off.

```ts
const ids = catalogIds("demo_ramps");                       // demo_ramps_product_modular-aluminum-ramp, …
await loadCatalog(db, "demo-ramps", SAMPLE_CATALOGS.ramps, { ids, replace: true, showInEstimator: true, settings: { businessName: "Summit Ramps" } });
const config = publicConfigFromCatalog(SAMPLE_CATALOGS.ramps, { businessName: "Summit Ramps" }, { ids, reading: true });
```

`loadCatalog` writes in one transaction under `loadSampleCatalog`'s lock.
`replace: true` deletes the tenant's price book first, **for a sample or demo
tenant only** (a real business's rows are deactivated, never deleted, because
its estimates point at them); without it a second load is refused
`sample_already_loaded`. `version` is stamped as `sample_loaded_at`.

### The photo-request log, its alerts and its screen

```ts
const handlers = withPhotoRequestLog(createEstimatorHandlers(options), {
  db,
  tenantId,                      // or resolveTenant, as the handler has it
  isBotLike,                     // the host's classifier (e.g. @adminigloo/analytics'); a missing user agent is always bot-like
  defer: after,                  // Next's after(): the write runs once the answer has gone
  afterRecord: ({ tenantId, at }) => checkPhotoAlerts(db, { tenantId, now: at, href: "/app/estimates/photos", notify: alerts.notify }),
});
```

Every POST to `v1/takeoff` becomes a row of `estimator_photo_requests`, the
ones your rate limit refused too (it wraps the handler at the route): when,
which product, how it ended (`read`, `limited`, `paused`, `rate_limited`,
`photo_invalid`, …), the visitor's key for the day, a coarse place (Vercel's
headers by default, `place: false` for none), the user agent and a bot-like
flag. Never the address, the photo or anything typed: the body is the
handler's, and the answer is read from a clone. Keys become `"cleared"` after
their day and rows go after 30 days, on the first write of a day and in
`purgeOrphanPhotos`.

- `photoDayState(db, { tenantId | tenantIds | neither, now })`: today's spend
  against each business's budget (under `aiBudgetCeilingCents`; every tenant
  against `aiSiteBudgetCents`), requests, refusals, the most-refused network.
- `estimatorPhotoAlertKinds` (register beside `estimatorAlertKinds`; to
  `estimator.costs.view`, in the bell by default) and
  `estimatorPhotoAlertsFor(state, { href, tenantId?, label? })`: 80% of the
  budget, the budget spent (the next reading won't fit, or `paused`), and
  unusual traffic (one network refused 3+ times, or 20+ refusals), each once a
  UTC day. `checkPhotoAlerts` computes, maps and notifies.
- `GET {base}/v1/admin/photo-requests` (`estimator.costs.view`): today, the
  last 7 days, today's networks and the latest 100 requests, for the
  business asking (`photoEstimatesReport`, `PhotoEstimatesReportWire`).

### Upgrading from 0.7

1. Two new tables: run `pnpm db:generate` and `pnpm db:migrate` (or the two
   `CREATE TABLE`s for `estimator_requester_salts` and
   `estimator_photo_requests` in the fresh-install script above). Without the
   salt table a reading answers "limited" and a public photo isn't kept, and
   both are reported to `onError`.
2. Old keys go on their own: the first takeoff or photo of the day, or the
   next cron, clears every pre-0.8 key. To clear them at once:

   ```sql
   UPDATE estimator_takeoffs SET requester_hash = NULL WHERE requester_hash IS NOT NULL AND requester_hash NOT LIKE 'r1:%';
   UPDATE estimator_photos SET requester_hash = NULL WHERE requester_hash IS NOT NULL AND requester_hash NOT LIKE 'r1:%';
   ```

   Each visitor's count starts again from zero that day. The daily AI budget
   and the business's photo cap are counted without keys and still hold.

## 0.9: instant estimates are off until the owner switches them on

**A behavior change.** Before 0.9, `instant_estimates_enabled` defaulted to
`true`, so a new business's public estimate page (the estimate route, the
embed, the website button) opened the moment its settings were first saved
with a name. From 0.9 it defaults to `false`, the way scheduling's public
booking page works: the owner opens it with "Take instant estimates" under
"Your website" in Estimate settings, or a host calls
`updateEstimatorSettings(db, tenantId, { instantEstimatesEnabled: true })`.

- A business with no settings row reads `instantEstimatesEnabled: false`
  (`DEFAULT_ESTIMATOR_SETTINGS`).
- Every row the package creates is written switched off unless the call names
  it: the first `updateEstimatorSettings`, `loadSampleCatalog`, and `loadCatalog`
  (whose `settings` may name `instantEstimatesEnabled: true`).
  `publicConfigFromCatalog` / `catalogSettingsAsSaved` read the same.
- **Rows that already exist keep what they hold.** Nothing is migrated: a
  business whose page is open today stays open, a closed one stays closed, and
  a later save changes the switch only when it names it.

### Upgrading from 0.8

Run your migration generator (it writes this one statement), or run it
yourself. It changes only the column's DEFAULT; no row is updated:

<!-- upgrade-0.9-sql -->
```sql
ALTER TABLE "estimator_settings" ALTER COLUMN "instant_estimates_enabled" SET DEFAULT false;
```

Until it runs, the package's own writes above still create new rows switched
off; only a row your app inserts itself without naming the column takes the
old default. An app that already wrote `instantEstimatesEnabled: false` on a
company's setup (to get this behavior early) can keep that line or drop it. An
app that relied on the page opening by itself should switch it on in its own
setup, or tell the owner where the switch is.

## 0.10: software features, estimate rules, estimates of several lines

A software studio prices features, not square feet. 0.10 adds what that
needs, and leaves every other recipe, and every business without rules,
answering exactly as 0.9.1 did (a test holds the config, `calculate`, a lead's
snapshot and emails, its rows and its quote to 0.9.1's, byte for byte).

- **The `software_feature` recipe.** The customer picks a tier ("Stock",
  "Tailored", "Extended", or "From scratch", priced on the call)
  and answers counts (a yes/no is a count up to 1). Hours come from the
  owner's bands, low, typical and high: the tier's band, times each "per"
  count, plus each "extra" count above what's included. "Not sure" (-1,
  `NOT_SURE`) prices a count at its own band and widens the line to 80%–130%.
  The quantity is `hours`, priced at one hour of labor per hour, at the
  product's rate and margin. A line whose every count is within what's
  included is `included`: $0, left off the price card, and kept on the saved
  estimate at $0 with what the customer answered ("2 connections
  (included)"), so staff see it. An estimate whose every line is included
  has nothing to price: `calculate-estimate` answers `needs_inputs` with
  `message` ("Pick at least one feature…") and the submit refuses it
  (`invalid_measurement`, the same words); a $0 lead is never saved. **Every
  word a customer reads is in words, never hours** ("Tailored: your labels,
  settings and roles", "3 connections (2 included)"), and a missing answer
  on a software feature is "Answer the questions above", never "the
  measurements".
- **Estimate rules** (`GET|POST {base}/v1/admin/estimate-rules`,
  `estimator.view` / `estimator.pricebook.manage`): modifiers (a percentage of
  the feature work, asked once; "not sure" prices from 0), the base product
  added to any estimate with a feature, the estimate minimum and what a
  starter is, and the monthly lines (a percent of the one-time price with a
  floor on every estimate, or per unit, added by staff).
  `fillRuleWording` fills `{price}`, `{rate}`, `{upkeepFloor}`, `{months}`,
  `{warrantyDays}`, `{requiredBelow}` and `{upkeepTerm}`; an unknown one, or
  `{rate}` in the public wording, is refused `invalid_estimate_rules` (400).
  `{upkeepTerm}` is the upkeep's term in the words every surface uses
  ("required for the first year if the final price is under $8,000"), so a
  starter whose range reaches the required-below amount never says anything
  the monthly line contradicts. `PublicConfig.estimate` is present whenever
  the business has rules (its lists empty when nothing is asked publicly).
- **The order of operations** is one pure function, `composeEstimate`:
  feature labor, the modifiers in order (they compound), everything else, the
  discount at the point, the minimum last (only once something is priced),
  tax over every line, then the monthly lines from the one-time price before
  tax and before any staff discount (owner default B, below). A modifier the customer
  isn't shown is its own line for staff and is spread over the feature lines
  (`foldHiddenAdjustments`, by largest remainder) on every customer surface:
  the public price, the quote, the event snapshot and its emails, and the
  invoice (`customerLinesOf(items)`).
- **`POST {base}/v1/calculate-estimate`** prices every line together, through
  `priceEstimate`, the same function the submit saves with, so the range
  saved is the range shown. It passes `rateLimit` in the `calculate` bucket
  BEFORE its body is read, like every route; a host whose limiter counts
  lines adds `rateLimitLines(req, { tenantId, keyId, lines })`, asked once
  the body is parsed (false or a throw is a 429). The submit takes the same
  `modifiers`, `useType` and `customerCompanyBand`. Any use but `internal` is
  "licensed on the call": the labor shown is the same.
- **A line priced on the call** ("From scratch"): beside features priced
  here, the estimate reads as partial (`PublicEstimatePrice.onCall: "part"`):
  the minimum and the monthly lines are worded "for the parts priced here",
  and `onCallNote` says plainly the rest is extra ("One-of-a-kind tool is extra:
  it's priced on the call, on top of the price here"); the lead's emails say
  the same. Its upkeep is never flatly "required": the call can push the
  final price over the required-below amount, so a first term that would be
  required reads "required for the first year if the final price is under
  $8,000" (`required: "if_under"`) on the card, in the emails and on the staff
  detail. When every feature is priced on the call (`"all"`) there is no
  one-time price, no base, no minimum and no monthly amount: the call prices
  the whole build (staff add the base when they price it).
- **Nothing priced, no upkeep.** An estimate with nothing priced here (every
  feature on the call, or a staff estimate whose every line is included at
  $0) works out no monthly amount and requires nothing: each monthly line is
  `pending` ($0, `required: "no"`). The staff detail and the quote leave it
  off, the event snapshot carries it with `pending: true` (its emails say
  the upkeep "follows the price agreed on the call"), and the first priced
  line brings it back at its price.
- **Monthly lines are never items**: they live in the estimate's `recurring`,
  outside tax, the discount and the invoice. The quote shows them below the
  total; Accept is for the one-time price.
- **What an estimate says is kept on it** (`terms`): the minimum's label, the
  starter and its wordings, the change rate and the warranty days, as the
  rules were when the estimate was made, beside its own minimum and monthly
  lines (each rule as it was). The quote, the staff detail, the event
  snapshot and its emails are worded from these, never from the rules as
  they are now: editing or clearing the rules never changes an open quote.
- **The quote's wording goes out with a quote** (0.11.0). A starter's quote
  wording may name the change rate (`{rate}`); the public wording never can.
  The event snapshot carries both: `starter` (the quote's) and
  `publicStarter` (the public's, what the price card showed). The customer's
  copy of a lead, in its text and its designed card, says `publicStarter`, or
  no starter sentence when the snapshot has none; the office's new-lead
  notice, the quote page and every email about a quote that was sent say
  `starter`. A host that writes its own customer emails from the snapshot
  should do the same: `estimatorEmailVars` for a customer does it already.
- **A business with rules is priced as a whole.** The widget's tool (0.12)
  prices every estimate of a business whose config has `estimate` through
  `calculate-estimate`, whatever its `multiItem` says, so the page shows what
  the saved lead keeps (the base, the minimum, the monthly lines). The single
  `calculate` route still prices one line, for hosts that show a line alone.
- **`startingPrices` too.** For a business with rules, each service's "from"
  is the low end of the smallest ESTIMATE with it (`priceEstimate`: the base
  product and the minimum in), never a feature's own price below the
  minimum, and `StartingPrice.basis` is `"build"` (a page says "Builds from
  $4,000"; create-app's company page does). The base product and the add-ons
  are parts of a build, not services: they aren't listed. A feature priced
  only on the call has no "from". Every other business: `basis: "item"`, as
  before.

### Owner defaults (a host can change them)

Three choices the kit makes by default, each one a host can change:

- **A. Worked-out monthly amounts in whole dollars.** A monthly amount the
  engine works out (a percent of the one-time price) is rounded to whole
  units, half up, and stored that way (`wholeUnits`): a care plan of 1.25% of
  $49,968 is $624.60, kept as 62,500 cents ($625). So the estimate, the quote
  and an invoice all show the same monthly figure. An amount the business
  set is never rounded: the floor (`floorMonthlyCents`) and a per-unit line's
  amount each (`monthlyCentsEach`, times the count) are used exactly as
  entered, so a $12.50 an account line for 3 accounts is $37.50. (The price
  card and the emails print monthly amounts in whole dollars, the quote in
  cents: set these in whole dollars and every surface shows the same
  figure.) One-time amounts
  are kept in cents: an estimate shows them in whole dollars, the quote
  (what's billed) in cents. Every amount on the wire is cents.
- **B. Upkeep before any discount; required by the final price.** A percent
  monthly line's AMOUNT follows the one-time price before a staff discount
  (lifted to the minimum), so a discount lowers the build, never the upkeep.
  Whether its first term is REQUIRED follows the final price, after the
  discount, decided the same way everywhere (`requiredAtPrice`): the quote
  and the staff detail at the price charged, the `quote.sent` event's
  snapshot (and its email, a follow-up's too) at the price being sent,
  discount or not, and every other event's snapshot once staff set a
  discount; an estimate with no final price yet (a range) says "required if
  the final price is under $X" when the range reaches it. A
  discount that takes the price under the amount makes the first term
  required, and the staff detail says so exactly as the quote does. To make
  the amount follow the discounted price too, set `afterDiscount: true` on
  the rule (the rules screen's "Follows the price after a discount").
- **C. A hidden modifier is folded into the feature lines** on everything a
  customer sees, the invoice included (`customerLinesOf(items)`). To bill it
  by name instead, pass `found.items` to `invoiceInputFromEstimate` in your
  convert seam.

### Upgrading from 0.9

Every column is nullable or has a default, and nothing is backfilled: an
estimate without the new columns recomputes as it did, and a business with
no `estimate_rules` reads `EMPTY_ESTIMATE_RULES`.

<!-- upgrade-0.10-sql -->
```sql
ALTER TABLE "estimator_settings" ADD COLUMN IF NOT EXISTS "estimate_rules" jsonb;
ALTER TABLE "estimator_estimates" ADD COLUMN IF NOT EXISTS "use_type" text;
ALTER TABLE "estimator_estimates" ADD COLUMN IF NOT EXISTS "customer_company_band" text;
ALTER TABLE "estimator_estimates" ADD COLUMN IF NOT EXISTS "modifiers" jsonb;
ALTER TABLE "estimator_estimates" ADD COLUMN IF NOT EXISTS "minimum_cents" bigint;
ALTER TABLE "estimator_estimates" ADD COLUMN IF NOT EXISTS "recurring" jsonb;
ALTER TABLE "estimator_estimates" ADD COLUMN IF NOT EXISTS "terms" jsonb;
ALTER TABLE "estimator_estimate_items" ADD COLUMN IF NOT EXISTS "line_kind" text NOT NULL DEFAULT 'item';
ALTER TABLE "estimator_estimate_items" ADD COLUMN IF NOT EXISTS "modifier_id" text;
```

An app that converts accepted estimates into invoices should pass
`customerLinesOf(found.items)` instead of `found.items` to
`invoiceInputFromEstimate`, so a hidden modifier is billed inside the feature
lines and a minimum that lifted only the low end isn't billed as a $0 line.
For an estimate made without rules the two are the same lines.

## Upgrading from 0.2

Run your migration generator (`drizzle-kit generate` and `migrate`). For a host
not on drizzle, the statements are:

```sql
ALTER TABLE "estimator_products" ADD COLUMN "recipe" text;
ALTER TABLE "estimator_products" ADD COLUMN "recipe_config" jsonb;
ALTER TABLE "estimator_products" ADD COLUMN "allow_multiple" boolean NOT NULL DEFAULT true;
ALTER TABLE "estimator_products" ADD COLUMN "multiple_label" text;
ALTER TABLE "estimator_products" ADD COLUMN "max_quantity" integer NOT NULL DEFAULT 10;
ALTER TABLE "estimator_products" ADD COLUMN "labor_hours_per_unit_milli" integer NOT NULL DEFAULT 0;
ALTER TABLE "estimator_products" ADD COLUMN "labor_setup_hours_milli" integer NOT NULL DEFAULT 0;
ALTER TABLE "estimator_products" ADD COLUMN "labor_rate_cents" bigint;
ALTER TABLE "estimator_products" ADD COLUMN "pricing_basis" text NOT NULL DEFAULT 'markup';
ALTER TABLE "estimator_products" ADD COLUMN "margin_bp" integer NOT NULL DEFAULT 0;
ALTER TABLE "estimator_products" ADD COLUMN "range_mode" text NOT NULL DEFAULT 'percent';
ALTER TABLE "estimator_products" ADD COLUMN "contingency_bp" integer;
ALTER TABLE "estimator_components" ADD COLUMN "supplier" text;
ALTER TABLE "estimator_components" ADD COLUMN "sku" text;
ALTER TABLE "estimator_components" ADD COLUMN "note" text;
ALTER TABLE "estimator_components" ADD COLUMN "external_ref" text;
ALTER TABLE "estimator_components" ADD COLUMN "managed_externally" boolean NOT NULL DEFAULT false;
ALTER TABLE "estimator_components" ADD COLUMN "updated_at" timestamp with time zone NOT NULL DEFAULT now();
CREATE UNIQUE INDEX "estimator_components_tenant_ref_uniq" ON "estimator_components" USING btree ("tenant_id","external_ref");
ALTER TABLE "estimator_product_components" ADD COLUMN "per" text;
ALTER TABLE "estimator_product_components" ADD COLUMN "round_up" boolean NOT NULL DEFAULT false;
ALTER TABLE "estimator_product_components" ADD COLUMN "sort_order" integer NOT NULL DEFAULT 0;
ALTER TABLE "estimator_estimates" ADD COLUMN "range_low" bigint NOT NULL DEFAULT 0;
ALTER TABLE "estimator_estimates" ADD COLUMN "range_high" bigint NOT NULL DEFAULT 0;
ALTER TABLE "estimator_estimates" ADD COLUMN "range_reasons" jsonb;
ALTER TABLE "estimator_estimates" ADD COLUMN "currency" text NOT NULL DEFAULT 'USD';
ALTER TABLE "estimator_estimates" ADD COLUMN "cost" bigint;
ALTER TABLE "estimator_estimates" ADD COLUMN "quote_message" text;
ALTER TABLE "estimator_estimates" ADD COLUMN "quote_sequence" integer NOT NULL DEFAULT 0;
ALTER TABLE "estimator_estimates" ADD COLUMN "valid_until" timestamp with time zone;
ALTER TABLE "estimator_estimates" ADD COLUMN "sent_at" timestamp with time zone;
ALTER TABLE "estimator_estimates" ADD COLUMN "viewed_at" timestamp with time zone;
ALTER TABLE "estimator_estimates" ADD COLUMN "responded_at" timestamp with time zone;
ALTER TABLE "estimator_estimates" ADD COLUMN "approved_at" timestamp with time zone;
ALTER TABLE "estimator_estimates" ADD COLUMN "rejected_at" timestamp with time zone;
ALTER TABLE "estimator_estimates" ADD COLUMN "expired_at" timestamp with time zone;
ALTER TABLE "estimator_estimates" ADD COLUMN "converted_at" timestamp with time zone;
ALTER TABLE "estimator_estimates" ADD COLUMN "archived_at" timestamp with time zone;
ALTER TABLE "estimator_estimates" ADD COLUMN "expiry_notified_at" timestamp with time zone;
ALTER TABLE "estimator_estimates" ADD COLUMN "response_name" text;
ALTER TABLE "estimator_estimates" ADD COLUMN "response_note" text;
CREATE INDEX "estimator_estimates_tenant_created_idx" ON "estimator_estimates" USING btree ("tenant_id","created_at");
CREATE INDEX "estimator_estimates_tenant_valid_idx" ON "estimator_estimates" USING btree ("tenant_id","status","valid_until");
ALTER TABLE "estimator_estimate_items" ADD COLUMN "low_total" bigint NOT NULL DEFAULT 0;
ALTER TABLE "estimator_estimate_items" ADD COLUMN "high_total" bigint NOT NULL DEFAULT 0;
ALTER TABLE "estimator_estimate_items" ADD COLUMN "price_overridden" boolean NOT NULL DEFAULT false;
ALTER TABLE "estimator_estimate_items" ADD COLUMN "cost" bigint;
ALTER TABLE "estimator_estimate_items" ADD COLUMN "recipe" text;
ALTER TABLE "estimator_estimate_items" ADD COLUMN "inputs" jsonb;
ALTER TABLE "estimator_estimate_items" ADD COLUMN "derived" jsonb;
ALTER TABLE "estimator_estimate_items" ADD COLUMN "takeoff_id" text;
ALTER TABLE "estimator_estimate_items" ADD COLUMN "corrections" jsonb;
ALTER TABLE "estimator_client_keys" ADD COLUMN "allowed_origins" jsonb NOT NULL DEFAULT '[]'::jsonb;
```

Then the four new tables: `estimator_settings`, `estimator_quote_tokens`,
`estimator_photos` and `estimator_takeoffs`, exactly as in the CREATE script
above.

Then backfill the ranges of estimates made before 0.3, and mark expiries from
before 0.3 as already announced (or the first run would email every customer
whose quote ever lapsed):

```sql
UPDATE estimator_estimate_items SET low_total = total, high_total = total
WHERE low_total = 0 AND high_total = 0;
UPDATE estimator_estimates SET range_low = subtotal, range_high = subtotal
WHERE range_low = 0 AND range_high = 0;
UPDATE estimator_estimates SET expiry_notified_at = COALESCE(expired_at, updated_at)
WHERE status = 'expired' AND expiry_notified_at IS NULL;
```

Then **open the admin's Settings and save the business's name and tax rate**:
until then the website estimator says it isn't available and no quote can be
sent (0.2 used the handler's `taxRateBp` option; it is no longer consulted).

Nothing else: a product from before 0.3 (`recipe` null) keeps pricing exactly
as it did — its recipe follows its measurement mode (an area in inches), its
range stays the percentage band, "How many?" stays on, and its supplies
(`per` null, not rounded) scale by their own unit.

**To get 0.3's behaviour on a ramp product**, in the price book: set *How it's
measured* to "Steps up to a door (ramp)", set *Range* to "From the
measurement", and give each supply a *per* ("per ft of ramp", "once per job",
"per resting landing"). Then move the per-foot price you used to type into
supply lines and labor hours, and check it in *Test a quote*.

**Breaking (0.x minor):**

- The public estimator, the embed, the photo reading and `createPublicEstimate`
  are closed (`estimates_closed`) until the business has saved settings with
  its name; `sendQuote` and `resendQuote` refuse `settings_incomplete`. The
  handler's deprecated `taxRateBp` option has no effect any more.
- `loadSampleCatalog` loads the products OFF the website (`showInEstimator:
  false`); pass `{ showInEstimator: true }` for a demo.
- A public price that works out to $0 answers `quote_only`.
- Accepting or declining a quote takes the `version` the customer saw
  (`acceptQuote(db, tenant, token, { version, … })`; the HTTP bodies need
  `version`), and a link from before the latest send no longer opens the quote.
- `expireQuotes` answers `{ expired, estimateIds, announced }`, and every run
  also announces earlier unannounced expiries.
- The public submit ignores an item's `description` (the line is the
  product's name).
- `AdminProduct.wasteBp`, `markupBp` and `marginBp`, and the settings'
  `defaultLaborRateCents`, are null for a caller without
  `estimator.costs.view`; such a caller can't preview a draft that changes
  costs.
- The zod peer is `^4.0.0` (the types always were zod 4's).
- `buildTakeoffPrompt` and `TAKEOFF_SYSTEM_PROMPT` now ask for observations,
  not measurements; `parseTakeoff` and `TakeoffResult` are removed (use
  `normalizeObservation`).
- `createEstimatorHandlers`' `runTakeoff` option is removed: pass
  `takeoff: { model }` (`createAnthropicTakeoffRunner`), and the package runs
  the reading itself, with its cache, budget and limits.
- The embed's error body is `{ error: { code, message, issues? } }` (was
  `{ error: "product_unavailable" }`), and a server fault is a 500 (was 400).
  A submit answers 201 (was 200; `res.ok` still holds). Another business's
  product on `calculate` is a 400 `product_unavailable` (was
  `{ result: null }`).
- `ESTIMATE_STATUS_TRANSITIONS` gains sent / viewed → draft (revise).
- `createEstimateSchema.items` may be empty (a blank "New estimate").
- `getEstimate`'s answer type is now named `EstimateWithItems` (the wire's
  `EstimateDetail` is the admin view).

**Deliberate pricing changes:**

1. An option's price is added after markup (a "+$60" option at 25% markup
   used to add $75).
2. The low end of a range is never below the minimum (it showed $180 for a
   $200 minimum).
3. A measured-range line is saved at its point price (the typical step: the
   middle of the band), not a band midpoint. Percentage-band lines keep 0.2's
   midpoint.
4. A supply attached "each" through 0.3 is rounded up to whole units, with no
   waste on top.

## Tests

`pnpm test` runs on PGlite (real Postgres in WASM) and an in-memory fake for
0.2's suites; no network and no model calls. The acceptance test is
`src/__tests__/business-scenario.test.ts`; `review-fixes.test.ts` holds one
test per finding of the 2026-10-12 review. Tenancy 2b-1's are `alerts.test.ts`
(the mapper and the office emails agree on kind and key for every event and
actor, `{range}`, `officeRecipients` / `officeSent` on the real comms tables,
`alertsHref`), `files.test.ts` (the record type and the photo purpose) and
`photo-storage.test.ts` (each storage refusal from the photo route, the staff
route and a reading, and `attach` after commit).
