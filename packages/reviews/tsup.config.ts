import { defineConfig } from "tsup";

/**
 * Three builds (reviews 0.2):
 *
 *   server  .              the quote primitives, the JSON-LD helper, the
 *                          route table and the permission keys (safe in a
 *                          browser)
 *           ./schema       the drizzle table
 *           ./server       the store, the moderation handler and the public
 *                          submission handler
 *   client  ./ui           the two DISPLAY components (React) — plain server
 *                          components (no hooks), so this entry carries no
 *                          "use client" banner, exactly as 0.1 shipped it
 *           ./review-form the SUBMISSION form (React, interactive)
 *           ./moderation  the MODERATION SCREEN (React, interactive)
 *
 * `./review-form` and `./moderation` are each their own entry (not folded
 * into `./ui`) so the "use client" banner below applies to them alone; tsup
 * strips in-file directives while bundling, so it has to be the one entry
 * it's re-applied to (the same split @adminigloo/digest's and
 * @adminigloo/analytics' tsup.config.ts use for a client-only piece beside
 * server-safe ones).
 *
 * `clean` is done once in the build script so none of the four configs
 * deletes another's output.
 */
export default defineConfig([
  {
    entry: ["src/index.ts", "src/schema.ts", "src/server.ts"],
    format: ["esm", "cjs"],
    dts: true,
    clean: false,
  },
  {
    entry: ["src/ui.tsx"],
    format: ["esm", "cjs"],
    dts: true,
    clean: false,
    external: ["react", "react-dom"],
  },
  {
    entry: ["src/review-form.tsx", "src/moderation.tsx"],
    format: ["esm", "cjs"],
    dts: true,
    clean: false,
    banner: { js: '"use client";' },
    external: ["react", "react-dom"],
  },
]);
