import { defineConfig } from "tsup";

/**
 * Three entries, all server code — this package has no "use client" pieces,
 * unlike @adminigloo/analytics. `src/env.ts` has zero imports of its own (see
 * its module comment) so a client component can import
 * `@adminigloo/search-console/env` directly without pulling in `drizzle-orm`
 * or `node:crypto`; it still gets its own tsup entry (and its own dist
 * files) rather than being folded into `index.ts`, so a bundler never has a
 * reason to pull the rest of the package in just to read three strings.
 */
export default defineConfig({
  entry: ["src/index.ts", "src/env.ts", "src/schema.ts"],
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
});
