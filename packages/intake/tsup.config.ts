import { defineConfig } from "tsup";

/**
 * Three entries:
 *
 *   .        the engine (createIntake), the pure pieces it is made of (CSV,
 *            the matching ladder, transforms, the checks), the AI seam, the
 *            handler factory, the route table and the permission keys
 *   ./pure   the pure pieces alone: no drizzle and no engine, safe in a build
 *            script or a browser
 *   ./schema the drizzle pgTables, for an app's drizzle config to glob
 *
 * NO ./anthropic ENTRY, ON PURPOSE. The AI is a one-method interface
 * (`complete`) the app implements (README, "Plugging in a model"): this
 * package ships no SDK, no client and never reads a key, so nothing in it can
 * spend money on its own.
 */
export default defineConfig({
  entry: ["src/index.ts", "src/pure.ts", "src/schema.ts"],
  format: ["esm", "cjs"],
  dts: true,
  clean: false,
});
