-- @adminigloo/social 0.11.0: the platform's own numbers on a posted row, as a
-- person read them off the post at 24 hours and 7 days (`metrics`, see
-- src/results.ts). For a host that doesn't run drizzle-kit and made its table
-- from sql/social-0.1.0.sql; a project made with create-app gets it from the
-- schema (`pnpm db:generate`). Safe to run twice.
--
-- Under another prefix (`defineSocialTables({ prefix: "aig_social_" })`),
-- replace "social_" throughout.

alter table "social_posts" add column if not exists "metrics" jsonb;
