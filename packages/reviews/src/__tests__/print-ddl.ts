// Writes the 0.1.0 DDL the test database is built from, in the shipped
// file's style — the helper that keeps sql/reviews-0.1.0.sql from drifting
// from ./schema (not a suite): `pnpm tsx src/__tests__/print-ddl.ts > sql/reviews-0.1.0.sql`.
// The SQL test checks the shipped file still builds the same table.

import { schemaDdl } from "./pglite.js";

const header = `-- @adminigloo/reviews 0.1.0: the review table,
-- for a host that doesn't run drizzle-kit. A project made with create-app
-- doesn't need this: its migrations come from the schema.
--
-- Every row carries its business in tenant_id (a single-business site
-- writes one constant id; a multi-tenant one writes the company).
`;

const out: string[] = [header];
for (const raw of schemaDdl()) {
  // drizzle's dialect qualifies a check's columns with the table name
  // ("reviews"."rating"); every other shipped check in this kit writes them
  // bare ("rating"), since the expression is already scoped to its own
  // table. Strip that one table's qualifier before the rest of the pass.
  const tableMatch = raw.match(/^ALTER TABLE "([^"]+)" ADD CONSTRAINT/);
  const unqualified = tableMatch ? raw.split(`"${tableMatch[1]}".`).join("") : raw;
  const s = unqualified
    .replace(/^CREATE TABLE "/, 'create table if not exists "')
    .replace(/^CREATE UNIQUE INDEX "/, 'create unique index if not exists "')
    .replace(/^CREATE INDEX "/, 'create index if not exists "')
    .replace(/^ALTER TABLE "([^"]+)" ADD CONSTRAINT "([^"]+)" CHECK /, 'alter table "$1" add constraint "$2" check ')
    .replace(/ timestamp with time zone/g, " timestamptz")
    .replace(/ PRIMARY KEY/g, " primary key")
    .replace(/ NOT NULL/g, " not null")
    .replace(/ DEFAULT /g, " default ")
    .replace(/ ON "/g, ' on "');
  // A check constraint has no "if not exists": run twice, wrapped so the
  // second run's "already exists" is a no-op rather than a failure.
  out.push(s.startsWith("alter table") ? `do $$ begin\n  ${s};\nexception when duplicate_object then null;\nend $$;` : `${s};`);
}
console.log(out.join("\n\n"));
