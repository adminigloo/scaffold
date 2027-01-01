import { defineConfig } from "tsup";

export default defineConfig({
  // `layout`: `@adminigloo/comms/layout`, the email frame alone (no database code, no peers).
  entry: { index: "src/index.ts", schema: "src/schema.ts", layout: "src/layout-entry.ts" },
  format: ["esm", "cjs"],
  dts: true,
  clean: false,
});
