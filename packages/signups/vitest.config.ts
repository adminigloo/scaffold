import { defineConfig } from "vitest/config";

/**
 * The store/suppression/signup suites run against PGlite (real Postgres in
 * WASM, see src/__tests__/pglite.ts) built from the package's own `sql/`
 * file, so the SQL a host without drizzle-kit pastes is the SQL every suite
 * runs on. Booting it takes a second or two; a cold CI box is slower, hence
 * the generous hook timeout. Nothing here ever reaches a network.
 */
export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
