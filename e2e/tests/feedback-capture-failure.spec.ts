import { test, expect, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

/**
 * feedback-widget 0.7, in a real browser (Ask Lou's 939978cd): a screenshot
 * that can't be taken is reported to the platform (`POST v1/capture-failure`)
 * with only which picture, why, the page's path, how long it ran and the
 * error's class name — and the feedback window still opens, on the words.
 *
 * Failures are forced by breaking the canvas's encoder (`toDataURL`), the
 * last step of every picture: thrown as a SecurityError (what a canvas
 * tainted by another site's image throws), or answering an empty picture.
 */

const here = dirname(fileURLToPath(import.meta.url));
const HOST_BUNDLE = join(here, "..", "fixtures", "whole-page-host.bundle.js");
const HTML = '<!doctype html><html><head></head><body style="margin:0"><div id="root"></div></body></html>';

async function setUp(page: Page) {
  const seen = { failures: [] as Array<{ body: Record<string, unknown>; key: string | undefined; contentType: string | undefined }> };
  const cors = { "access-control-allow-origin": "*" };
  await page.route("https://feedback.test/api/**", async (route) => {
    const request = route.request();
    if (request.url().endsWith("/v1/capture-failure")) {
      const headers = request.headers();
      seen.failures.push({ body: request.postDataJSON(), key: headers["x-adminigloo-key"], contentType: headers["content-type"] });
      return route.fulfill({ status: 204, headers: cors });
    }
    return route.fulfill({ json: { categories: [] }, headers: cors });
  });
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.route("https://app.test/**", (route) => route.fulfill({ contentType: "text/html", body: HTML }));
  // An address with a record id and a query string, neither of which the
  // platform will keep (it reduces the path to its route words).
  await page.goto("https://app.test/company/169/reports?tab=2#row-4");
  await page.addScriptTag({ path: HOST_BUNDLE });
  await page.waitForFunction(() => !!window.__wp);
  return seen;
}

async function pressFeedback(page: Page): Promise<void> {
  const fab = (await page.locator(".aif-fab").boundingBox())!;
  await page.mouse.click(fab.x + fab.width / 2, fab.y + fab.height / 2);
}

test("a screen picture that fails posts a sanitized report, and the window still opens on the words", async ({ page }) => {
  const seen = await setUp(page);
  await page.evaluate(() => {
    HTMLCanvasElement.prototype.toDataURL = function () {
      throw new DOMException("The canvas has been tainted by cross-origin data: Payroll for Smith", "SecurityError");
    };
  });
  await pressFeedback(page);
  await page.waitForFunction(() => window.__wp.isOpen && window.__wp.step === "describe", null, { timeout: 15_000 });
  await expect(page.getByText("Taking a screenshot didn't work this time", { exact: false })).toBeVisible();
  // The words still go: the form is there and typeable.
  await page.locator("#aif-description").fill("The report button did nothing.");
  await expect(page.locator("#aif-description")).toHaveValue("The report button did nothing.");

  await expect.poll(() => seen.failures.length, { timeout: 10_000 }).toBe(1);
  const [{ body, key, contentType }] = seen.failures as [(typeof seen.failures)[number]];
  expect(Object.keys(body).sort()).toEqual(["durationMs", "errorName", "pathname", "picture", "reason"]);
  expect(body).toMatchObject({ picture: "screen", reason: "error", pathname: "/company/169/reports", errorName: "SecurityError" });
  expect(typeof body.durationMs).toBe("number");
  // Nothing from the page or the error's message, and never the query or the hash.
  expect(JSON.stringify(body)).not.toMatch(/Payroll|Smith|tab=2|row-4|tainted/);
  expect(key).toBe("fbk_e2e");
  expect(contentType).toBe("application/json");
});

test("a screen picture that comes back empty is reported too", async ({ page }) => {
  const seen = await setUp(page);
  await page.evaluate(() => {
    HTMLCanvasElement.prototype.toDataURL = () => "data:,";
  });
  await pressFeedback(page);
  await page.waitForFunction(() => window.__wp.isOpen && window.__wp.step === "describe", null, { timeout: 15_000 });
  await expect.poll(() => seen.failures.length, { timeout: 10_000 }).toBe(1);
  expect(seen.failures[0]!.body).toMatchObject({ picture: "screen", reason: "error", errorName: "EmptyScreenshot" });
});

test("a whole page that fails is reported as the page picture; the screen picture is still there", async ({ page }) => {
  const seen = await setUp(page);
  await page.evaluate(() => {
    document.querySelector<HTMLElement>("[data-panel]")!.scrollTop = 1200;
    // Only the whole page is encoded at quality 0.85 (the screen picture at 0.92).
    const encode = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (this: HTMLCanvasElement, type?: string, quality?: unknown) {
      if (quality === 0.85) throw new RangeError("Invalid canvas size for Payroll");
      return encode.call(this, type, quality);
    };
  });
  await pressFeedback(page);
  await page.waitForFunction(() => window.__wp.isOpen && window.__wp.step === "annotate", null, { timeout: 15_000 });
  await expect(page.getByText("The whole page couldn't be captured.", { exact: false })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("tab", { name: "Whole page" })).toBeDisabled();
  await expect(page.getByRole("img", { name: "Screenshot to annotate" })).toBeVisible();
  await expect.poll(() => seen.failures.length, { timeout: 10_000 }).toBe(1);
  expect(seen.failures[0]!.body).toMatchObject({ picture: "page", reason: "error", errorName: "RangeError" });
  expect(JSON.stringify(seen.failures[0]!.body)).not.toContain("Payroll");
});

test("a screenshot that works reports nothing", async ({ page }) => {
  const seen = await setUp(page);
  await page.evaluate(() => {
    document.querySelector<HTMLElement>("[data-panel]")!.scrollTop = 1200;
  });
  await pressFeedback(page);
  await page.waitForFunction(() => window.__wp.isOpen && window.__wp.step === "annotate", null, { timeout: 15_000 });
  await expect(page.getByRole("tab", { name: "Whole page" })).toBeEnabled({ timeout: 30_000 });
  await page.waitForTimeout(300);
  expect(seen.failures).toEqual([]);
});
