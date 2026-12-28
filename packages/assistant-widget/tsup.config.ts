import { defineConfig } from "tsup";

/**
 * Three entries, all client bundles: the staff chat and launcher with the
 * headless thread core (`.`), the owner's settings screen (`./admin`), and
 * the public site assistant's panel and launcher (`./site`), so a page that
 * only shows one never ships the others. tsup strips in-file "use client" directives; the
 * banner re-applies it to every bundle head, so an app-router page can render
 * these from a server component.
 */
export default defineConfig({
  entry: { index: "src/index.ts", admin: "src/admin/index.ts", site: "src/site/index.ts" },
  format: ["esm", "cjs"],
  dts: true,
  clean: false,
  external: ["react", "react-dom"],
  banner: { js: '"use client";' },
});
