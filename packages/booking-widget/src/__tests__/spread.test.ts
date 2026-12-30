import { describe, expect, it } from "vitest";
import { spreadOverDays } from "../time.js";
import { SPREAD_CASES } from "./spread-cases.js";

/**
 * spreadOverDays, the browser's copy: the shared cases (the server's copy in
 * @adminigloo/booking runs the very same ones), and what it hands back.
 */
describe("spreadOverDays", () => {
  it.each(SPREAD_CASES)("$name", ({ slots, zone, count, expected }) => {
    expect(spreadOverDays(slots, { zone, count }).map((slot) => slot.start)).toEqual(expected);
  });

  it("hands back each start with its own end, as fresh objects", () => {
    const slots = [{ start: "2026-12-01T16:00:00.000Z", end: "2026-12-01T16:45:00.000Z" }];
    const out = spreadOverDays(slots, { zone: "America/Denver", count: 3 });
    expect(out).toEqual([{ start: "2026-12-01T16:00:00.000Z", end: "2026-12-01T16:45:00.000Z" }]);
    expect(out[0]).not.toBe(slots[0]);
  });

  it("never throws on a count that isn't a number", () => {
    expect(spreadOverDays(SPREAD_CASES[0]!.slots, { zone: "America/Denver", count: Number.NaN })).toEqual([]);
    expect(spreadOverDays(SPREAD_CASES[0]!.slots, { zone: "", count: 2.7 })).toHaveLength(2);
  });
});
