// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { firstError, formatConsoleArguments, interceptConsoleErrors, previewValue } from "../consoleCapture.js";

/**
 * console.error capture, rebuilt for 0.6.0: the page's own log line always
 * goes out first and unchanged, the recorded copy reads the way devtools
 * prints it, and recording can never loop or break logging.
 */

const original = console.error;
afterEach(() => {
  console.error = original;
});

describe("formatConsoleArguments", () => {
  it("applies a format string's directives the way devtools does", () => {
    expect(
      formatConsoleArguments([
        "Warning: Each child in a list should have a unique %s prop.%s See https://react.dev/link/warning-keys",
        '"key"',
        "\n\nCheck the render method of `Table`.",
      ]),
    ).toBe('Warning: Each child in a list should have a unique "key" prop.\n\nCheck the render method of `Table`. See https://react.dev/link/warning-keys');
    expect(formatConsoleArguments(["%d rows failed of %i (%f%%)", "3", 12.9, "25.5"])).toBe("3 rows failed of 12 (25.5%)");
  });

  it("drops %c styling and keeps the words", () => {
    expect(formatConsoleArguments(["%c[api]%c request failed", "color: red", "color: inherit", 500])).toBe("[api] request failed 500");
  });

  it("previews objects briefly, names cycles, and describes errors and elements", () => {
    const state: Record<string, unknown> = { user: { id: 7, name: "Ada" }, rows: [1, 2, 3] };
    state.self = state;
    expect(formatConsoleArguments(["Save failed", state])).toBe('Save failed {user: {id: 7, name: "Ada"}, rows: [1, 2, 3], self: [Circular]}');
    expect(formatConsoleArguments([new TypeError("x is undefined")])).toBe("TypeError: x is undefined");
    const button = document.createElement("button");
    button.id = "export";
    button.className = "btn primary";
    expect(formatConsoleArguments(["clicked", button])).toBe("clicked <button#export.btn.primary>");
  });

  it("never serializes a huge object whole", () => {
    const huge = { rows: Array.from({ length: 100_000 }, (_, i) => ({ i, data: "x".repeat(50) })) };
    const line = formatConsoleArguments(["dump", huge]);
    expect(line.length).toBeLessThan(400);
    expect(line).toContain("… 99992 more");
  });

  it("previews odd values without throwing", () => {
    const throwing = Object.defineProperty({}, "boom", {
      enumerable: true,
      get() {
        throw new Error("no");
      },
    });
    expect(previewValue(throwing)).toBe("{boom: [unreadable]}");
    expect(previewValue(Object.create(null))).toBe("{}");
    expect(previewValue(10n)).toBe("10n");
    expect(previewValue(Symbol("s"))).toBe("Symbol(s)");
    expect(previewValue(function load() {})).toBe("[function load]");
    expect(formatConsoleArguments([])).toBe("");
  });

  it("finds the first Error among the arguments, for its stack", () => {
    const error = new Error("boom");
    expect(firstError(["context", error, new Error("later")])).toBe(error);
    expect(firstError(["no error here"])).toBeUndefined();
  });
});

describe("interceptConsoleErrors", () => {
  it("logs first, unchanged, then records a readable copy with the stack", () => {
    const calls: unknown[][] = [];
    console.error = (...args: unknown[]) => void calls.push(args);
    const recorded: Array<{ message: string; stack?: string }> = [];
    const stop = interceptConsoleErrors((entry) => recorded.push(entry));
    const error = new Error("boom");
    console.error("Upload failed:", error);
    expect(calls).toEqual([["Upload failed:", error]]);
    expect(recorded).toEqual([{ message: "Upload failed: Error: boom", stack: error.stack }]);
    stop();
  });

  it("a console.error made while recording is logged, not recorded again (no loop)", () => {
    const calls: unknown[][] = [];
    console.error = (...args: unknown[]) => void calls.push(args);
    let recordCount = 0;
    const stop = interceptConsoleErrors(() => {
      recordCount += 1;
      console.error("from inside the recorder");
    });
    console.error("page error");
    expect(recordCount).toBe(1);
    expect(calls.map((args) => args[0])).toEqual(["page error", "from inside the recorder"]);
    stop();
  });

  it("a recorder that throws never breaks the page's logging", () => {
    const logged = vi.fn();
    console.error = logged;
    const stop = interceptConsoleErrors(() => {
      throw new Error("recorder broke");
    });
    expect(() => console.error("still logged")).not.toThrow();
    expect(logged).toHaveBeenCalledWith("still logged");
    stop();
  });

  it("undo restores the previous console.error, but never unwraps someone who wrapped it since", () => {
    const base = vi.fn();
    console.error = base;
    const stop = interceptConsoleErrors(() => undefined);
    expect(console.error).not.toBe(base);
    stop();
    expect(console.error).toBe(base);

    const stopAgain = interceptConsoleErrors(() => undefined);
    const laterWrapper = vi.fn();
    console.error = laterWrapper;
    stopAgain();
    expect(console.error).toBe(laterWrapper);
  });
});
