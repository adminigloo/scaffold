import { defineConfig } from "tsup";

/**
 * One entry, pure code: the catalog model, the Shopify targets and checks,
 * the reader contract (and the readers as they land), and the writers. It
 * imports only `@adminigloo/intake/pure`, so nothing here pulls in drizzle or
 * the engine; the host wires the targets into its own `createIntake`.
 */
export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  dts: true,
  clean: false,
  external: ["@adminigloo/intake", "zod"],
});
