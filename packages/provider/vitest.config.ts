import { defineConfig } from "vitest/config";

/**
 * Every suite runs against fakes: a scripted Anthropic client for the adapter,
 * the fake provider for itself. Nothing here opens a socket or reads a key.
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
