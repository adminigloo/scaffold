import { test, expect, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

/**
 * feedback-widget 0.7's "Whole page", in a real browser (Ask Lou's 2b61bf77):
 *
 *   1. Above the picture: "Visible screen" (picked) and "Whole page", which
 *      says "Taking the whole page…" while it's taken and is then clickable.
 *   2. The whole page has what is scrolled out of view (the panel's top and
 *      bottom) and none of the fixed layers over it (a toast); the screen
 *      picture is exactly the screen.
 *   3. Marks are kept per picture when switching.
 *   4. Only the picture showing at Continue is uploaded, and the report says
 *      which ("page").
 *   5. A page too big for one copy is copied in bands and stacked, with
 *      nothing lost at the seams; and a page that scrolls as a whole (the
 *      window) is copied in full too.
 *
 * No local server: the host page and the platform are fake origins served by
 * page.route.
 */

const here = dirname(fileURLToPath(import.meta.url));
const HOST_BUNDLE = join(here, "..", "fixtures", "whole-page-host.bundle.js");
const CAPTURE_BUNDLE = join(here, "..", "fixtures", "feedback-capture.bundle.js");
const CONTENT_HEIGHT = 3000; // whole-page-host.tsx

const HTML = '<!doctype html><html><head></head><body style="margin:0"><div id="root"></div></body></html>';

interface Upload {
  kind: string;
  bytes: number[];
}

/** The fake platform: what was uploaded, submitted and reported. */
async function platform(page: Page) {
  const seen = { uploads: [] as Upload[], submitted: null as null | { clientMetadata: Record<string, unknown> }, failures: [] as unknown[] };
  const cors = { "access-control-allow-origin": "*" };
  await page.route("https://feedback.test/api/**", async (route) => {
    const request = route.request();
    const url = request.url();
    if (url.endsWith("/v1/upload")) {
      const form = await new Request(url, { method: "POST", headers: request.headers(), body: request.postDataBuffer() }).formData();
      const file = form.get("file") as Blob;
      seen.uploads.push({ kind: String(form.get("kind")), bytes: Array.from(new Uint8Array(await file.arrayBuffer())) });
      return route.fulfill({ json: { url: `https://blob.test/${seen.uploads.length}.jpg` }, headers: cors });
    }
    if (url.endsWith("/v1/submit")) {
      seen.submitted = request.postDataJSON();
      return route.fulfill({ status: 201, json: { ticketNumber: "FB-00001", ticketToken: "tok" }, headers: cors });
    }
    if (url.endsWith("/v1/capture-failure")) {
      seen.failures.push(request.postDataJSON());
      return route.fulfill({ status: 204, headers: cors });
    }
    return route.fulfill({ json: { categories: [] }, headers: cors });
  });
  return seen;
}

async function boot(page: Page, path = "/ledger/4471"): Promise<void> {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.route("https://app.test/**", (route) => route.fulfill({ contentType: "text/html", body: HTML }));
  await page.goto(`https://app.test${path}`);
  await page.addScriptTag({ path: HOST_BUNDLE });
  await page.waitForFunction(() => !!window.__wp);
  // The panel scrolled to its middle: its top and its bottom are both out of view.
  await page.evaluate(() => {
    document.querySelector<HTMLElement>("[data-panel]")!.scrollTop = 1200;
  });
}

async function openFeedback(page: Page): Promise<void> {
  const fab = (await page.locator(".aif-fab").boundingBox())!;
  await page.mouse.click(fab.x + fab.width / 2, fab.y + fab.height / 2);
  await page.waitForFunction(() => window.__wp.isOpen && window.__wp.step === "annotate", null, { timeout: 15_000 });
}

/** How many pixels of a picture are within `tolerance` of a colour, in a box of the picture (its own pixels), or all of it. */
async function countColor(
  page: Page,
  dataUrl: string,
  rgb: [number, number, number],
  box?: { x: number; y: number; width: number; height: number },
  tolerance = 40,
): Promise<number> {
  return page.evaluate(
    async ({ src, rgb, box, tolerance }) => {
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = src;
      });
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const area = box ?? { x: 0, y: 0, width: img.width, height: img.height };
      const data = ctx.getImageData(Math.round(area.x), Math.round(area.y), Math.max(1, Math.round(area.width)), Math.max(1, Math.round(area.height))).data;
      let n = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(data[i]! - rgb[0]) <= tolerance && Math.abs(data[i + 1]! - rgb[1]) <= tolerance && Math.abs(data[i + 2]! - rgb[2]) <= tolerance) n++;
      }
      return n;
    },
    { src: dataUrl, rgb, box, tolerance },
  );
}

/** A marker's box (in the panel's content, CSS pixels) in the whole-page picture's own pixels, shrunk by a margin. */
function inPicture(scale: number, left: number, top: number, width = 240, height = 120) {
  const margin = 20;
  return { x: (left + margin) * scale, y: (top + margin) * scale, width: (width - 2 * margin) * scale, height: (height - 2 * margin) * scale };
}

const RED: [number, number, number] = [255, 0, 0];
const GREEN: [number, number, number] = [0, 160, 0];
const BLUE: [number, number, number] = [0, 0, 255];
const MAGENTA: [number, number, number] = [255, 0, 255];

test("Whole page: tabs, what's scrolled out of view, marks per picture, and only the picked picture is uploaded", async ({ page }) => {
  const seen = await platform(page);
  await boot(page);
  await openFeedback(page);

  // 1. The tabs: Visible screen picked; Whole page taken in the background, then clickable.
  await expect(page.getByRole("tab", { name: "Visible screen" })).toHaveAttribute("aria-selected", "true");
  const wholeTab = page.getByRole("tab", { name: /Whole page/ });
  await expect(wholeTab).toBeEnabled({ timeout: 30_000 });
  await expect(wholeTab).toHaveText("Whole page");
  expect(await page.evaluate(() => window.__wp.statuses)).toEqual(["idle", "capturing", "ready"]);

  // 2. What each picture holds.
  const { screen, pageShot, panelWidth } = await page.evaluate(() => ({
    screen: window.__wp.screen!,
    pageShot: window.__wp.page!,
    panelWidth: document.querySelector<HTMLElement>("[data-panel]")!.scrollWidth,
  }));
  expect(pageShot.label).toBe("Ledger");
  const scale = pageShot.width / panelWidth;
  expect(pageShot.height / scale).toBeCloseTo(CONTENT_HEIGHT, -1);
  const area = (box: { width: number; height: number }) => box.width * box.height;
  const top = inPicture(scale, 40, 20);
  const middle = inPicture(scale, 40, 1400);
  const bottom = inPicture(scale, 40, CONTENT_HEIGHT - 160);
  expect(await countColor(page, pageShot.dataUrl, RED, top), "the top, scrolled out of view above").toBeGreaterThan(area(top) * 0.9);
  expect(await countColor(page, pageShot.dataUrl, GREEN, middle), "the middle, on the screen").toBeGreaterThan(area(middle) * 0.9);
  expect(await countColor(page, pageShot.dataUrl, BLUE, bottom), "the bottom, scrolled out of view below").toBeGreaterThan(area(bottom) * 0.9);
  expect(await countColor(page, pageShot.dataUrl, MAGENTA), "the fixed toast is not part of the page").toBe(0);
  // The screen picture is exactly the screen: the middle and the toast, neither end.
  expect(await countColor(page, screen.dataUrl, GREEN)).toBeGreaterThan(1000);
  expect(await countColor(page, screen.dataUrl, MAGENTA)).toBeGreaterThan(1000);
  expect(await countColor(page, screen.dataUrl, RED)).toBe(0);
  expect(await countColor(page, screen.dataUrl, BLUE)).toBe(0);

  // 3. Marks per picture.
  await wholeTab.click();
  await expect(page.getByText("All of Ledger, including what's scrolled out of view.", { exact: false })).toBeVisible();
  await expect(page.getByRole("img", { name: "Whole page to annotate" })).toBeVisible();
  const layer = page.locator("canvas.aif-draw-layer").locator("visible=true");
  const box = (await layer.boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, box.y + 90, { steps: 5 });
  await page.mouse.up();
  const undo = page.getByRole("button", { name: "Undo" });
  await expect(undo).toBeEnabled();
  await page.getByRole("tab", { name: "Visible screen" }).click();
  await expect(page.getByRole("img", { name: "Screenshot to annotate" })).toBeVisible();
  await expect(undo, "the screen picture has no marks of its own").toBeDisabled();
  await page.getByRole("tab", { name: "Whole page" }).click();
  await expect(undo, "the whole page kept its mark").toBeEnabled();

  // 4. Continue on the whole page: it, and its marked copy, are all that go.
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForFunction(() => window.__wp.step === "describe");
  expect(await page.evaluate(() => window.__wp.sentView)).toBe("page");
  await expect(page.locator(".aif-field .aif-label").filter({ hasText: "Whole page" })).toBeVisible();
  await page.locator("#aif-description").fill("The total at the bottom doesn't match the top.");
  await page.getByRole("button", { name: "Send feedback" }).click();
  await expect.poll(() => seen.submitted !== null, { timeout: 15_000 }).toBe(true);

  expect(seen.uploads.map((upload) => upload.kind)).toEqual(["screenshot", "annotated"]);
  const pageBytes = Array.from(Buffer.from(pageShot.dataUrl.split(",")[1]!, "base64"));
  expect(seen.uploads[0]!.bytes, "the uploaded picture is the whole page").toEqual(pageBytes);
  const annotated = await page.evaluate(async (bytes) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }));
    return { width: bitmap.width, height: bitmap.height };
  }, seen.uploads[1]!.bytes);
  expect(annotated.height / annotated.width).toBeCloseTo(pageShot.height / pageShot.width, 1);
  expect(seen.submitted!.clientMetadata.screenshotView).toBe("page");
  expect(seen.failures).toEqual([]);
});

test("Skip on the visible screen sends only the screen picture, even with the whole page ready", async ({ page }) => {
  const seen = await platform(page);
  await boot(page);
  await openFeedback(page);
  await expect(page.getByRole("tab", { name: "Whole page" })).toBeEnabled({ timeout: 30_000 });
  const screen = await page.evaluate(() => window.__wp.screen!.dataUrl);
  await page.getByRole("button", { name: "Skip annotation" }).locator("visible=true").click();
  await page.locator("#aif-description").fill("Something looks off on this screen.");
  await page.getByRole("button", { name: "Send feedback" }).click();
  await expect.poll(() => seen.submitted !== null, { timeout: 15_000 }).toBe(true);
  expect(seen.uploads.map((upload) => upload.kind)).toEqual(["screenshot"]);
  expect(seen.uploads[0]!.bytes).toEqual(Array.from(Buffer.from(screen.split(",")[1]!, "base64")));
  expect(seen.submitted!.clientMetadata.screenshotView).toBe("screen");
});

test("a page that fits on the screen says so, and Whole page can't be picked", async ({ page }) => {
  await platform(page);
  await boot(page);
  await page.evaluate(() => {
    // Everything on one screen: nothing scrolls.
    const content = document.querySelector<HTMLElement>("[data-panel] > div")!;
    content.style.height = "300px";
    content.querySelectorAll<HTMLElement>("[data-marker]").forEach((marker, i) => (marker.style.top = `${i * 10}px`));
  });
  await openFeedback(page);
  await expect(page.getByText("This page fits on the screen, so there's no bigger picture.", { exact: false })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("tab", { name: "Whole page" })).toBeDisabled();
});

/**
 * A page with `rows` table-like rows (three cells each) in a scrolling panel,
 * and coloured blocks at its top, across its middle and at its bottom.
 */
async function bigPanel(page: Page, rows: number): Promise<number> {
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.setContent(`<!doctype html><html><body style="margin:0;background:#fff">
    <div id="panel" style="position:fixed;inset:0;overflow:auto;background:#fff"><div id="content" style="position:relative"></div></div>
  </body></html>`);
  const height = await page.evaluate((count) => {
    const content = document.getElementById("content")!;
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const row = document.createElement("div");
      row.style.cssText = "display:flex;height:8px";
      for (let c = 0; c < 3; c++) {
        const cell = document.createElement("span");
        cell.style.cssText = `flex:1;background:${(i + c) % 2 ? "#ffffff" : "#fdfdfd"}`;
        row.appendChild(cell);
      }
      fragment.appendChild(row);
    }
    content.appendChild(fragment);
    const total = count * 8;
    const block = (top: number, color: string) => {
      const el = document.createElement("div");
      el.style.cssText = `position:absolute;left:100px;top:${top}px;width:300px;height:200px;background:${color}`;
      content.appendChild(el);
    };
    block(20, "rgb(255,0,0)");
    block(Math.round(total / 2) - 100, "rgb(0,160,0)");
    block(total - 240, "rgb(0,0,255)");
    document.getElementById("panel")!.scrollTop = Math.round(total / 3);
    return total;
  }, rows);
  await page.addScriptTag({ path: CAPTURE_BUNDLE });
  await page.waitForFunction(() => !!(window as unknown as { FeedbackCapture?: unknown }).FeedbackCapture);
  return height;
}

async function wholePage(page: Page): Promise<{ dataUrl: string; width: number; height: number }> {
  return page.evaluate(async () => {
    const cap = (window as unknown as { FeedbackCapture: { captureWholePage: () => Promise<{ dataUrl: string; width: number; height: number } | null> } }).FeedbackCapture;
    const shot = await cap.captureWholePage();
    if (!shot) throw new Error("no whole page");
    return shot;
  });
}

test("a page too big for one copy is copied in bands and stacked, nothing lost at the seam", async ({ page }) => {
  test.setTimeout(120_000);
  // 2,000 rows of four elements: over 6,000, so two bands, the seam across the green block.
  const height = await bigPanel(page, 2_000);
  const shot = await wholePage(page);
  const scale = shot.height / height;
  const box = (top: number) => ({ x: (100 + 20) * scale, y: (top + 20) * scale, width: 260 * scale, height: 160 * scale });
  const area = 260 * scale * 160 * scale;
  expect(await countColor(page, shot.dataUrl, RED, box(20)), "top band").toBeGreaterThan(area * 0.9);
  expect(await countColor(page, shot.dataUrl, GREEN, box(Math.round(height / 2) - 100)), "across the seam").toBeGreaterThan(area * 0.9);
  expect(await countColor(page, shot.dataUrl, BLUE, box(height - 240)), "bottom band").toBeGreaterThan(area * 0.9);
});

test("a page that scrolls as a whole (the window) is copied in full too", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.setContent(`<!doctype html><html><body style="margin:0;background:#fff">
    <div style="position:relative;height:2600px">
      <div style="position:absolute;left:100px;top:20px;width:300px;height:200px;background:rgb(255,0,0)"></div>
      <div style="position:absolute;left:100px;top:2360px;width:300px;height:200px;background:rgb(0,0,255)"></div>
    </div>
    <div style="position:fixed;left:0;top:0;right:0;bottom:0;background:rgba(0,0,0,0.6)"></div>
  </body></html>`);
  await page.evaluate(() => window.scrollTo(0, 900));
  await page.addScriptTag({ path: CAPTURE_BUNDLE });
  await page.waitForFunction(() => !!(window as unknown as { FeedbackCapture?: unknown }).FeedbackCapture);
  const shot = await wholePage(page);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(2600);
  const scale = shot.height / 2600;
  const box = (top: number) => ({ x: 120 * scale, y: (top + 20) * scale, width: 260 * scale, height: 160 * scale });
  const area = 260 * scale * 160 * scale;
  // Full strength: the dimming backdrop over the page (a fixed layer) is left out.
  expect(await countColor(page, shot.dataUrl, RED, box(20), 20)).toBeGreaterThan(area * 0.9);
  expect(await countColor(page, shot.dataUrl, BLUE, box(2360), 20)).toBeGreaterThan(area * 0.9);
});
