// Writes the CURRENT full-schema DDL (every table `defineAnalyticsTables()`
// has today), in the shipped file's style — the helper that keeps the latest
// sql/analytics-X.Y.0.sql from drifting from ./schema (not a suite):
// `pnpm tsx src/__tests__/print-ddl.ts > sql/analytics-0.9.0.sql`. Bump the
// version in this header (and the filename above) on the next schema change.
// The SQL test checks the shipped file still builds the same tables.
import { defineAnalyticsTables } from "../schema.js";
import { analyticsDdl } from "./pglite.js";

const header = `-- @adminigloo/analytics 0.9.0: every table, under the default prefix (analytics_),
-- for a host that doesn't run drizzle-kit. A project made with create-app
-- doesn't need this: its migrations come from the schema.
-- Upgrading from 0.8 (same shape as 0.4)? Run upgrade-0.8-to-0.9.sql instead
-- (from 0.3, upgrade-0.2-to-0.3.sql then upgrade-0.3-to-0.4.sql first).
--
-- Every row carries its company in tenant_id ('*' is the site's own numbers).
-- No IP address, user agent or cookie is stored anywhere.
-- Under another prefix, replace "analytics_" throughout.
`;

const out: string[] = [header];
for (const statement of analyticsDdl(defineAnalyticsTables())) {
  const s = statement
    .replace(/^CREATE TABLE "/, 'create table if not exists "')
    .replace(/^CREATE UNIQUE INDEX "/, 'create unique index if not exists "')
    .replace(/^CREATE INDEX "/, 'create index if not exists "')
    .replace(/ timestamp with time zone/g, " timestamptz")
    .replace(/ PRIMARY KEY/g, " primary key")
    .replace(/ NOT NULL/g, " not null")
    .replace(/ DEFAULT /g, " default ")
    .replace(/ WHERE /g, " where ")
    .replace(/ ON "/g, ' on "');
  // A foreign key has no "if not exists": run twice, the second is a no-op.
  out.push(s.startsWith("ALTER TABLE") ? `do $$ begin\n  ${s};\nexception when duplicate_object then null;\nend $$;` : `${s};`);
}
console.log(out.join("\n\n"));
