import { defineConfig } from "tsup";

/**
 * Three entries:
 *
 *   .           the seam: the types and replayMessages. Imports nothing.
 *   ./anthropic createAnthropicProvider: Claude, with prompt caching
 *   ./testing   fakeProvider: a scripted model for a consumer's tests
 *
 * `./anthropic` is its own entry because it is the only code that knows a
 * vendor's wire shape and names its SDK (an optional peer, imported for its
 * types only). `./testing` is its own entry so an app's production bundle
 * never carries the fake. The source is published too (package.json `files`):
 * `create-app eject` copies it into an app that wants to own the code.
 */
export default defineConfig({
  entry: ["src/index.ts", "src/anthropic.ts", "src/testing.ts"],
  format: ["esm", "cjs"],
  dts: true,
  clean: false,
});
