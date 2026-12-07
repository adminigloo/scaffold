import { test, expect, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

/**
 * The fixes ported from Ask Lou (cb11e5b6), in a real browser:
 *
 *   1. A <select> in the screenshot shows the option the person CHOSE, not the
 *      first one (the copy carries the value as an attribute a select ignores).
 *   2. "Capturing your screen… Esc to cancel" shows the moment capture starts,
 *      and Escape really cancels it: no feedback window opens, and the next
 *      press works.
 *   3. Closing with something written asks "Discard this feedback?": "Keep
 *      editing" keeps the words, "Discard" closes.
 *
 * Unit tests prove the logic with the capture mocked; these prove it against
 * modern-screenshot and a real DOM.
 */

const here = dirname(fileURLToPath(import.meta.url));
const CAPTURE_BUNDLE = join(here, "..", "fixtures", "feedback-capture.bundle.js");
const HOST_BUNDLE = join(here, "..", "fixtures", "host-app.bundle.js");

/** Dark pixels inside a box of a captured image: how much text it drew there. */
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
      for (let i = 0; i < d.length; i += 4) if (d[i]! + d[i + 1]! + d[i + 2]! < 300) ink++;
      return ink;
    },
    { src: dataUrl, b: box },
  );
}

test("a <select> in the screenshot shows the chosen option, not the first", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 500 });
  await page.setContent(
    `<!doctype html><html><body style="margin:0;background:#fff">
      <select id="pick" style="position:absolute;left:40px;top:40px;width:640px;height:90px;font:48px monospace;color:#000;background:#fff;border:1px solid #fff;appearance:none;-webkit-appearance:none">
        <option value="a">.</option>
        <option value="b">..</option>
        <option value="c">WWWWWWWWWWWWWWW</option>
      </select>
    </body></html>`,
  );
  await page.addScriptTag({ path: CAPTURE_BUNDLE });
  await page.waitForFunction(() => !!(window as unknown as { FeedbackCapture?: unknown }).FeedbackCapture);

  const box = { x: 48, y: 50, width: 620, height: 70 };
  const shoot = async (value: string) => {
    await page.selectOption("#pick", value);
    return page.evaluate(async () => {
      const cap = (window as unknown as { FeedbackCapture: { captureScreenshot: (o?: object) => Promise<{ dataUrl: string }> } }).FeedbackCapture;
      return (await cap.captureScreenshot({ scale: 1 })).dataUrl;
    });
  };

  const chosenLong = await inkIn(page, await shoot("c"), box);
  const chosenShort = await inkIn(page, await shoot("a"), box);
  // Fifteen Ws against one dot: if the copy fell back to the first option,
  // both shots would draw the dot and the two counts would match.
  expect(chosenLong, `ink with "WWW…" chosen (${chosenLong}) vs "." chosen (${chosenShort})`).toBeGreaterThan(chosenShort * 5 + 200);
});

async function bootHost(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.setContent('<!doctype html><html><head></head><body><div id="root"></div></body></html>');
  await page.addScriptTag({ path: HOST_BUNDLE });
  await page.waitForFunction(() => !!window.__host && !!window.__fb);
}

async function pressFeedbackButton(page: Page): Promise<void> {
  const box = await page.locator(".aif-fab").boundingBox();
  expect(box, "feedback button not rendered").not.toBeNull();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
}

test("the capturing badge shows at once, and Escape cancels the capture", async ({ page }) => {
  await bootHost(page);
  // A heavy page, so the copy takes long enough to cancel mid-way.
  await page.evaluate(() => {
    const big = document.createElement("div");
    big.id = "heavy";
    big.style.cssText = "position:absolute;left:0;top:900px;width:1100px";
    big.innerHTML = Array.from({ length: 30000 }, (_, i) => `<span style="display:inline-block;width:30px;border:1px solid #ccc">${i}</span>`).join("");
    document.body.appendChild(big);
  });

  await pressFeedbackButton(page);
  await expect(page.getByText("Capturing your screen", { exact: false }).first()).toBeVisible({ timeout: 1000 });
  await page.keyboard.press("Escape");
  await expect(page.getByText("Capturing your screen", { exact: false })).toHaveCount(0, { timeout: 3000 });
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__fb.isOpen), "the feedback window opened after Escape").toBe(false);

  // And the next press works: a cancelled capture leaves nothing stuck.
  await page.evaluate(() => document.getElementById("heavy")?.remove());
  await pressFeedbackButton(page);
  await page.waitForFunction(() => window.__fb.isOpen && !!window.__fb.shot, null, { timeout: 15000 });
});

test("closing with words written asks first; Keep editing keeps them, Discard closes", async ({ page }) => {
  await bootHost(page);
  await pressFeedbackButton(page);
  await page.waitForFunction(() => window.__fb.isOpen && window.__fb.step === "annotate", null, { timeout: 15000 });
  await page.getByRole("button", { name: "Skip annotation" }).click();
  const box = page.getByPlaceholder("What did you expect", { exact: false });
  await box.fill("The total on the invoice page is wrong.");

  await page.getByRole("button", { name: "Close" }).first().click();
  await expect(page.getByText("Discard this feedback?")).toBeVisible();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(page.getByText("Discard this feedback?")).toHaveCount(0);
  await expect(box).toHaveValue("The total on the invoice page is wrong.");

  await page.getByRole("button", { name: "Close" }).first().click();
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await page.waitForFunction(() => !window.__fb.isOpen, null, { timeout: 3000 });
});

test("an image inside a <picture> is drawn in the shot, not blank", async ({ page }) => {
  // Served over http, as on a real site. A GUARD on the outcome, not proof of
  // PICTURE_SOURCES alone: with modern-screenshot 4.7 this passes even with
  // that exclusion removed (mutation-checked 2026-12-07), so the library now
  // covers this case too. It still fails if pictures ever drop out of a shot.
  await page.route("http://fixture.test/blank", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><html><body></body></html>" }));
  await page.goto("http://fixture.test/blank");
  const pngBase64 = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 60;
    c.height = 40;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "rgb(255,0,0)";
    ctx.fillRect(0, 0, 60, 40);
    return c.toDataURL("image/png").split(",")[1]!;
  });
  await page.route("http://fixture.test/red.png", (route) => route.fulfill({ contentType: "image/png", body: Buffer.from(pngBase64, "base64") }));
  await page.route("http://fixture.test/page", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><body style="margin:0;background:#fff">
        <picture>
          <source srcset="http://fixture.test/red.png" media="(min-width: 1px)">
          <img src="http://fixture.test/red.png" width="300" height="200" style="position:absolute;left:50px;top:50px;width:300px;height:200px">
        </picture></body></html>`,
    }),
  );
  await page.setViewportSize({ width: 600, height: 400 });
  await page.goto("http://fixture.test/page");
  await page.waitForFunction(() => document.images[0]!.complete && document.images[0]!.naturalWidth > 0);
  await page.addScriptTag({ path: CAPTURE_BUNDLE });
  const dataUrl = await page.evaluate(async () => {
    const cap = (window as unknown as { FeedbackCapture: { captureScreenshot: (o?: object) => Promise<{ dataUrl: string }> } }).FeedbackCapture;
    return (await cap.captureScreenshot({ scale: 1 })).dataUrl;
  });
  const px = await page.evaluate(async (src) => {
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
    const d = ctx.getImageData(200, 150, 1, 1).data;
    return { r: d[0]!, g: d[1]!, b: d[2]! };
  }, dataUrl);
  expect(px.r, `centre of the picture in the shot: rgb(${px.r},${px.g},${px.b})`).toBeGreaterThan(200);
  expect(px.g).toBeLessThan(60);
  expect(px.b).toBeLessThan(60);
});

test("a big page captures: the style sandbox can't swap its document mid-copy (0.5.0's 'didn't work this time')", async ({ page }) => {
  // 0.5.0 yielded to the event loop during the copy, and the library's lazily
  // made srcdoc sandbox committed its navigation mid-copy: its document had no
  // <body> for a moment, and every capture of a page big enough to yield
  // failed with "Cannot read properties of null (reading 'appendChild')".
  await page.setViewportSize({ width: 1200, height: 800 });
  // A plain grid of one tag never shows it: the library looks a tag's default
  // style up once, so the sandbox is only touched when a NEW tag appears.
  // Here new tags keep appearing after every 80-node pause, as on a real page.
  const TAGS = ["section", "article", "aside", "nav", "header", "footer", "figure", "h2", "h3", "p", "em", "strong", "small", "mark", "code", "pre", "blockquote", "ul", "li", "table", "tr", "td", "label", "button", "details", "summary", "time", "abbr", "cite", "address"];
  let html = "";
  for (let i = 0; i < 60; i++) {
    html += Array.from({ length: 80 }, (_, j) => `<span>s${i}-${j}</span>`).join("");
    const tag = TAGS[i % TAGS.length]!;
    html += `<${tag}>${tag} ${i}</${tag}>`;
  }
  await page.setContent(`<!doctype html><html><body style="margin:0;font:14px sans-serif">${html}</body></html>`);
  await page.addScriptTag({ path: CAPTURE_BUNDLE });
  const r = await page.evaluate(async () => {
    const cap = (window as unknown as { FeedbackCapture: { captureScreenshot: (o?: object) => Promise<{ dataUrl: string }>; isUsableScreenshot: (d: string) => boolean } }).FeedbackCapture;
    try {
      const shot = await cap.captureScreenshot({ scale: 1 });
      return { ok: true, usable: cap.isUsableScreenshot(shot.dataUrl), sandboxes: document.querySelectorAll("iframe[id^='__SANDBOX__']").length };
    } catch (error) {
      return { ok: false, message: String((error as Error)?.message ?? error) };
    }
  });
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true, usable: true });
  // and the sandbox is cleaned up after
  expect((r as { sandboxes?: number }).sandboxes).toBe(0);
});
