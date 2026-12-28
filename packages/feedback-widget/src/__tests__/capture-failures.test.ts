// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CAPTURE_FAILURE_MAX_DURATION_MS,
  CAPTURE_FAILURE_PATHNAME_MAX,
  captureFailureReport,
  reportableErrorName,
} from "../captureFailures.js";
import { FeedbackTransport } from "../transport.js";
import { CaptureAbortedError } from "../screenshot.js";

/**
 * 0.6.0 (ported from a sibling app's fix): a screenshot that fails, times out or comes
 * back empty is reported to the platform, with only which picture, why, the
 * page's path, how long it ran and the error's class name; fire and forget.
 */

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("reportableErrorName", () => {
  it("is the error's class name, never its message", () => {
    expect(reportableErrorName(new TypeError("Cannot read 'Payroll for Smith'"))).toBe("TypeError");
    expect(reportableErrorName(new CaptureAbortedError())).toBe("CaptureAbortedError");
    expect(reportableErrorName(new DOMException("The canvas has been tainted", "SecurityError"))).toBe("SecurityError");
  });

  it("keeps only letters, digits, _, $ and dots, at most 60", () => {
    const odd = new Error("x");
    odd.name = "Bad Name <img src=x>";
    expect(reportableErrorName(odd)).toBe("BadNameimgsrcx");
    odd.name = "N".repeat(80);
    expect(reportableErrorName(odd)).toHaveLength(60);
    odd.name = "!!!";
    expect(reportableErrorName(odd)).toBeUndefined();
  });

  it("is nothing for what isn't an Error: a thrown string could say anything", () => {
    expect(reportableErrorName("Payroll for Smith")).toBeUndefined();
    expect(reportableErrorName({ name: "Payroll" })).toBeUndefined();
    expect(reportableErrorName(undefined)).toBeUndefined();
  });
});

describe("captureFailureReport", () => {
  it("names the picture, the reason, the page's path, how long and the error's class", () => {
    window.history.replaceState(null, "", "/app/169/reports?tab=2#row");
    expect(captureFailureReport({ picture: "screen", reason: "error", startedAt: 1000, now: 4210, error: new TypeError("boom") })).toEqual({
      picture: "screen",
      reason: "error",
      pathname: "/app/169/reports",
      durationMs: 3210,
      errorName: "TypeError",
    });
  });

  it("running past the limit has no error to name", () => {
    expect(captureFailureReport({ picture: "screen", reason: "slow", startedAt: 0, now: 12_000, error: new CaptureAbortedError(), pathname: "/" })).toEqual({
      picture: "screen",
      reason: "slow",
      pathname: "/",
      durationMs: 12_000,
    });
  });

  it("takes a name of its own for a failure with no error (a picture that came back empty)", () => {
    expect(captureFailureReport({ picture: "page", reason: "error", startedAt: 0, now: 5, errorName: "EmptyScreenshot", pathname: "/" }).errorName).toBe(
      "EmptyScreenshot",
    );
  });

  it("stays inside what the platform takes: path 500, duration 0 to 10 minutes", () => {
    const report = captureFailureReport({ picture: "page", reason: "error", startedAt: 0, now: 60 * 60_000, pathname: "/" + "a".repeat(900) });
    expect(report.pathname).toHaveLength(CAPTURE_FAILURE_PATHNAME_MAX);
    expect(report.durationMs).toBe(CAPTURE_FAILURE_MAX_DURATION_MS);
    expect(captureFailureReport({ picture: "page", reason: "error", startedAt: 100, now: 50, pathname: "/" }).durationMs).toBe(0);
  });
});

describe("FeedbackTransport.reportCaptureFailure", () => {
  const REPORT = { picture: "screen" as const, reason: "error" as const, pathname: "/reports", durationMs: 40, errorName: "TypeError" };

  it("posts the report alone, with the website key, as keepalive", () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(new Response(null, { status: 204 }));
    });
    new FeedbackTransport("https://platform.test/api/igloo/", "aik_abc").reportCaptureFailure(REPORT);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://platform.test/api/igloo/v1/capture-failure");
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.init.keepalive).toBe(true);
    expect((calls[0]!.init.headers as Record<string, string>)["x-adminigloo-key"]).toBe("aik_abc");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(REPORT);
  });

  it("never throws and never leaves a rejection behind: no fetch, a fetch that throws, one that fails", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (event: PromiseRejectionEvent) => unhandled.push(event.reason);
    window.addEventListener("unhandledrejection", onUnhandled);
    try {
      const transport = new FeedbackTransport("/api/igloo");
      vi.stubGlobal("fetch", undefined);
      expect(() => transport.reportCaptureFailure(REPORT)).not.toThrow();
      vi.stubGlobal("fetch", () => {
        throw new TypeError("keepalive not supported");
      });
      expect(() => transport.reportCaptureFailure(REPORT)).not.toThrow();
      vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
      expect(() => transport.reportCaptureFailure(REPORT)).not.toThrow();
      vi.stubGlobal("fetch", () => undefined);
      expect(() => transport.reportCaptureFailure(REPORT)).not.toThrow();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).toEqual([]);
    } finally {
      window.removeEventListener("unhandledrejection", onUnhandled);
    }
  });

  it("sends it again without keepalive when the browser refuses a keepalive request (a cross-site preflight)", async () => {
    const calls: RequestInit[] = [];
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
      calls.push(init);
      return init.keepalive ? Promise.reject(new TypeError("Preflight for a keepalive request is not supported")) : Promise.resolve(new Response(null, { status: 204 }));
    });
    new FeedbackTransport("https://platform.test/api/igloo", "aik_abc").reportCaptureFailure(REPORT);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.map((init) => init.keepalive ?? false)).toEqual([true, false]);
    expect(JSON.parse(String(calls[1]!.body))).toEqual(REPORT);
    expect((calls[1]!.headers as Record<string, string>)["x-adminigloo-key"]).toBe("aik_abc");
  });

  it("returns at once, not a promise: nothing can wait on it", () => {
    vi.stubGlobal("fetch", () => new Promise(() => undefined));
    const returned: unknown = new FeedbackTransport("/api/igloo").reportCaptureFailure(REPORT);
    expect(returned).toBeUndefined();
  });
});
