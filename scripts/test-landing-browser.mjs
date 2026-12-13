// Run against a local app build, exported Next.js build or the static preview.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const url = process.env.TEST_BASE_URL || "http://127.0.0.1:5173";
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) throw Error("Expected a local server.");
const output = process.env.TEST_OUTPUT_DIR;
if (output) mkdirSync(output, { recursive: true });
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--enable-unsafe-swiftshader"],
});
const errors = [];

async function checkHome(page) {
  await page.locator("canvas").waitFor();
  assert.equal(await page.locator("main").evaluate((el) => getComputedStyle(el).colorScheme), "light");
  assert.equal(
    await page.locator("header button, [data-theme-choice], footer, [data-bottom-bar]").count(),
    0,
  );
  assert.equal(await page.getByText(/重播动效|教学科研原型|结果需由专业医师复核/).count(), 0);
  assert.equal(await page.getByRole("button", { name: /暂停动效|恢复动效|深色模式|浅色模式/ }).count(), 0);
  assert.equal(await page.locator('a[href="/workbench"]').count(), 1);
}

async function openHome(fallback = false) {
  const page = await browser.newPage({
    colorScheme: "dark",
    viewport: { width: 1440, height: 900 },
    reducedMotion: fallback ? "reduce" : "no-preference",
  });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.addInitScript((forceFallback) => {
    localStorage.setItem("yuepiandazi-landing-theme", "dark");
    if (!forceFallback) return;
    const context = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type === "webgl2" ? null : context.call(this, type, ...args);
    };
  }, fallback);
  await page.goto(url);
  await checkHome(page);
  return page;
}

try {
  const page = await openHome();
  await page.emulateMedia({ colorScheme: "light" });
  await checkHome(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await checkHome(page);
  await page.waitForTimeout(1800);
  const views = [
    [1440, 900],
    [1024, 768],
    [768, 1024],
    [390, 844],
    [320, 568],
    [844, 390],
  ];
  for (const [width, height] of views) {
    await page.setViewportSize({ width, height });
    const layout = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll("main a"), (el) => el.getBoundingClientRect());
      return (
        document.documentElement.scrollWidth <= innerWidth &&
        links.every(
          (box, i) =>
            box.left >= 0 &&
            box.right <= innerWidth &&
            box.bottom <= innerHeight &&
            (i === 0 || box.top >= links[0].bottom),
        )
      );
    });
    assert(layout, "Layout at " + width);
    if (output && [1440, 390].includes(width)) {
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(output, "light" + width + ".png") });
    }
  }
  console.log("PASS light appearance, previous preference, no controls and six viewport sizes");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('a[href="/workbench"]').click();
  await page.waitForURL(url + "/workbench");
  await page.locator("input[type=file]").first().waitFor({ state: "attached" });
  assert.equal(
    await page.locator(".studio-workbench").evaluate((el) => getComputedStyle(el).colorScheme),
    "dark",
  );
  await page.goBack();
  await checkHome(page);
  await page.close();
  console.log("PASS workbench navigation, dark workbench and browser Back");
  const fallback = await openHome(true);
  const surface = fallback.locator("canvas");
  await fallback.waitForTimeout(450);
  assert(
    await surface.evaluate((c) =>
      c
        .getContext("2d")
        .getImageData(0, 0, c.width, c.height)
        .data.some((v) => v > 0),
    ),
  );
  const still = await surface.screenshot();
  await fallback.waitForTimeout(250);
  assert(still.equals(await surface.screenshot()), "Reduced motion should keep the silk still");
  await fallback.emulateMedia({ reducedMotion: "no-preference" });
  await fallback.waitForTimeout(450);
  assert(!still.equals(await surface.screenshot()), "Silk should animate again");
  assert.deepEqual(errors, []);
  console.log("PASS Canvas 2D fallback and reduced motion");
} finally {
  await browser.close();
}
