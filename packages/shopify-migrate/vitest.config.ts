import { defineConfig } from "vitest/config";

/**
 * Pure suites only: fixtures in, checked rows and files out. No database, no
 * network, and no model (the AI step in any test is a scripted fake).
 * `@adminigloo/intake` resolves through the workspace to its built dist, so
 * build it first (`pnpm -r build` does, in order).
 */
export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    include: ["src/**/*.test.ts", "walkthrough/**/*.test.ts"],
    testTimeout: 30_000,
  },
});
