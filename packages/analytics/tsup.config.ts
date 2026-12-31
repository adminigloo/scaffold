import { defineConfig } from "tsup";

/**
 * Two builds, as in @adminigloo/feedback: index and schema are server code
 * (crawlers is the dependency-free classifier, its own entry so a request
 * proxy can test a User-Agent without loading the database layer; qr is the
 * dependency-free short-link helper, its own entry so a route handler can
 * import it with nothing else dragged in; server-conversions is 0.9's
 * server-side ad sends — its own entry, server-only, so importing it never
 * requires react; ad-spend is 0.9's Meta spend import and manual entry, and
 * ad-platforms is 0.9's zero-dependency platform/URL-tag helpers — both
 * their own entry for the same reason), client, dashboard and ads are
 * client components that need the "use client" banner re-applied after
 * bundling (tsup strips in-file directives) — and a route handler importing
 * a client-marked module is a build error in app router. `clean` is done
 * once in the build script: concurrent configs that each clean delete each
 * other's output.
 */
export default defineConfig([
  {
    entry: ["src/index.ts", "src/schema.ts", "src/crawlers.ts", "src/qr.ts", "src/server-conversions.ts", "src/ad-spend.ts", "src/ad-platforms.ts"],
    format: ["esm", "cjs"],
    dts: true,
    clean: false,
  },
  {
    entry: ["src/client.tsx", "src/dashboard.tsx", "src/ads.tsx"],
    format: ["esm", "cjs"],
    dts: true,
    clean: false,
    banner: { js: '"use client";' },
    external: ["react", "web-vitals"],
  },
]);
