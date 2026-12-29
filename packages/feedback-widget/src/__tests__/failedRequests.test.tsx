// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearRecordedFailedRequests,
  newestErrors,
  recordFailedRequest,
  recordedFailedRequests,
  requestIdFromError,
  requestPath,
  safeRequestId,
} from "../failedRequests.js";
import { useSessionRecorder, type UseSessionRecorderReturn } from "../useSessionRecorder.js";
import type { CapturedError } from "../types.js";

/**
 * Failed requests on a report (0.6.0): the fetch/XHR watch keeps the server's
 * request id (`x-request-id`) so the ticket can be linked to the server's own
 * error, and the app can report the failures the watch can't see
 * (`recordFailedRequest`, from an earlier app's failed-request registry).
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement | undefined;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  clearRecordedFailedRequests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function mountRecorder(): Promise<UseSessionRecorderReturn> {
  container = document.createElement("div");
  document.body.appendChild(container);
  let latest!: UseSessionRecorderReturn;
  function Host() {
    latest = useSessionRecorder({ ignoreUrlPrefix: "https://feedback.test/api/igloo" });
    return null;
  }
  root = createRoot(container);
  await act(async () => {
    root!.render(<Host />);
  });
  return latest;
}

describe("the fetch watch keeps the server's request id", () => {
  it("records a 500 with its x-request-id, without the query string", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("broken", { status: 500, headers: { "x-request-id": "4f6c2a1e-9d1b-4c55" } })),
    );
    const recorder = await mountRecorder();
    await act(async () => {
      await window.fetch("/api/export?token=secret", { method: "POST" });
    });
    const [failed] = recorder.getErrors();
    expect(failed).toMatchObject({ type: "failedRequest", message: "POST /api/export → 500", url: "/api/export", requestId: "4f6c2a1e-9d1b-4c55" });
    expect(JSON.stringify(failed)).not.toContain("secret");
  });

  it("drops a request id that isn't one (it is copied into the ticket)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 502, headers: { "x-request-id": "a b <script>" } })));
    const recorder = await mountRecorder();
    await act(async () => {
      await window.fetch("/api/x");
    });
    expect(recorder.getErrors()[0]?.requestId).toBeUndefined();
  });

  it("leaves the feedback platform's own requests out", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    const recorder = await mountRecorder();
    await act(async () => {
      await window.fetch("https://feedback.test/api/igloo/v1/submit", { method: "POST" });
    });
    expect(recorder.getErrors()).toEqual([]);
  });
});

describe("recordFailedRequest — failures the app saw that the watch can't", () => {
  it("keeps the request id, method, path and status as one plain line", () => {
    recordFailedRequest({ requestId: "req_42", method: "post", url: "/api/trpc/export.run?batch=1&input=%7B%7D", status: 500, message: "INTERNAL_SERVER_ERROR" });
    const [entry] = recordedFailedRequests();
    expect(entry).toMatchObject({
      type: "failedRequest",
      message: "POST /api/trpc/export.run → 500 INTERNAL_SERVER_ERROR",
      url: "/api/trpc/export.run",
      requestId: "req_42",
    });
  });

  it("keeps the 20 newest and forgets anything older than 30 minutes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-07T10:00:00Z"));
    for (let i = 0; i < 25; i += 1) recordFailedRequest({ message: `failure ${i}` });
    expect(recordedFailedRequests().map((entry) => entry.message)).toEqual(Array.from({ length: 20 }, (_, i) => `failure ${i + 5}`));
    vi.setSystemTime(new Date("2026-12-07T10:31:00Z"));
    expect(recordedFailedRequests()).toEqual([]);
  });

  it("reads a request id out of a client library's error", () => {
    expect(requestIdFromError({ message: "x", data: { requestId: "abc-123" } })).toBe("abc-123");
    expect(requestIdFromError(new Error("Import failed (Request ID 9f8e7d6c)"))).toBe("9f8e7d6c");
    expect(requestIdFromError(new Error("no id here"))).toBeUndefined();
    expect(requestIdFromError("a string")).toBeUndefined();
  });

  it("checks ids and strips addresses", () => {
    expect(safeRequestId(" ok-1 ")).toBe("ok-1");
    expect(safeRequestId("x".repeat(129))).toBeUndefined();
    expect(requestPath("https://api.other.test/v1/pay?card=4242#top")).toBe("https://api.other.test/v1/pay");
  });
});

describe("newestErrors — what goes with a report", () => {
  it("merges the lists oldest first and keeps the 20 newest (a pre-0.14 platform refuses more)", () => {
    const at = (timestamp: number, id: string): CapturedError => ({ id, type: "error", message: id, timestamp });
    const recorder = Array.from({ length: 15 }, (_, i) => at(i * 2, `rec${i}`));
    const app = Array.from({ length: 10 }, (_, i) => at(i * 2 + 1, `app${i}`));
    const merged = newestErrors(recorder, app);
    expect(merged).toHaveLength(20);
    expect(merged[0]!.timestamp).toBe(5);
    expect(merged.at(-1)!.id).toBe("rec14");
    expect(merged.every((entry, i) => i === 0 || entry.timestamp >= merged[i - 1]!.timestamp)).toBe(true);
  });

  it("sends a failed request both the watch and the app saw once (the watch's, with its status)", () => {
    const watched: CapturedError = { id: "w", type: "failedRequest", message: "POST /api/x → 500", timestamp: 5, requestId: "req-1" };
    const reported: CapturedError = { id: "r", type: "failedRequest", message: "INTERNAL_SERVER_ERROR", timestamp: 6, requestId: "req-1" };
    const other: CapturedError = { id: "o", type: "failedRequest", message: "GET /api/y → 502", timestamp: 7, requestId: "req-2" };
    expect(newestErrors([watched], [reported, other]).map((entry) => entry.id)).toEqual(["w", "o"]);
  });
});
