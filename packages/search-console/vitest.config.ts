import { defineConfig } from "vitest/config";

/**
 * The db-touching suites (ingest, url-inspection) run against PGlite (real
 * Postgres in WASM, see src/__tests__/pglite.ts) built from the package's
 * own `sql/` file, so the SQL a host without drizzle-kit pastes is the SQL
 * every suite runs on. Booting it takes a second or two; a cold CI box is
 * slower, hence the generous hook timeout. Every network call (the OAuth
 * token exchange, the Search Analytics and URL Inspection APIs) is a mocked
 * `fetch` — nothing here ever reaches Google.
 */
export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    include: ["src/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
