import { defineConfig } from "tsup";

/**
 * Two builds, same reason `@adminigloo/feedback`'s config gives: `./admin` is
 * a client component and needs the "use client" banner re-applied after
 * bundling (tsup strips in-file directives), which every other entry here
 * must NOT carry — a route handler or `instrumentation.ts` importing a
 * client-marked module is a build error in App Router.
 *
 * `clean` is OFF in both and done once in the build script instead: the two
 * configs run concurrently, and a clean inside either one deletes the
 * other's freshly written output.
 */
export default defineConfig([
  {
    entry: ["src/index.ts", "src/request.ts", "src/schema.ts", "src/client.ts", "src/next.ts"],
    format: ["esm", "cjs"],
    dts: true,
    clean: false,
  },
  {
    entry: ["src/admin.tsx"],
    format: ["esm", "cjs"],
    dts: true,
    banner: { js: '"use client";' },
    external: ["react"],
    clean: false,
  },
]);
