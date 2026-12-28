import { defineConfig } from "tsup";

// Two builds: the server entries (index, schema, admin — no "use client"
// pieces) and the screen (./ui, React). `clean` happens once, in the build
// script, the same split @adminigloo/aeo and @adminigloo/feedback use — a clean
// inside either config here would delete the other's freshly written output.
export default defineConfig([
  {
    entry: ["src/index.ts", "src/schema.ts", "src/admin.ts"],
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
    banner: { js: '"use client";' },
  },
]);
