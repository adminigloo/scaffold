import { defineConfig } from "vitest/config";

/**
 * Every suite runs on a made-up site (src/__tests__/synthetic-site.ts) and
 * the fake provider. Nothing here opens a socket, reads a key or calls a
 * model.
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
