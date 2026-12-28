import { describe, expect, it } from "vitest";
import { clip, firstLines, parseBrowserInfo, parseOSInfo, RingBuffer, wellFormed, withoutRequestDetails } from "../recorder.js";

describe("withoutRequestDetails — tRPC's logged request, by name only (0.6.0)", () => {
  it("in every format a browser sends: the raw css line, directives applied, and colours off", () => {
    const raw = '%c << mutation #12 %cbudget.saveLine%c %O background-color: #904dfc; {"input":{"amount":125000}}';
    expect(withoutRequestDetails(raw)).toBe("<< mutation budget.saveLine (request details left out)");
    expect(withoutRequestDetails("<< mutation #12 budget.saveLine {input: {amount: 125000}}")).toBe(
      "<< mutation budget.saveLine (request details left out)",
    );
    expect(withoutRequestDetails('<< query #4 cashFlow.statement {"input":{}}')).toBe("<< query cashFlow.statement (request details left out)");
    expect(withoutRequestDetails("%c >> subscription #2 %cchat.on-message%c %O")).toBe(">> subscription chat.on-message (request details left out)");
  });

  it("leaves every other message alone", () => {
    for (const message of ["Chart failed to draw", "<< not a request", "%c styled text", ""]) expect(withoutRequestDetails(message)).toBe(message);
  });
});

describe("RingBuffer", () => {
  it("keeps the newest entries once past capacity, in order", () => {
    const buffer = new RingBuffer<number>(3);
    [1, 2, 3, 4, 5].forEach((n) => buffer.push(n));
    expect(buffer.toArray()).toEqual([3, 4, 5]);
  });

  it("returns entries in insertion order below capacity", () => {
    const buffer = new RingBuffer<string>(5);
    buffer.push("a");
    buffer.push("b");
    expect(buffer.toArray()).toEqual(["a", "b"]);
  });

  it("clears completely", () => {
    const buffer = new RingBuffer<number>(2);
    buffer.push(1);
    buffer.clear();
    expect(buffer.toArray()).toEqual([]);
  });
});

describe("wellFormed — repairing a surrogate pair a slice split in half", () => {
  it("leaves ordinary text, including a complete emoji, untouched", () => {
    expect(wellFormed("plain text")).toBe("plain text");
    expect(wellFormed("rocket 🚀 ship")).toBe("rocket 🚀 ship");
  });

  it("replaces a lone leading surrogate (the half left behind by a slice mid-emoji)", () => {
    const brokenInHalf = "ship 🚀".slice(0, 6); // cuts the rocket emoji's surrogate pair in two
    expect(brokenInHalf.length).toBe(6);
    expect(wellFormed(brokenInHalf)).toBe("ship �");
  });

  it("replaces a lone trailing surrogate the same way", () => {
    const loneTrailing = "🚀".slice(1); // just the low surrogate, the high half dropped
    expect(wellFormed(loneTrailing)).toBe("�");
    // And with text after it: only the lone half is replaced.
    expect(wellFormed("\uDE80 ship")).toBe("� ship");
  });
});

describe("wellFormed — the NUL character (Postgres refuses it in JSON and text)", () => {
  const NUL = String.fromCharCode(0);
  const REPLACEMENT = String.fromCharCode(0xfffd);

  it("replaces every NUL with the replacement character, directly and through clip", () => {
    expect(wellFormed(`bad byte ${NUL} here ${NUL}`)).toBe(`bad byte ${REPLACEMENT} here ${REPLACEMENT}`);
    expect(clip(`<td>a${NUL}b</td>`, 500)).toBe(`<td>a${REPLACEMENT}b</td>`);
    expect(clip(NUL.repeat(20), 10)).toBe(REPLACEMENT.repeat(10));
  });
});

describe("clip — cuts to a length limit, and never leaves a broken surrogate behind", () => {
  it("returns short text unchanged", () => {
    expect(clip("short", 2000)).toBe("short");
  });

  it("cuts text longer than max down to exactly max characters", () => {
    const long = "a".repeat(3000);
    const result = clip(long, 2000);
    expect(result.length).toBe(2000);
    expect(result).toBe("a".repeat(2000));
  });

  it("repairs a surrogate pair the cut itself split — the actual bug this guards", () => {
    // Built so the cut lands exactly inside the emoji's two-code-unit pair.
    const long = "x".repeat(1999) + "🚀" + "y".repeat(100);
    const result = clip(long, 2000);
    expect(result.length).toBe(2000);
    // The rocket's high surrogate survived the cut; its low half did not —
    // a plain slice() would leave that lone high surrogate dangling.
    expect(result.endsWith("�")).toBe(true);
    expect(result).not.toContain("🚀");
    // The repaired string must itself be well-formed (no lone surrogate left).
    expect(result).toBe(wellFormed(result));
  });

  it("a report-sized console.error dump never exceeds the limit a strict schema enforces", () => {
    const huge = "x".repeat(50_000);
    const clipped = clip(huge, 2000);
    expect(clipped.length).toBeLessThanOrEqual(2000);
  });
});

describe("firstLines — a stack's top frames, whole lines only", () => {
  const frames = (n: number) =>
    ["Error: boom", ...Array.from({ length: n }, (_, i) => `    at step${i} (https://app.test/chunk-${i}.js:${i + 1}:9)`)].join("\n");

  it("keeps whole lines from the top of a 5,000-character stack, within the limit", () => {
    const stack = frames(120);
    expect(stack.length).toBeGreaterThan(5000);
    const kept = firstLines(stack, 1000);
    expect(kept.length).toBeLessThanOrEqual(1000);
    expect(stack.startsWith(kept)).toBe(true);
    expect(stack.charAt(kept.length)).toBe("\n");
    expect(kept.split("\n")[0]).toBe("Error: boom");
  });

  it("returns a short stack as it is, and cuts a single over-long line", () => {
    expect(firstLines(frames(2), 1000)).toBe(frames(2));
    expect(firstLines("z".repeat(3000), 1000)).toHaveLength(1000);
  });
});

describe("user agent parsing", () => {
  const chromeOnWindows =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
  const edgeOnWindows = chromeOnWindows + " Edg/120.0";
  const safariOnMac =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

  it("tells Edge apart from Chrome (both carry 'Chrome')", () => {
    expect(parseBrowserInfo(chromeOnWindows)).toBe("Chrome");
    expect(parseBrowserInfo(edgeOnWindows)).toBe("Edge");
  });

  it("reads OS names", () => {
    expect(parseOSInfo(chromeOnWindows)).toBe("Windows");
    expect(parseOSInfo(safariOnMac)).toBe("macOS");
  });
});
