import { describe, expect, it } from "vitest";
import { GSC_WINDOW_DAYS, gscComparisonRanges } from "./window.js";

function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

describe("gscComparisonRanges", () => {
  it("ends the current window yesterday (UTC) and spans 28 days", () => {
    const { currentFrom, currentTo } = gscComparisonRanges(new Date("2026-12-03T05:00:00Z"));
    expect(iso(currentTo)).toBe("2026-12-02");
    expect(iso(currentFrom)).toBe("2026-11-05");
    expect((currentTo.getTime() - currentFrom.getTime()) / (24 * 60 * 60 * 1000)).toBe(GSC_WINDOW_DAYS - 1);
  });

  it("the previous window ends the day before the current window starts, same length", () => {
    const { currentFrom, previousFrom, previousTo } = gscComparisonRanges(new Date("2026-12-03T05:00:00Z"));
    expect(iso(previousTo)).toBe("2026-11-04");
    expect(iso(previousFrom)).toBe("2026-10-08");
    expect(previousTo.getTime()).toBe(currentFrom.getTime() - 24 * 60 * 60 * 1000);
    expect((previousTo.getTime() - previousFrom.getTime()) / (24 * 60 * 60 * 1000)).toBe(GSC_WINDOW_DAYS - 1);
  });

  it("defaults to the current time", () => {
    const ranges = gscComparisonRanges();
    expect(ranges.currentTo.getTime()).toBeLessThan(Date.now());
  });
});
