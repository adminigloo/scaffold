import { defineConfig } from "tsup";

/**
 * Nine entries, one per subpath:
 *
 *   .              the pure surface: check, capabilities, knowledge, language, the profile and wire types
 *   ./check        createSiteCheck(profile) and the check's types
 *   ./capabilities createCapabilities(profile), the default list
 *   ./knowledge    createSiteKnowledge(profile), buildRequest, SitePage
 *   ./language     guessLanguage, writtenIn, the language notes
 *   ./visitor      the signed visitor cookie and reply signatures (node:crypto)
 *   ./server       createSiteAssistantRoute(config): the POST handler
 *   ./wire         the public JSON wire's types (WIRE:BEGIN/END)
 *   ./test         the replay recipe, idempotence and fixed-line checks, the worst-case guard
 *
 * The source is published too (package.json `files`): `create-app eject`
 * copies it into an app that wants to own the code.
 */
export default defineConfig({
  entry: [
    "src/index.ts",
    "src/check.ts",
    "src/capabilities.ts",
    "src/knowledge.ts",
    "src/language.ts",
    "src/visitor.ts",
    "src/server.ts",
    "src/wire.ts",
    "src/test.ts",
  ],
  format: ["esm", "cjs"],
  dts: true,
  clean: false,
});
