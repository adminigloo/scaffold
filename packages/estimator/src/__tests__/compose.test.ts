import { describe, expect, it } from "vitest";
import {
  composeEstimate,
  composeRecurring,
  foldHiddenAdjustments,
  isStarter,
  requiredAtPrice,
  requiredFirstTerm,
  requiredFor,
  splitByLargestRemainder,
  type AppliedModifier,
  type FoldableLine,
} from "../compose.js";
import type { RecurringRuleWire } from "../wire.js";

/**
 * An estimate's order of operations (0.10): `composeEstimate` is pure, so
 * each step is checked here on its own numbers. Every rule is made up (a
 * care plan of 15% a year with a $250 floor, required below $8,000).
 */

const UPKEEP: RecurringRuleWire = {
  id: "care_plan",
  label: "Care plan",
  kind: "percent_of_one_time",
  yearlyBp: 1500,
  floorMonthlyCents: 25_000,
  includedChangeHoursPerFloor: 1,
  termMonths: 12,
  requiredFirstTermBelowCents: 800_000,
  auto: true,
};
const COMPANIES: RecurringRuleWire = {
  id: "accounts",
  label: "Client accounts",
  kind: "per_unit_monthly",
  monthlyCentsEach: 900,
  unit: { one: "account", many: "accounts" },
  termMonths: null,
  requiredFirstTermBelowCents: null,
  auto: false,
};
const DESIGN: AppliedModifier = { id: "styling", label: "Brand styling", lowBp: 1000, pointBp: 2000, highBp: 3000, shownToCustomer: true };
const RUSH: AppliedModifier = { id: "fast", label: "Fast track", lowBp: 4000, pointBp: 4000, highBp: 4000, shownToCustomer: true };

const feature = (low: number, point: number, high: number) => ({ low, point, high, stage: "feature" as const });
const addon = (low: number, point: number, high: number) => ({ low, point, high, stage: "addon" as const });
const base = (low: number, point: number, high: number) => ({ low, point, high, stage: "base" as const });

describe("composeEstimate", () => {
  it("modifiers apply to the feature lines only, in order, compounding", () => {
    const result = composeEstimate({
      lines: [feature(100_000, 150_000, 200_000), addon(10_000, 15_000, 20_000), base(144_000, 288_000, 432_000)],
      modifiers: [DESIGN, RUSH],
      discount: 0,
      minimum: null,
      recurring: [],
    });
    // Styling: 10/20/30% of the features. Fast track: 40% of the features WITH the styling.
    expect(result.adjustments).toEqual([
      { low: 10_000, point: 30_000, high: 60_000, kind: "modifier", modifierId: "styling", label: "Brand styling", shownToCustomer: true },
      { low: 44_000, point: 72_000, high: 104_000, kind: "modifier", modifierId: "fast", label: "Fast track", shownToCustomer: true },
    ]);
    expect(result.oneTime).toEqual({ low: 100_000 + 10_000 + 44_000 + 10_000 + 144_000, point: 150_000 + 30_000 + 72_000 + 15_000 + 288_000, high: 200_000 + 60_000 + 104_000 + 20_000 + 432_000 });
    expect(result.minimumLifted).toBe(false);
  });

  it("rounds each modifier to whole cents, half up, at each end", () => {
    const result = composeEstimate({ lines: [feature(333, 333, 333)], modifiers: [DESIGN], discount: 0, minimum: null, recurring: [] });
    // 333 × 10% = 33.3 → 33; × 20% = 66.6 → 67; × 30% = 99.9 → 100.
    expect(result.adjustments[0]).toMatchObject({ low: 33, point: 67, high: 100 });
  });

  it("a modifier that adds nothing at every end is not written (no feature lines)", () => {
    const result = composeEstimate({ lines: [addon(1_000, 2_000, 3_000)], modifiers: [DESIGN], discount: 0, minimum: null, recurring: [] });
    expect(result.adjustments).toEqual([]);
    expect(result.oneTime).toEqual({ low: 1_000, point: 2_000, high: 3_000 });
  });

  it("a not-sure modifier is priced from 0 at the low end", () => {
    const result = composeEstimate({
      lines: [feature(100_000, 150_000, 200_000)],
      modifiers: [{ ...DESIGN, lowBp: 0 }],
      discount: 0,
      minimum: null,
      recurring: [],
    });
    expect(result.adjustments[0]).toMatchObject({ low: 0, point: 30_000, high: 60_000 });
  });

  it("the discount is at the point only, and the minimum lifts each end on its own", () => {
    const result = composeEstimate({
      lines: [feature(200_000, 350_000, 500_000)],
      modifiers: [],
      discount: 100_000,
      minimum: { amountCents: 400_000, label: "Project minimum" },
      recurring: [],
    });
    // low 200k → lifted 200k; point 350k − 100k = 250k → lifted 150k; high 500k untouched.
    expect(result.adjustments).toEqual([
      { low: 200_000, point: 150_000, high: 0, kind: "minimum", modifierId: null, label: "Project minimum", shownToCustomer: true },
    ]);
    expect(result.oneTime).toEqual({ low: 400_000, point: 400_000, high: 500_000 });
    // Before the discount: 350k at the point, lifted to the 400k minimum.
    expect(result.oneTimeBeforeDiscount).toEqual({ low: 400_000, point: 400_000, high: 500_000 });
    expect(result.minimumLifted).toBe(true);
  });

  it("an estimate with no lines, or nothing priced yet, isn't lifted to the minimum, and its monthly lines wait for a price", () => {
    const result = composeEstimate({ lines: [], modifiers: [], discount: 0, minimum: { amountCents: 400_000, label: "Min" }, recurring: [{ rule: UPKEEP }] });
    expect(result.adjustments).toEqual([]);
    expect(result.oneTime).toEqual({ low: 0, point: 0, high: 0 });
    // Never a required care plan on nothing: no amount, not required, pending until something is priced.
    expect(result.recurring).toEqual([
      {
        ruleId: "care_plan",
        label: "Care plan",
        monthly: { low: 0, point: 0, high: 0 },
        includedChangeHours: null,
        termMonths: 12,
        required: "no",
        requiredBelowCents: 800_000,
        pending: true,
      },
    ]);
    expect([result.monthly, result.yearly]).toEqual([
      { low: 0, point: 0, high: 0 },
      { low: 0, point: 0, high: 0 },
    ]);
    const nothing = composeEstimate({
      lines: [addon(0, 0, 0)],
      modifiers: [],
      discount: 0,
      minimum: { amountCents: 400_000, label: "Min" },
      recurring: [{ rule: UPKEEP }, { rule: COMPANIES, units: 3 }],
    });
    expect([nothing.adjustments, nothing.minimumLifted, nothing.onCall]).toEqual([[], false, "none"]);
    expect(nothing.recurring.map((r) => [r.ruleId, r.pending, r.required, r.monthly.point])).toEqual([
      ["care_plan", true, "no", 0],
      ["accounts", true, "no", 0],
    ]);
  });

  it("a feature priced on the call: alone, no minimum ('all'); beside one priced here, the minimum on the parts priced here ('part')", () => {
    const onCall = { low: 0, point: 0, high: 0, stage: "feature" as const, onCall: true };
    const minimum = { amountCents: 400_000, label: "Min" };
    const alone = composeEstimate({ lines: [onCall, addon(120_000, 240_000, 360_000)], modifiers: [DESIGN], discount: 0, minimum, recurring: [] });
    expect([alone.onCall, alone.minimumLifted, alone.adjustments, alone.oneTime]).toEqual(["all", false, [], { low: 120_000, point: 240_000, high: 360_000 }]);
    const part = composeEstimate({ lines: [feature(36_000, 60_000, 84_000), onCall], modifiers: [], discount: 0, minimum, recurring: [] });
    expect([part.onCall, part.minimumLifted, part.oneTime]).toEqual(["part", true, { low: 400_000, point: 400_000, high: 400_000 }]);
  });

  it("priced on the call: alone, no care plan amount and nothing required; beside a part priced here, 'required if under' (the call can push it over)", () => {
    const onCall = { low: 0, point: 0, high: 0, stage: "feature" as const, onCall: true };
    const minimum = { amountCents: 400_000, label: "Min" };
    const alone = composeEstimate({ lines: [onCall, base(144_000, 288_000, 432_000)], modifiers: [], discount: 0, minimum, recurring: [{ rule: UPKEEP }] });
    expect(alone.onCall).toBe("all");
    expect(alone.recurring[0]).toMatchObject({ pending: true, required: "no", monthly: { low: 0, point: 0, high: 0 } });
    // $4,000 at every end, under $8,000: alone that's "yes"; with a part on the call, "if_under".
    const part = composeEstimate({ lines: [feature(36_000, 60_000, 84_000), onCall], modifiers: [], discount: 0, minimum, recurring: [{ rule: UPKEEP }] });
    expect(part.recurring[0]).toMatchObject({ required: "if_under", requiredBelowCents: 800_000, monthly: { low: 25_000, point: 25_000, high: 25_000 } });
    expect(part.recurring[0]?.pending).toBeUndefined();
    const here = composeEstimate({ lines: [feature(36_000, 60_000, 84_000)], modifiers: [], discount: 0, minimum, recurring: [{ rule: UPKEEP }] });
    expect(here.recurring[0]?.required).toBe("yes");
    // Already over the amount at every end: the call can only add to it, so "no" stays "no".
    const over = composeEstimate({ lines: [feature(900_000, 1_000_100, 1_100_000), onCall], modifiers: [], discount: 0, minimum, recurring: [{ rule: UPKEEP }] });
    expect(over.recurring[0]?.required).toBe("no");
  });

  it("the monthly lines come from the one-time price after the minimum", () => {
    const result = composeEstimate({
      lines: [feature(1_180_800, 2_515_200, 4_003_200)],
      modifiers: [],
      discount: 0,
      minimum: null,
      recurring: [{ rule: UPKEEP }, { rule: COMPANIES, units: 15 }],
    });
    // 15% a year is 1.25% a month: $147.60 (under the $250 floor), $314.40 → $314, $500.40 → $500 (2 floors):
    // whole units, rounded half up when worked out (owner default A).
    expect(result.recurring).toEqual([
      {
        ruleId: "care_plan",
        label: "Care plan",
        monthly: { low: 25_000, point: 31_400, high: 50_000 },
        includedChangeHours: { low: 1, high: 2 },
        termMonths: 12,
        required: "no",
        requiredBelowCents: 800_000,
      },
      {
        ruleId: "accounts",
        label: "Client accounts",
        monthly: { low: 13_500, point: 13_500, high: 13_500 },
        includedChangeHours: null,
        termMonths: null,
        required: "no",
        requiredBelowCents: null,
      },
    ]);
    expect(result.monthly).toEqual({ low: 38_500, point: 44_900, high: 63_500 });
    expect(result.yearly).toEqual({ low: 462_000, point: 538_800, high: 762_000 });
  });

  it("a monthly amount the engine works out is whole units, half up: 62,460 cents a month is 62,500 (owner default A)", () => {
    // 1.25% of $49,968 is $624.60 a month: $625. Of $49,920, $624 exactly; of $49,960, $624.50: $625.
    const at = (point: number) =>
      composeEstimate({ lines: [feature(point, point, point)], modifiers: [], discount: 0, minimum: null, recurring: [{ rule: UPKEEP }] }).recurring[0]!.monthly.point;
    expect([at(4_996_800), at(4_992_000), at(4_996_000), at(4_995_960)]).toEqual([62_500, 62_400, 62_500, 62_400]);
  });

  it("an amount the business set is used exactly as entered, never rounded: the floor and the amount each", () => {
    const none = { low: 0, point: 0, high: 0 };
    // A per-unit line: 3 × $12.50 is $37.50, kept as entered (never $38).
    expect(composeRecurring({ ...COMPANIES, monthlyCentsEach: 1_250 }, 3, none).monthly).toEqual({ low: 3_750, point: 3_750, high: 3_750 });
    // A floor of $199.99: a share under it is the floor to the cent; one over it is worked out, so whole units.
    const floor = { ...UPKEEP, floorMonthlyCents: 19_999 };
    // 1.25% of $12,000 is $150 (the floor, $199.99); of $16,040, $200.50 ($201); of $20,000, $250.
    const line = composeRecurring(floor, undefined, { low: 1_200_000, point: 1_604_000, high: 2_000_000 });
    expect(line.monthly).toEqual({ low: 19_999, point: 20_100, high: 25_000 });
    // A share under the floor that rounds up over it is worked out: 1.25% of $15,996 is $199.95, so $200.
    expect(composeRecurring(floor, undefined, { low: 1_599_600, point: 1_599_600, high: 1_599_600 }).monthly.point).toBe(20_000);
    // One that rounds down under it is the floor, as entered: 1.25% of $15,959.20 is $199.49, so $199.99.
    expect(composeRecurring(floor, undefined, { low: 1_595_920, point: 1_595_920, high: 1_595_920 }).monthly.point).toBe(19_999);
  });

  it("... and BEFORE any staff discount (owner default B): a discount lowers the one-time price, never the care plan", () => {
    const result = composeEstimate({
      lines: [feature(1_000_000, 2_640_000, 3_000_000)],
      modifiers: [],
      discount: 800_000,
      minimum: { amountCents: 400_000, label: "Min" },
      recurring: [{ rule: UPKEEP }],
    });
    expect(result.oneTime.point).toBe(1_840_000);
    expect(result.oneTimeBeforeDiscount.point).toBe(2_640_000);
    // 1.25% of $26,400 is $330 a month (of the $18,400 charged it would be the $250 floor).
    expect(result.recurring[0]?.monthly).toEqual({ low: 25_000, point: 33_000, high: 37_500 });
    // A host that wants the other choice says so on the rule: it then follows the price charged.
    const after = composeEstimate({
      lines: [feature(1_000_000, 2_640_000, 3_000_000)],
      modifiers: [],
      discount: 800_000,
      minimum: { amountCents: 400_000, label: "Min" },
      recurring: [{ rule: { ...UPKEEP, afterDiscount: true } }],
    });
    // 1.25% of $18,400 is $230: the $250 floor.
    expect(after.recurring[0]?.monthly).toEqual({ low: 25_000, point: 25_000, high: 37_500 });
  });

  it("whether the first term is required follows the FINAL price: a discount that crosses the amount makes it required", () => {
    // $8,500–$12,000, $10,000 at the point: declinable. $1,600 off: $8,400 charged, still at or over $8,000.
    const lines = [feature(850_000, 1_000_000, 1_200_000)];
    const none = composeEstimate({ lines, modifiers: [], discount: 0, minimum: null, recurring: [{ rule: UPKEEP }] });
    expect(none.recurring[0]?.required).toBe("no");
    const small = composeEstimate({ lines, modifiers: [], discount: 160_000, minimum: null, recurring: [{ rule: UPKEEP }] });
    expect(small.recurring[0]?.required).toBe("no");
    // $2,500 off: $7,500 charged, under $8,000: required, though the amount still follows the $10,000 (1.25%: $125, the $250 floor).
    const crossing = composeEstimate({ lines, modifiers: [], discount: 250_000, minimum: null, recurring: [{ rule: UPKEEP }] });
    expect(crossing.oneTime.point).toBe(750_000);
    expect(crossing.recurring[0]).toMatchObject({ required: "yes", monthly: { low: 25_000, point: 25_000, high: 25_000 } });
  });
});

describe("the first term", () => {
  it("is required when the whole range is under the line, declinable when it's all at or above, else 'if under'", () => {
    expect(requiredFirstTerm({ low: 400_000, high: 612_000 }, 800_000)).toBe("yes");
    expect(requiredFirstTerm({ low: 800_000, high: 4_000_000 }, 800_000)).toBe("no");
    expect(requiredFirstTerm({ low: 700_000, high: 900_000 }, 800_000)).toBe("if_under");
    expect(requiredFirstTerm({ low: 1, high: 2 }, null)).toBe("no");
  });

  it("at a final price: required under the amount, else not; a 'yes' is 'if under' while a part is priced on the call", () => {
    expect([requiredAtPrice(799_999, 800_000), requiredAtPrice(800_000, 800_000), requiredAtPrice(1, null)]).toEqual(["yes", "no", "no"]);
    expect(requiredFor(800_000, { low: 700_000, high: 900_000, atPrice: 750_000 })).toBe("yes");
    expect(requiredFor(800_000, { low: 700_000, high: 900_000 })).toBe("if_under");
    expect(requiredFor(800_000, { low: 400_000, high: 600_000 }, "part")).toBe("if_under");
    expect(requiredFor(800_000, { low: 900_000, high: 900_000 }, "part")).toBe("no");
  });

  it("a per-unit line is the amount each times the units (1 when none given)", () => {
    expect(composeRecurring(COMPANIES, undefined, { low: 0, point: 0, high: 0 }).monthly).toEqual({ low: 900, point: 900, high: 900 });
  });
});

describe("splitByLargestRemainder", () => {
  it("is whole, in proportion, and adds up exactly", () => {
    const parts = splitByLargestRemainder(100, [1, 1, 1]);
    expect(parts).toEqual([34, 33, 33]);
    expect(splitByLargestRemainder(1_000, [600_000, 300_000, 100_000])).toEqual([600, 300, 100]);
    const odd = splitByLargestRemainder(12_345, [7, 13, 29, 51]);
    expect(odd.reduce((a, b) => a + b, 0)).toBe(12_345);
    expect(splitByLargestRemainder(-10, [1, 1, 1])).toEqual([-4, -3, -3]);
    expect(splitByLargestRemainder(7, [0, 0])).toEqual([4, 3]);
  });

  it("stays exact past 2^53 products (an amount times a weight)", () => {
    const parts = splitByLargestRemainder(9_000_000_007, [3_000_000_001, 3_000_000_001, 3_000_000_001]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(9_000_000_007);
  });
});

describe("foldHiddenAdjustments", () => {
  const line = (low: number, point: number, high: number, extra: Partial<FoldableLine> = {}): FoldableLine & { name: string } => ({
    low,
    point,
    high,
    kind: "item",
    stage: "feature",
    shownToCustomer: true,
    name: "",
    ...extra,
  });

  it("spreads a hidden modifier over the feature lines, every end, keeping every total exact", () => {
    const lines = [
      { ...line(36_000, 60_000, 84_000), name: "a" },
      { ...line(36_000, 60_000, 84_000), name: "b" },
      { ...line(0, 1, 1, { kind: "modifier", stage: null, shownToCustomer: false }), low: 24_001, point: 36_001, high: 48_001, name: "hidden" },
      { ...line(144_000, 288_000, 432_000, { stage: "base" }), name: "base" },
    ];
    const folded = foldHiddenAdjustments(lines);
    expect(folded.map((l) => l.name)).toEqual(["a", "b", "base"]);
    for (const end of ["low", "point", "high"] as const) {
      expect(folded.reduce((sum, l) => sum + l[end], 0)).toBe(lines.reduce((sum, l) => sum + l[end], 0));
    }
    expect(folded[0]).toMatchObject({ low: 48_001, point: 78_001, high: 108_001 });
    expect(folded[1]).toMatchObject({ low: 48_000, point: 78_000, high: 108_000 });
    expect(folded[2]).toMatchObject({ low: 144_000, point: 288_000, high: 432_000 });
  });

  it("leaves a shown modifier and the minimum where they are", () => {
    const lines = [line(100, 100, 100), line(10, 10, 10, { kind: "modifier", stage: null }), line(5, 0, 0, { kind: "minimum", stage: null })];
    expect(foldHiddenAdjustments(lines)).toEqual(lines);
  });

  it("with no feature line, a hidden adjustment stays (there is nothing to carry it)", () => {
    const lines = [line(100, 100, 100, { stage: "addon" }), line(10, 10, 10, { kind: "modifier", stage: null, shownToCustomer: false })];
    expect(foldHiddenAdjustments(lines)).toEqual(lines);
  });
});

describe("isStarter", () => {
  const rule = { tierKeys: ["stock"], allowsModifiers: false };
  const install = { stage: "feature" as const, tierKey: "stock", extras: false, aboveFree: false };
  const baseLine = { stage: "base" as const, tierKey: "base", extras: false, aboveFree: false };

  it("every feature on a starter tier, nothing beyond it, no modifiers", () => {
    expect(isStarter([install, install, baseLine], [], rule)).toBe(true);
  });
  it("is not: another tier, an extra, a count above what's included, a modifier, no feature, another recipe's line", () => {
    expect(isStarter([{ ...install, tierKey: "tailored" }, baseLine], [], rule)).toBe(false);
    expect(isStarter([{ ...install, extras: true }], [], rule)).toBe(false);
    expect(isStarter([install, { stage: "addon", tierKey: null, extras: false, aboveFree: true }], [], rule)).toBe(false);
    expect(isStarter([install], [{ id: "styling" }], rule)).toBe(false);
    expect(isStarter([install], [{ id: "styling" }], { ...rule, allowsModifiers: true })).toBe(true);
    expect(isStarter([baseLine], [], rule)).toBe(false);
    expect(isStarter([install, { stage: null, tierKey: null, extras: false, aboveFree: false }], [], rule)).toBe(false);
    expect(isStarter([install], [], null)).toBe(false);
  });
});
