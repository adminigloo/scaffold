import { describe, expect, it } from "vitest";
import { clip, firstLines, parseBrowserInfo, parseOSInfo, RingBuffer, wellFormed, withoutRequestDetails } from "../recorder.js";

describe("withoutRequestDetails — tRPC's logged request, by name only (0.7.0)", () => {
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

describe("wellFormed — repairing a surrogate pair a slice split (ask-lou cb11e5b6)", () => {
  it("leaves ordinary text, including a whole emoji, untouched", () => {
    expect(wellFormed("plain text")).toBe("plain text");
    expect(wellFormed("rocket 🚀 ship")).toBe("rocket 🚀 ship");
  });

  it("replaces a lone leading (high) surrogate with the replacement character", () => {
    const broken = "rocket \uD83D"; // half of 🚀, the other half sliced off
    expect(wellFormed(broken)).toBe("rocket �");
  });

  it("replaces a lone trailing (low) surrogate with the replacement character", () => {
    const broken = "\uDE80 ship"; // the other half of the same pair
    expect(wellFormed(broken)).toBe("� ship");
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

describe("clip — cut to a length limit, then repair the cut", () => {
  it("returns the text unchanged when it is already within the limit", () => {
    expect(clip("short", 100)).toBe("short");
  });

  it("cuts to exactly `max` characters when the text is longer", () => {
    expect(clip("a".repeat(50), 10)).toBe("a".repeat(10));
    expect(clip("a".repeat(50), 10).length).toBe(10);
  });

  it("repairs a surrogate pair the cut itself split, instead of emitting a broken character", () => {
    const text = `${"x".repeat(9)}🚀${"y".repeat(9)}`; // emoji straddles index 9/10
    const cut = clip(text, 10); // slice(0, 10) lands inside the pair
    expect(cut).toHaveLength(10);
    expect(cut.endsWith("�")).toBe(true);
    // The repaired string must itself be well-formed (no lone surrogate left).
    expect(cut).toBe(wellFormed(cut));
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
