import { describe, expect, it, vi } from "vitest";
import { createErrorReportHandler, createOnRequestError } from "../next.js";
import type { ErrorReport, ErrorReporter } from "../reporter.js";

function fakeReporter(): { reporter: ErrorReporter; reports: ErrorReport[] } {
  const reports: ErrorReport[] = [];
  return {
    reports,
    reporter: {
      report: async (input) => {
        reports.push(input);
      },
    },
  };
}

function postRequest(body: unknown, init: Partial<{ origin: string; host: string; headers: Record<string, string> }> = {}): Request {
  const origin = init.origin ?? "https://example.test";
  const host = init.host ?? "example.test";
  return new Request("https://example.test/api/error-report", {
    method: "POST",
    headers: { origin, host, "content-type": "application/json", ...init.headers },
    body: JSON.stringify(body),
  });
}

describe("createErrorReportHandler", () => {
  it("accepts a same-origin report and answers 204", async () => {
    const { reporter, reports } = fakeReporter();
    const handle = createErrorReportHandler({ reporter });

    const response = await handle(postRequest({ message: "boom", boundary: "site" }));

    expect(response.status).toBe(204);
    expect(reports).toHaveLength(1);
    expect(reports[0]?.source).toBe("browser");
  });

  it("refuses a cross-origin POST with a bare 403, and never calls the reporter", async () => {
    const { reporter, reports } = fakeReporter();
    const handle = createErrorReportHandler({ reporter });

    const response = await handle(postRequest({ message: "boom" }, { origin: "https://evil.test" }));

    expect(response.status).toBe(403);
    expect(await response.text()).toBe("");
    expect(reports).toHaveLength(0);
  });

  it("sameOriginOnly: false admits a cross-origin POST", async () => {
    const { reporter } = fakeReporter();
    const handle = createErrorReportHandler({ reporter, sameOriginOnly: false });

    const response = await handle(postRequest({ message: "boom" }, { origin: "https://evil.test" }));

    expect(response.status).toBe(204);
  });

  it("asks `allow`, and refuses with 429 when it says no", async () => {
    const { reporter, reports } = fakeReporter();
    const allow = vi.fn().mockResolvedValue(false);
    const handle = createErrorReportHandler({ reporter, allow });

    const response = await handle(postRequest({ message: "boom" }));

    expect(allow).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(429);
    expect(reports).toHaveLength(0);
  });

  it("fails closed when `allow` itself throws", async () => {
    const { reporter, reports } = fakeReporter();
    const handle = createErrorReportHandler({
      reporter,
      allow: () => {
        throw new Error("rate limiter is down");
      },
    });

    const response = await handle(postRequest({ message: "boom" }));

    expect(response.status).toBe(429);
    expect(reports).toHaveLength(0);
  });

  it("lets a true `allow` through", async () => {
    const { reporter } = fakeReporter();
    const handle = createErrorReportHandler({ reporter, allow: () => true });
    const response = await handle(postRequest({ message: "boom" }));
    expect(response.status).toBe(204);
  });

  it("rejects an oversized body by Content-Length before reading it", async () => {
    const { reporter, reports } = fakeReporter();
    const handle = createErrorReportHandler({ reporter, maxBodyBytes: 10 });
    const request = postRequest({ message: "this body is much longer than ten bytes" });
    request.headers.set("content-length", "500");

    const response = await handle(request);

    expect(response.status).toBe(413);
    expect(reports).toHaveLength(0);
  });

  it("rejects an oversized body measured by its actual bytes, with no Content-Length header", async () => {
    const { reporter } = fakeReporter();
    const handle = createErrorReportHandler({ reporter, maxBodyBytes: 10 });
    const request = new Request("https://example.test/api/error-report", {
      method: "POST",
      headers: { origin: "https://example.test", host: "example.test" },
      body: JSON.stringify({ message: "this body is much longer than ten bytes" }),
    });
    request.headers.delete("content-length");

    const response = await handle(request);
    expect(response.status).toBe(413);
  });

  it("rejects a streamed body that lies about Content-Length, without reading past the cap", async () => {
    // The cheap `Content-Length` check only refuses a caller honest enough to
    // declare a length over the cap; a caller using chunked transfer (or
    // simply lying downward, as here) has to be caught by the actual read —
    // and caught WHILE reading, not after the whole body is already buffered.
    const { reporter, reports } = fakeReporter();
    const handle = createErrorReportHandler({ reporter, maxBodyBytes: 20 });

    let chunksProduced = 0;
    const totalChunks = 50;
    const chunk = new TextEncoder().encode("x".repeat(10)); // 10 bytes * 50 = 500 bytes, well over the 20-byte cap.
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (chunksProduced >= totalChunks) {
          controller.close();
          return;
        }
        chunksProduced += 1;
        controller.enqueue(chunk);
      },
    });

    const request = new Request("https://example.test/api/error-report", {
      method: "POST",
      headers: { origin: "https://example.test", host: "example.test", "content-length": "5" },
      body: stream,
      // Required by the fetch spec whenever a `Request` body is a stream.
      duplex: "half",
    } as RequestInit);

    const response = await handle(request);

    expect(response.status).toBe(413);
    expect(reports).toHaveLength(0);
    // The cap trips a few chunks in — well before the stream would otherwise
    // finish producing all 50 — proving the read stopped early instead of
    // draining the whole body first.
    expect(chunksProduced).toBeLessThan(totalChunks);
  });

  it("answers 400 for a body that isn't JSON", async () => {
    const { reporter } = fakeReporter();
    const handle = createErrorReportHandler({ reporter });
    const request = new Request("https://example.test/api/error-report", {
      method: "POST",
      headers: { origin: "https://example.test", host: "example.test" },
      body: "not json at all {",
    });

    expect((await handle(request)).status).toBe(400);
  });

  it("answers 400 for a body the schema refuses", async () => {
    const { reporter } = fakeReporter();
    const handle = createErrorReportHandler({ reporter });
    const response = await handle(postRequest({ message: "x".repeat(5_000) }));
    expect(response.status).toBe(400);
  });

  it("accepts an empty body — every field is optional", async () => {
    const { reporter, reports } = fakeReporter();
    const handle = createErrorReportHandler({ reporter });
    const response = await handle(postRequest({}));
    expect(response.status).toBe(204);
    expect(reports[0]?.error).toBeInstanceOf(Error);
  });

  it("folds the digest into the error's name, and keeps the stack when the browser sent one", async () => {
    const { reporter, reports } = fakeReporter();
    const handle = createErrorReportHandler({ reporter });

    await handle(postRequest({ message: "boom", digest: "abc123", stack: "Error: boom\n at X (y.js:1:1)" }));

    const reported = reports[0]?.error as Error;
    expect(reported.name).toBe("ClientError(abc123)");
    expect(reported.message).toContain("abc123");
    expect(reported.stack).toContain("at X");
  });

  it("resolves and attaches a request id for the join back to the server log", async () => {
    const { reporter, reports } = fakeReporter();
    const handle = createErrorReportHandler({ reporter });

    await handle(postRequest({ message: "boom" }, { headers: { "x-request-id": "req_abc123" } }));

    expect(reports[0]?.requestId).toBe("req_abc123");
  });

  it("passes the boundary and extra through as context", async () => {
    const { reporter, reports } = fakeReporter();
    const handle = createErrorReportHandler({ reporter });

    await handle(postRequest({ message: "boom", boundary: "admin", extra: { userTier: "pro" } }));

    expect(reports[0]?.context).toEqual({ boundary: "admin", extra: { userTier: "pro" } });
  });

  it("never answers 5xx, however bad the input", async () => {
    const { reporter } = fakeReporter();
    const handle = createErrorReportHandler({ reporter, maxBodyBytes: 1 });
    const responses = await Promise.all([
      handle(postRequest({ message: "boom" }, { origin: "https://evil.test" })),
      handle(postRequest({ message: "boom".repeat(1000) })),
      handle(
        new Request("https://example.test/api/error-report", {
          method: "POST",
          headers: { origin: "https://example.test", host: "example.test" },
          body: "{not json",
        }),
      ),
    ]);
    for (const response of responses) expect(response.status).toBeLessThan(500);
  });
});

function fakeRequestErrorArgs(overrides: Partial<{ digest: string }> = {}) {
  const error = Object.assign(new Error("server exploded"), overrides.digest ? { digest: overrides.digest } : {});
  const request = { path: "/checkout", method: "GET", headers: {} };
  const context = {
    routerKind: "App Router" as const,
    routePath: "/checkout",
    routeType: "render" as const,
    revalidateReason: undefined,
  };
  return { error, request, context };
}

describe("createOnRequestError", () => {
  it("reports with source server, the route path as url, and the route context", async () => {
    const { reporter, reports } = fakeReporter();
    const onRequestError = createOnRequestError({ reporter });
    const { error, request, context } = fakeRequestErrorArgs();

    await onRequestError(error, request, context);

    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      source: "server",
      url: "/checkout",
    });
    expect(reports[0]?.context).toMatchObject({
      method: "GET",
      routerKind: "App Router",
      routePath: "/checkout",
      routeType: "render",
    });
  });

  it("carries the digest when Next attached one", async () => {
    const { reporter, reports } = fakeReporter();
    const onRequestError = createOnRequestError({ reporter });
    const { error, request, context } = fakeRequestErrorArgs({ digest: "xyz789" });

    await onRequestError(error, request, context);

    expect(reports[0]?.digest).toBe("xyz789");
  });

  it("merges in extraContext", async () => {
    const { reporter, reports } = fakeReporter();
    const onRequestError = createOnRequestError({ reporter, extraContext: () => ({ deployment: "prod-1" }) });
    const { error, request, context } = fakeRequestErrorArgs();

    await onRequestError(error, request, context);

    expect(reports[0]?.context).toMatchObject({ deployment: "prod-1" });
  });

  it("logs and continues when extraContext throws, still reporting the original error", async () => {
    const logger = { warn: vi.fn(), error: vi.fn() };
    const { reporter, reports } = fakeReporter();
    const onRequestError = createOnRequestError({
      reporter,
      logger,
      extraContext: () => {
        throw new Error("context lookup failed");
      },
    });
    const { error, request, context } = fakeRequestErrorArgs();

    await expect(onRequestError(error, request, context)).resolves.toBeUndefined();

    expect(reports).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("calls onReported with the same (error, request, context) before reporting", async () => {
    // Exists so a host moving its own `logger.error("Unhandled server
    // error", …)` line into this hook does not lose it — `reporter.report`
    // writes to `error_log`, not to the app's log stream, and this is the
    // one place that runs on EVERY reported error to put that line back.
    const { reporter, reports } = fakeReporter();
    const onReported = vi.fn();
    const onRequestError = createOnRequestError({ reporter, onReported });
    const { error, request, context } = fakeRequestErrorArgs();

    await onRequestError(error, request, context);

    expect(onReported).toHaveBeenCalledTimes(1);
    expect(onReported).toHaveBeenCalledWith(error, request, context);
    expect(reports).toHaveLength(1);
  });

  it("logs and continues when onReported throws, still reporting the original error", async () => {
    const logger = { warn: vi.fn(), error: vi.fn() };
    const { reporter, reports } = fakeReporter();
    const onRequestError = createOnRequestError({
      reporter,
      logger,
      onReported: () => {
        throw new Error("logging sink is down");
      },
    });
    const { error, request, context } = fakeRequestErrorArgs();

    await expect(onRequestError(error, request, context)).resolves.toBeUndefined();

    expect(reports).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
