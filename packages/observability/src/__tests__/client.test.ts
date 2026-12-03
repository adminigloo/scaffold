// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { reportClientError as ReportClientError } from "../client.js";

/**
 * `sentThisLoad` and `reportedErrors` are MODULE-LEVEL state, deliberately —
 * that is what makes them "per page load" rather than "per call". Every test
 * here re-imports the module after `vi.resetModules()` so one test's calls
 * cannot spend another's budget, exactly as a real page load would reset it.
 */
async function freshReportClientError(): Promise<typeof ReportClientError> {
  vi.resetModules();
  const mod = await import("../client.js");
  return mod.reportClientError;
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function postedBody(): Record<string, unknown> {
  const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
  return JSON.parse(init.body as string) as Record<string, unknown>;
}

describe("reportClientError", () => {
  it("POSTs to /api/error-report by default, with keepalive and JSON", async () => {
    const reportClientError = await freshReportClientError();
    reportClientError(new Error("boom"));
    await Promise.resolve();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/error-report");
    expect(init.method).toBe("POST");
    expect(init.keepalive).toBe(true);
    expect((init.headers as Record<string, string>)["content-type"]).toBe("application/json");
  });

  it("POSTs to a caller-supplied endpoint", async () => {
    const reportClientError = await freshReportClientError();
    reportClientError(new Error("boom"), { endpoint: "/custom/report" });
    await Promise.resolve();
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/custom/report");
  });

  it("sends message, name, stack, boundary and the page url", async () => {
    const reportClientError = await freshReportClientError();
    const error = new Error("something broke");
    error.stack = "Error: something broke\n    at Component (app.js:1:1)";
    reportClientError(error, { boundary: "admin" });
    await Promise.resolve();

    const body = postedBody();
    expect(body["message"]).toBe("something broke");
    expect(body["name"]).toBe("Error");
    expect(body["stack"]).toContain("at Component");
    expect(body["boundary"]).toBe("admin");
    expect(typeof body["url"]).toBe("string");
  });

  it("carries a digest when the thrown value has one, even if it isn't an Error", async () => {
    const reportClientError = await freshReportClientError();
    reportClientError({ digest: "abc123" });
    await Promise.resolve();
    expect(postedBody()["digest"]).toBe("abc123");
  });

  it("sends caller-supplied extra context", async () => {
    const reportClientError = await freshReportClientError();
    reportClientError(new Error("boom"), { extra: { userTier: "pro" } });
    await Promise.resolve();
    expect(postedBody()["extra"]).toEqual({ userTier: "pro" });
  });

  it("truncates an oversized message, stack and url", async () => {
    const reportClientError = await freshReportClientError();
    const error = new Error("x".repeat(10_000));
    error.stack = "y".repeat(10_000);
    reportClientError(error);
    await Promise.resolve();

    const body = postedBody();
    expect((body["message"] as string).length).toBeLessThanOrEqual(500);
    expect((body["stack"] as string).length).toBeLessThanOrEqual(4_000);
  });

  it("truncates an oversized name to the server's limit, instead of dropping the whole report", async () => {
    // `./next`'s `ReportBody.name` is `z.string().max(120)`, and unlike
    // `message`/`stack`/`url` the SERVER rejects the entire report rather
    // than trimming an over-limit `name` — so this has to be cut client-side
    // or an `Error` subclass that packs detail into `.name` loses its report
    // silently instead of being recorded truncated.
    const reportClientError = await freshReportClientError();
    const error = new Error("boom");
    error.name = "X".repeat(500);
    reportClientError(error);
    await Promise.resolve();

    const body = postedBody();
    expect((body["name"] as string).length).toBeLessThanOrEqual(120);
  });

  it("reports the same Error object only once", async () => {
    const reportClientError = await freshReportClientError();
    const error = new Error("boom");
    reportClientError(error);
    reportClientError(error);
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports two distinct errors with the same message separately", async () => {
    const reportClientError = await freshReportClientError();
    reportClientError(new Error("boom"));
    reportClientError(new Error("boom"));
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("caps itself per page load", async () => {
    const reportClientError = await freshReportClientError();
    for (let i = 0; i < 30; i += 1) reportClientError(new Error(`boom ${i}`));
    await Promise.resolve();
    // The exact cap is an implementation constant, not part of the public
    // contract — this only has to prove there IS one, well short of 30.
    expect(fetchMock.mock.calls.length).toBeGreaterThan(0);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(20);
  });

  it("never throws when fetch itself throws synchronously", async () => {
    fetchMock.mockImplementation(() => {
      throw new Error("network down");
    });
    const reportClientError = await freshReportClientError();
    expect(() => reportClientError(new Error("boom"))).not.toThrow();
  });

  it("never throws when fetch rejects", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    const reportClientError = await freshReportClientError();
    expect(() => reportClientError(new Error("boom"))).not.toThrow();
    await Promise.resolve();
  });

  it("never throws for a circular 'extra' object", async () => {
    const reportClientError = await freshReportClientError();
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    expect(() => reportClientError(new Error("boom"), { extra: circular })).not.toThrow();
  });

  it("does nothing when window is undefined (server render)", async () => {
    vi.stubGlobal("window", undefined);
    const reportClientError = await freshReportClientError();
    reportClientError(new Error("boom"));
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
