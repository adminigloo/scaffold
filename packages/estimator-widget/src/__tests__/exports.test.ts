import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as admin from "../admin/index.js";
import * as answers from "../answers-entry.js";
import * as pub from "../index.js";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Every module `entry` loads at run time (type-only imports are erased). As @adminigloo/intake's pure.test.ts. */
function runtimeGraph(entry: string): Map<string, string[]> {
  const seen = new Map<string, string[]>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    const text = readFileSync(join(SRC, file), "utf8");
    const specifiers = [...text.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+"([^"]+)";/gms)].map((m) => m[1]!);
    seen.set(file, specifiers);
    for (const s of specifiers) if (s.startsWith("./")) visit(s.slice(2).replace(/\.js$/, ".ts"));
  };
  visit(entry);
  return seen;
}

/**
 * Both entries speak the same wire version, the one the server's routes carry
 * (`{base}/v1/...`), and export what contract 9.8 names — so a host's import
 * line from the README works as written.
 */
describe("estimator-widget entries", () => {
  it("speak wire version v1 from both entries", () => {
    expect(pub.ESTIMATOR_WIRE_VERSION).toBe("v1");
    expect(admin.ESTIMATOR_WIRE_VERSION).toBe(pub.ESTIMATOR_WIRE_VERSION);
  });

  it("the public entry exports what 9.8 names", () => {
    for (const name of [
      "EstimateTool",
      "QuoteView",
      "CustomerFields",
      "EstimatorProvider",
      "EstimatorButton",
      "EstimatorModal",
      "useEstimator",
      "EstimatorTransport",
      "createEstimatorClient",
      "injectEstimatorStyles",
      "estimatorWidgetCss",
      "LIGHT_TOKENS",
      "DARK_TOKENS",
      "CONTRAST_PAIRS",
      "contrastRatio",
      "brandTokens",
      "resolveHostTheme",
      "fitWithin",
      "resizePhoto",
      "formatMoney",
      "friendlyError",
      "ESTIMATOR_WIRE_VERSION",
    ]) {
      expect(pub, name).toHaveProperty(name);
    }
  });

  it("the admin entry exports what 9.8 names", () => {
    for (const name of [
      "EstimatorAdmin",
      "PriceBook",
      "EstimatesQueue",
      "EstimatesQueueActions",
      "EstimateEditor",
      "EmbedKeys",
      "EstimatorSettings",
      "AdminNotices",
      "createEstimatorAdminClient",
      "injectEstimatorAdminStyles",
      "estimatorAdminCss",
      "ESTIMATOR_WIRE_VERSION",
    ]) {
      expect(admin, name).toHaveProperty(name);
    }
  });

  it("the customer entry never carries the staff screens", () => {
    for (const name of ["PriceBook", "EstimateEditor", "createEstimatorAdminClient", "estimatorAdminCss"]) expect(pub).not.toHaveProperty(name);
  });

  it("0.9: ./answers is server-safe (no React anywhere it loads) and is the root's own functions", () => {
    const graph = runtimeGraph("answers-entry.ts");
    expect([...graph.keys()].sort()).toEqual(["answers-entry.ts", "answers.ts", "inputs.ts"]);
    expect([...graph.values()].flat().filter((s) => !s.startsWith("./"))).toEqual([]);
    for (const name of ["calculateBodyFor", "chosenOptionValueIds", "defaultOptionValueIds"] as const) {
      expect(typeof answers[name], name).toBe("function");
      expect(answers[name], name).toBe(pub[name]);
    }
    expect(answers.cleanInputs).toBe(pub.cleanInputs);
  });
});
