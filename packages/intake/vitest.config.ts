import { defineConfig } from "vitest/config";

/**
 * The engine suites run against PGlite (real Postgres in WASM, through
 * @adminigloo/testing's createPgliteDb), so the status claims, the budget
 * counter and the upserts are the real SQL. Booting one takes a second or two
 * on a laptop and longer on a shared runner, so the hook timeout is generous,
 * like the other PGlite packages'. The pure suites (CSV, ladder, transforms,
 * checks) need no database.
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
