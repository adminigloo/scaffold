import type { PgDatabase } from "drizzle-orm/pg-core";

/** Any Drizzle Postgres database handle — Neon's HTTP driver, `node-postgres`, PGlite in tests, and so on. */
export type SearchConsoleDb = PgDatabase<any, any, any>;
