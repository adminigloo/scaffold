import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SPREAD_CASES } from "../../../booking-widget/src/__tests__/spread-cases.js";
import { spreadOverDays } from "../spread.js";

/**
 * spreadOverDays is written once, in @adminigloo/booking-widget's src/time.ts
 * (the browser's copy), and copied here between the same markers. These fail
 * when the copies drift, and run the widget's own cases against this copy.
 */
const here = dirname(fileURLToPath(import.meta.url));

function spreadRegion(source: string): string | null {
  const text = source.replace(/\r\n/g, "\n");
  if (text.split("// SPREAD:BEGIN").length !== 2 || text.split("// SPREAD:END").length !== 2) return null;
  return text.slice(text.indexOf("// SPREAD:BEGIN"), text.indexOf("// SPREAD:END") + "// SPREAD:END".length);
}

describe("spreadOverDays parity with @adminigloo/booking-widget", () => {
  const mine = spreadRegion(readFileSync(resolve(here, "../spread.ts"), "utf8"));
  const theirs = spreadRegion(readFileSync(resolve(here, "../../../booking-widget/src/time.ts"), "utf8"));

  it("the SPREAD regions are byte-identical, and hold the function and nothing to import", () => {
    expect(mine).not.toBeNull();
    expect(theirs).not.toBeNull();
    expect(mine).toBe(theirs);
    expect(mine).toMatch(/export function spreadOverDays\(/);
    expect(mine).not.toMatch(/^import\b/m);
  });

  it.each(SPREAD_CASES)("the widget's case: $name", ({ slots, zone, count, expected }) => {
    expect(spreadOverDays(slots, { zone, count }).map((slot) => slot.start)).toEqual(expected);
  });
});
