import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as root from "../index.js";
import * as pure from "../pure.js";

/**
 * @adminigloo/estimator/pure (0.8): the arithmetic a browser calculator can
 * import without drizzle-orm and zod. adminigloo-studio copied five of these
 * functions into its calculators because the package root put a 494 KB chunk
 * on each calculator page (its own build's measurement); this entry is the
 * one they can import instead, so the copy can go.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Every module `entry` loads at run time (type-only imports are erased, so they don't count). COPIED FROM @adminigloo/intake's pure.test.ts. */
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

const FUNCTIONS = [
  "areaSqFt",
  "fmt",
  "fmtRange",
  "perimeterFt",
  "rampLengthFt",
  "restingLandings",
  "riseFromSteps",
  "round2",
  "snap",
  "toFeet",
  // 0.10
  "cents",
  "composeEstimate",
  "composeRecurring",
  "foldHiddenAdjustments",
  "isStarter",
  "requiredAtPrice",
  "requiredFirstTerm",
  "requiredFor",
  "splitByLargestRemainder",
  "wholeUnits",
] as const;

describe("@adminigloo/estimator/pure", () => {
  it("loads no zod, no drizzle-orm, and no module but its own arithmetic", () => {
    const graph = runtimeGraph("pure.ts");
    const all = [...graph.values()].flat();
    expect(all.filter((s) => s === "zod" || s.startsWith("zod/"))).toEqual([]);
    expect(all.filter((s) => s.startsWith("drizzle-orm"))).toEqual([]);
    expect(all.filter((s) => !s.startsWith("./"))).toEqual([]);
    // 0.10: compose.ts, which loads only math.ts.
    expect([...graph.keys()].sort()).toEqual(["compose.ts", "math.ts", "pure.ts"]);
    expect(graph.get("compose.ts")).toEqual(["./math.js"]);
    // The module it does load imports nothing at all.
    expect(graph.get("math.ts")).toEqual([]);
  });

  it("exports the root's own functions: the same objects, so they can't drift", () => {
    expect(Object.keys(pure).sort()).toEqual([...FUNCTIONS].sort());
    for (const name of FUNCTIONS) {
      expect(typeof pure[name], name).toBe("function");
      expect(pure[name], name).toBe(root[name]);
    }
  });

  it("is the server's math: the ramp over 3 steps, float noise and all", () => {
    expect(pure.riseFromSteps(3, 7.5)).toBe(22.5);
    expect(pure.rampLengthFt(22.5, 12, 1)).toBe(23);
    expect(pure.rampLengthFt(22.0000000001, 12, 1)).toBe(22);
    expect(pure.restingLandings(30, 30)).toBe(0);
    expect(pure.restingLandings(30.25, 30)).toBe(1);
    expect(pure.fmtRange(21, 24)).toBe("21–24");
    expect(pure.areaSqFt(30, 72, "in")).toBe(15);
    expect(pure.perimeterFt(10, 12, "ft")).toBe(44);
  });

  it("a monthly amount the engine works out is whole units, rounded half up (owner default A)", () => {
    expect([pure.wholeUnits(62_460), pure.wholeUnits(62_450), pure.wholeUnits(62_449.5), pure.wholeUnits(25_000), pure.wholeUnits(0)]).toEqual([62_500, 62_500, 62_400, 25_000, 0]);
    // Float noise a hair under the half is snapped first: it rounds as the half it is.
    expect(pure.wholeUnits(62_450 - 1e-9)).toBe(62_500);
    // 1.25% of $49,968 a month is $624.60: $625.
    expect(pure.wholeUnits((4_996_800 * 1500) / 10_000 / 12)).toBe(62_500);
  });
});
