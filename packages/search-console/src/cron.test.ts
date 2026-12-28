/**
 * cron.ts: the isolation contract — a failure in either step is caught and
 * handed to `onError`, never thrown, and the whole step can be skipped (for
 * a preview deployment) without calling Google at all.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  pullSearchAnalytics: vi.fn(),
  inspectUrls: vi.fn(),
}));

vi.mock("./search-analytics.js", () => ({ pullSearchAnalytics: h.pullSearchAnalytics }));
vi.mock("./url-inspection.js", () => ({ inspectUrls: h.inspectUrls }));

import { runSearchConsoleCronStep } from "./cron.js";

const db = {} as never;

beforeEach(() => {
  h.pullSearchAnalytics.mockReset();
  h.inspectUrls.mockReset();
});

describe("runSearchConsoleCronStep", () => {
  it("is skipped entirely when skip is true — never calls either step", async () => {
    const result = await runSearchConsoleCronStep({ db, urls: [], skip: true });
    expect(result).toEqual({ skipped: true });
    expect(h.pullSearchAnalytics).not.toHaveBeenCalled();
    expect(h.inspectUrls).not.toHaveBeenCalled();
  });

  it("returns both summaries on a normal, successful run", async () => {
    h.pullSearchAnalytics.mockResolvedValue({ configured: true, date: "2026-12-02", rowsFetched: 10, rowsInserted: 10, clicks: 5, impressions: 50, durationMs: 100 });
    h.inspectUrls.mockResolvedValue({ configured: true, checked: 2, onGoogle: 2, errors: [], durationMs: 50 });
    const onError = vi.fn();

    const result = await runSearchConsoleCronStep({ db, urls: ["https://example.com/", "https://example.com/contact"], onError });

    expect(result).toMatchObject({ pull: { configured: true, date: "2026-12-02" }, urlStatus: { configured: true, checked: 2 } });
    expect(onError).not.toHaveBeenCalled();
    expect(h.inspectUrls).toHaveBeenCalledWith(expect.objectContaining({ urls: ["https://example.com/", "https://example.com/contact"] }));
  });

  it("accepts a function for urls, awaited once per run", async () => {
    h.pullSearchAnalytics.mockResolvedValue({ configured: true, date: "2026-12-02", rowsFetched: 0, rowsInserted: 0, clicks: 0, impressions: 0, durationMs: 1 });
    h.inspectUrls.mockResolvedValue({ configured: true, checked: 1, onGoogle: 1, errors: [], durationMs: 1 });
    const urls = vi.fn(async () => ["https://example.com/"]);

    await runSearchConsoleCronStep({ db, urls });

    expect(urls).toHaveBeenCalledTimes(1);
    expect(h.inspectUrls).toHaveBeenCalledWith(expect.objectContaining({ urls: ["https://example.com/"] }));
  });

  it("a pull failure is caught, reported through onError, and returned as an error — never thrown", async () => {
    h.pullSearchAnalytics.mockRejectedValue(new Error("GSC token exchange failed (401)"));
    h.inspectUrls.mockResolvedValue({ configured: true, checked: 0, onGoogle: 0, errors: [], durationMs: 1 });
    const onError = vi.fn();

    const result = await runSearchConsoleCronStep({ db, urls: [], onError });

    expect(result).toMatchObject({ pull: { error: "GSC token exchange failed (401)" } });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ step: "pull", message: "GSC token exchange failed (401)", severity: "error" }));
  });

  it("a urls()/url-inspection failure is caught, reported, and returned as an error — never thrown", async () => {
    h.pullSearchAnalytics.mockResolvedValue({ configured: false, missing: ["GSC_SERVICE_ACCOUNT_EMAIL"] });
    const onError = vi.fn();
    const urls = vi.fn(async () => {
      throw new Error("sitemap build failed");
    });

    const result = await runSearchConsoleCronStep({ db, urls, onError });

    expect(result).toMatchObject({ urlStatus: { error: "sitemap build failed" } });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ step: "urlInspection", message: "sitemap build failed", severity: "error" }));
  });

  it("reports per-URL inspection errors as a warning without failing the step", async () => {
    h.pullSearchAnalytics.mockResolvedValue({ configured: true, date: "2026-12-02", rowsFetched: 0, rowsInserted: 0, clicks: 0, impressions: 0, durationMs: 1 });
    h.inspectUrls.mockResolvedValue({
      configured: true,
      checked: 2,
      onGoogle: 1,
      errors: ["GSC urlInspection failed (500) for https://example.com/contact"],
      durationMs: 10,
    });
    const onError = vi.fn();

    const result = await runSearchConsoleCronStep({ db, urls: [], onError });

    expect(result).toMatchObject({ urlStatus: { checked: 2, errors: [expect.stringContaining("failed (500)")] } });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ step: "urlInspection", severity: "warning" }));
  });

  it("one step failing doesn't stop the other from running", async () => {
    h.pullSearchAnalytics.mockRejectedValue(new Error("pull broke"));
    h.inspectUrls.mockResolvedValue({ configured: true, checked: 1, onGoogle: 1, errors: [], durationMs: 5 });

    const result = await runSearchConsoleCronStep({ db, urls: [] });

    expect(result).toMatchObject({ pull: { error: "pull broke" }, urlStatus: { configured: true, checked: 1 } });
  });
});
