import { defineConfig } from "vitest/config";

/**
 * The schema/store/handler suites run against PGlite — real Postgres in
 * WASM, in-process (src/__tests__/pglite.ts, copied from @adminigloo/customers)
 * — so the check constraints and the moderation transitions are the real
 * ones.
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
