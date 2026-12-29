import { test, expect, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

/**
 * feedback-widget 0.6.0, in a real browser (the rest of an earlier app's fixes):
 *
 *   1. A checkbox the person ticked shows TICKED in the screenshot (the copy
 *      is drawn from markup, which only carries the state the page loaded
 *      with), and one they unticked shows unticked.
 *   2. Escape while typing a text label on the screenshot cancels that label
 *      and nothing else: the feedback window, the screenshot and the other
 *      marks stay.
 */

const here = dirname(fileURLToPath(import.meta.url));
const CAPTURE_BUNDLE = join(here, "..", "fixtures", "feedback-capture.bundle.js");
const HOST_BUNDLE = join(here, "..", "fixtures", "host-app.bundle.js");

/** Dark pixels inside a box of a captured image. */
async function inkIn(page: Page, dataUrl: string, box: { x: number; y: number; width: number; height: number }): Promise<number> {
  return page.evaluate(
    async ({ src, b }) => {
      const img = new Image();
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = rej;
        img.src = src;
      });
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const s = img.width / window.innerWidth;
      const d = ctx.getImageData(Math.round(b.x * s), Math.round(b.y * s), Math.round(b.width * s), Math.round(b.height * s)).data;
      let ink = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! + d[i + 1]! + d[i + 2]! < 150) ink++;
      return ink;
    },
    { src: dataUrl, b: box },
  );
}

async function shoot(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const cap = (window as unknown as { FeedbackCapture: { captureScreenshot: (o?: object) => Promise<{ dataUrl: string }> } }).FeedbackCapture;
    return (await cap.captureScreenshot({ scale: 1 })).dataUrl;
  });
}

test("a checkbox shows the state the person left it in, not the one the page loaded with", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 400 });
  // Black accent: a ticked box is a solid dark square, an unticked one is white.
  await page.setContent(
    `<!doctype html><html><body style="margin:0;background:#fff">
      <input id="off" type="checkbox" style="position:absolute;left:40px;top:40px;width:120px;height:120px;margin:0;accent-color:#000">
      <input id="on" type="checkbox" checked style="position:absolute;left:300px;top:40px;width:120px;height:120px;margin:0;accent-color:#000">
    </body></html>`,
  );
  await page.addScriptTag({ path: CAPTURE_BUNDLE });
  await page.waitForFunction(() => !!(window as unknown as { FeedbackCapture?: unknown }).FeedbackCapture);
  const offBox = { x: 50, y: 50, width: 100, height: 100 };
  const onBox = { x: 310, y: 50, width: 100, height: 100 };

  const before = await shoot(page);
  const loadedOff = await inkIn(page, before, offBox);
  const loadedOn = await inkIn(page, before, onBox);
  expect(loadedOn, `as loaded: ticked ink ${loadedOn} vs unticked ${loadedOff}`).toBeGreaterThan(loadedOff + 2000);

  // The person flips both.
  await page.click("#off");
  await page.click("#on");
  expect(await page.evaluate(() => [(document.getElementById("off") as HTMLInputElement).checked, (document.getElementById("on") as HTMLInputElement).checked])).toEqual([true, false]);

  const after = await shoot(page);
  const nowOn = await inkIn(page, after, offBox);
  const nowOff = await inkIn(page, after, onBox);
  expect(nowOn, `the box they ticked: ${nowOn} dark pixels (was ${loadedOff})`).toBeGreaterThan(loadedOff + 2000);
  expect(nowOff, `the box they unticked: ${nowOff} dark pixels (was ${loadedOn})`).toBeLessThan(loadedOn - 2000);
  // And the live page is untouched: its markup still says what it loaded with.
  expect(await page.evaluate(() => [document.getElementById("off")!.hasAttribute("checked"), document.getElementById("on")!.hasAttribute("checked")])).toEqual([false, true]);
});

async function bootHost(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.setContent('<!doctype html><html><head></head><body><div id="root"></div></body></html>');
  await page.addScriptTag({ path: HOST_BUNDLE });
  await page.waitForFunction(() => !!window.__host && !!window.__fb);
}

test("Escape while typing a text label cancels the label, not the feedback window", async ({ page }) => {
  await bootHost(page);
  const fab = await page.locator(".aif-fab").boundingBox();
  await page.mouse.click(fab!.x + fab!.width / 2, fab!.y + fab!.height / 2);
  await page.waitForFunction(() => window.__fb.isOpen && window.__fb.step === "annotate", null, { timeout: 15000 });

  // A rectangle first, so there is a mark to keep.
  const layer = page.locator("canvas.aif-draw-layer");
  const box = (await layer.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 90, { steps: 4 });
  await page.mouse.up();

  await page.getByRole("button", { name: "Text", exact: true }).click();
  await page.mouse.click(box.x + 200, box.y + 60);
  const label = page.locator("input.aif-text-input");
  await expect(label).toBeFocused();
  await page.keyboard.type("Wrong total");
  await page.keyboard.press("Escape");

  await expect(label).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => ({ open: window.__fb.isOpen, step: window.__fb.step, shot: !!window.__fb.shot }))).toEqual({
    open: true,
    step: "annotate",
    shot: true,
  });
  await expect(page.getByText("Discard this feedback?")).toHaveCount(0);

  // The rectangle is still there: closing now asks before throwing it away.
  await page.keyboard.press("Escape");
  await expect(page.getByText("Discard this feedback?")).toBeVisible();
});
