/**
 * @adminigloo/estimator/pure: the estimator's arithmetic without the rest of it.
 *
 * The same functions the server prices with (the package root re-exports
 * them from the same module, so they are the same objects): snapping float
 * noise, rounding, the number formats a customer reads, and the ramp and
 * area formulas. No zod, no drizzle-orm, no database: safe in a browser
 * bundle, where importing the package root put drizzle and zod on the page
 * (a 494 KB chunk on each of adminigloo-studio's calculator pages, by its own
 * build on 2026-11-28).
 *
 *   import { rampLengthFt, restingLandings, riseFromSteps } from "@adminigloo/estimator/pure";
 *
 * A test (src/__tests__/pure.test.ts) reads this entry's module graph and
 * fails if anything it loads imports zod or drizzle-orm.
 */

export { areaSqFt, cents, fmt, fmtRange, perimeterFt, rampLengthFt, restingLandings, riseFromSteps, round2, snap, toFeet, wholeUnits } from "./math.js";

// 0.10: an estimate's order of operations (compose.ts imports only math.ts), so a
// page can show the same one-time price, minimum and monthly lines the server saves.
export {
  composeEstimate,
  composeRecurring,
  foldHiddenAdjustments,
  isStarter,
  requiredAtPrice,
  requiredFirstTerm,
  requiredFor,
  splitByLargestRemainder,
  type Adjustment,
  type AppliedModifier,
  type ComposedEstimate,
  type ComposedRecurring,
  type ComposeInput,
  type Ends,
  type FeatureStage,
  type FoldableLine,
  type StarterLineFacts,
} from "./compose.js";
