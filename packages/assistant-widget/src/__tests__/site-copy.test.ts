import { describe, expect, it } from "vitest";
import { DEFAULT_SITE_COPY, describeWait, siteCopy } from "../site/copy.js";

/**
 * A wait in a visitor's words: seconds only under a minute, then about so
 * many minutes or hours, and "tomorrow" from a day on (the route's daily cap
 * answers with a Retry-After of up to a day).
 */
describe("describeWait", () => {
  it("counts seconds under a minute", () => {
    expect(describeWait(1)).toBe("in 1 second");
    expect(describeWait(0.4)).toBe("in 1 second");
    expect(describeWait(45)).toBe("in 45 seconds");
    expect(describeWait(59)).toBe("in 59 seconds");
  });

  it("rounds to minutes under an hour", () => {
    expect(describeWait(60)).toBe("in about 1 minute");
    expect(describeWait(89)).toBe("in about 1 minute");
    expect(describeWait(170)).toBe("in about 3 minutes");
    expect(describeWait(1800)).toBe("in about 30 minutes");
  });

  it("rounds to hours under a day", () => {
    expect(describeWait(3570)).toBe("in about 1 hour");
    expect(describeWait(7200)).toBe("in about 2 hours");
    expect(describeWait(43200)).toBe("in about 12 hours");
    expect(describeWait(84000)).toBe("in about 23 hours");
  });

  it("says tomorrow from a day on", () => {
    expect(describeWait(86400)).toBe("tomorrow");
    expect(describeWait(90000)).toBe("tomorrow");
  });

  it("is what the default copy says, with a sentence for when the wait is over", () => {
    expect(DEFAULT_SITE_COPY.retryIn(43200)).toBe("You can try again in about 12 hours.");
    expect(DEFAULT_SITE_COPY.retryIn(86400)).toBe("You can try again tomorrow.");
    expect(DEFAULT_SITE_COPY.retryNow).toBe("You can try again now.");
    expect(siteCopy({ retryNow: "Go ahead." }).retryNow).toBe("Go ahead.");
    expect(JSON.stringify(DEFAULT_SITE_COPY)).not.toMatch(/permission/i);
  });
});
