/**
 * The estimator's arithmetic: every number a customer reads is rounded and
 * derived here (0.8 moved these out of recipes.ts, which re-exports them).
 *
 * NO IMPORTS, ON PURPOSE. `@adminigloo/estimator/pure` loads this file and
 * nothing else heavy, so a browser calculator (a free ramp or stair tool on
 * a marketing page) runs the SAME functions the server prices with, without
 * the 494 KB that zod and drizzle-orm put on a page through the package root
 * (adminigloo-studio's build, 2026-11-28). src/__tests__/pure.test.ts fails if
 * anything here starts importing.
 */

// --- Numbers ------------------------------------------------------------------------

/** Snap float noise to six decimals: 22.0000000001 → 22, so a ceil never adds a foot. */
export function snap(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/** To 0.01, after the snap (2.675 stays 2.68, not 2.67). */
export function round2(value: number): number {
  return Math.round(snap(value) * 100) / 100;
}

/** `n` rounded to 2 decimals, trailing zeros dropped: 7, 7.5, 7.25, 22.5. */
export function fmt(value: number): string {
  const rounded = round2(value);
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

/** `fmt(a)` when the two read the same, else "a–b" (an en dash, no spaces). */
export function fmtRange(low: number, high: number): string {
  const a = fmt(low);
  const b = fmt(high);
  return a === b ? a : `${a}–${b}`;
}


// --- The formulas (named, each unit-tested) -------------------------------------------

/** steps × height, to 0.01 in. */
export function riseFromSteps(steps: number, stepHeightIn: number): number {
  return round2(steps * stepHeightIn);
}

/**
 * Feet of ramp for a rise: `riseIn × slopeRatio / 12` (at 1:12, one foot of
 * ramp per inch of rise), rounded UP to a multiple of `roundUpToFt` (0 = no
 * rounding), to 0.01. The snap comes before the ceil — `ceil(snap(x / step)) ×
 * step` — so float noise (22.0000000001) never becomes an extra foot.
 */
export function rampLengthFt(riseIn: number, slopeRatio: number, roundUpToFt: number): number {
  const raw = (riseIn * slopeRatio) / 12;
  if (!(roundUpToFt > 0)) return round2(raw);
  return round2(Math.ceil(snap(raw / roundUpToFt)) * roundUpToFt);
}

/**
 * Resting landings a ramp needs: one run may rise at most `landingEveryRiseIn`
 * (ADA: 30 in), so `max(0, ceil(rise / every) − 1)`: 30 in → 0, 30.25 → 1,
 * 60 → 1, 61 → 2.
 */
export function restingLandings(riseIn: number, landingEveryRiseIn: number): number {
  return Math.max(0, Math.ceil(snap(riseIn / landingEveryRiseIn)) - 1);
}

/** A length in the recipe's unit, in feet (inches ÷ 12). Unrounded. */
export function toFeet(value: number, unit: "ft" | "in"): number {
  return unit === "in" ? value / 12 : value;
}

/** Width × length in square feet, to 0.01. */
export function areaSqFt(width: number, length: number, unit: "ft" | "in"): number {
  return round2(toFeet(width, unit) * toFeet(length, unit));
}

/** The edge of a width × length rectangle in feet, to 0.01. */
export function perimeterFt(width: number, length: number, unit: "ft" | "in"): number {
  return round2(2 * (toFeet(width, unit) + toFeet(length, unit)));
}
