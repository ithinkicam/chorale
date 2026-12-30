// Standalone headless Playwright check for src/app/nook at 320px and 390px viewports.
// Uses an inline Vite dev server so no shared app routes or config files are touched.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { chromium } from "playwright";
import { createServer } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "../../..");
const repoRoot = path.resolve(webRoot, "../..");
const shotsDir = "/tmp/chorale-nook-check";
const html = `<!doctype html>
<html lang="en" class="dark">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <title>Nook standalone check</title>
    <link rel="stylesheet" href="/src/style.css" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/app/nook/check-harness.tsx"></script>
  </body>
</html>`;

let server;
let browser;
let origin;

const nookEl = (page) => page.locator("[data-slot='nook']");
const inked = (page) =>
  nookEl(page).evaluate((el) => {
    const { data } = el.getContext("2d").getImageData(0, 0, el.width, el.height);
    return data.filter((_, i) => i % 4 === 3 && data[i]).length;
  });
const pixels = (page) => nookEl(page).evaluate((el) => el.toDataURL());

async function openHarness(width, height, { reducedMotion = "no-preference", scale = 2 } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: scale,
    reducedMotion,
    isMobile: true,
    hasTouch: true,
  });
  await context.addInitScript(() => {
    window.__nookDraws = 0;
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (this.canvas?.dataset?.slot === "nook") window.__nookDraws += 1;
      return clear.apply(this, args);
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await page.goto(`${origin}/__nook_check__.html`);
  await page.waitForFunction(() => Boolean(window.nookHarness));
  return { page, context, errors };
}

before(async () => {
  await mkdir(shotsDir, { recursive: true });
  server = await createServer({
    configFile: false,
    root: webRoot,
    logLevel: "error",
    plugins: [
      react(),
      tailwindcss(),
      {
        name: "nook-check-html",
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url?.split("?")[0] !== "/__nook_check__.html") return next();
            res.setHeader("content-type", "text/html; charset=utf-8");
            res.end(await vite.transformIndexHtml(req.url, html));
          });
        },
      },
    ],
    resolve: { alias: { "@": path.join(webRoot, "src") } },
    server: { host: "127.0.0.1", port: 0, fs: { allow: [repoRoot] } },
  });
  await server.listen();
  const address = server.httpServer.address();
  origin = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
  await server?.close();
});

describe("Nook reusable component", () => {
  test("nook.css is scoped to .chorale-nook-* classes with no global selectors", async () => {
    const css = await readFile(path.join(here, "nook.css"), "utf8");
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    assert.ok(!stripped.includes("#nook"), "must not use #nook ID selector");
    assert.ok(!stripped.includes("#app"), "must not use #app ID selector");
    assert.ok(!/(^|[}\s,])footer[\s{.#>]/m.test(stripped), "must not target global footer element");
    assert.ok(stripped.includes(".chorale-nook-figure"), "defines scoped figure class");
    assert.ok(stripped.includes(".chorale-nook-clearance"), "defines scoped clearance class");
  });

  for (const [label, width, height, scale] of [
    ["390", 390, 740, 3],
    ["320", 320, 640, 2],
  ]) {
    test(`seats cleanly, clears last line, and covers no controls at ${label}px`, async () => {
      const { page, context, errors } = await openHarness(width, height, { scale });
      await nookEl(page).waitFor();
      assert.ok((await inked(page)) > 1500, "singer pixels are painted");
      assert.equal(await nookEl(page).getAttribute("aria-hidden"), "true");
      assert.equal(await nookEl(page).evaluate((el) => getComputedStyle(el).pointerEvents), "none");

      const layout = await page.evaluate(() => {
        const fig = document.querySelector("[data-slot='nook']").getBoundingClientRect();
        const box = document.querySelector("textarea").getBoundingClientRect();
        const send = document.querySelector("button[type='submit']").getBoundingClientRect();
        const last = document.querySelector("[data-message-id='10'] [data-slot='bubble-content']").getBoundingClientRect();
        const scale = fig.width / 88;
        const bodyBottom = fig.bottom - 17 * scale;
        const dots = scale * devicePixelRatio;
        const overlapsSend = !(send.left >= fig.right || fig.left >= send.right || send.top >= fig.bottom || fig.top >= send.bottom);
        return {
          fig,
          box,
          last,
          bodyBottom,
          dots,
          overlapsSend,
          overflow: document.documentElement.scrollWidth > innerWidth,
        };
      });

      assert.ok(Math.abs(layout.dots - Math.round(layout.dots)) < 0.01 && layout.dots >= 1, `whole screen pixels: ${layout.dots}`);
      assert.ok(Math.abs(layout.bodyBottom - layout.box.top) <= 2, `body sits on textarea top: ${layout.bodyBottom} vs ${layout.box.top}`);
      assert.equal(layout.overlapsSend, false, "figure must not cover Send");
      assert.equal(layout.overflow, false, "no horizontal overflow");
      assert.ok(layout.last.bottom <= layout.fig.top + 1, `last line clears figure: ${layout.last.bottom} <= ${layout.fig.top}`);
      await page.screenshot({ path: path.join(shotsDir, `seated-${label}.png`) });
      assert.deepEqual(errors, []);
      await context.close();
    });

    test(`handles delivery events, reduced motion, short viewport, and words-only at ${label}px`, async () => {
      const { page, context, errors } = await openHarness(width, height);
      await nookEl(page).waitFor();
      const rest = await pixels(page);
      await page.evaluate(() => {
        window.__nookDraws = 0;
        window.nookHarness.deliver({ id: "e1", kind: "submitted" });
        window.nookHarness.deliver({ id: "e1", kind: "queued" });
      });
      await page.waitForTimeout(250);
      assert.equal(await nookEl(page).getAttribute("data-looking"), null, "submitted/queued stay still");
      assert.equal(await page.evaluate(() => window.__nookDraws), 0);

      // Same id transitioning to confirmed plays exactly once.
      await page.evaluate(() => window.nookHarness.deliver({ id: "e1", kind: "confirmed" }));
      await page.locator("[data-slot='nook'][data-looking]").waitFor();
      // The pink ribbon moves up four pixels with the book, then returns to rest.
      await page.waitForFunction(() => {
        const canvas = document.querySelector("[data-slot=nook]");
        const [r, g, b] = canvas.getContext("2d").getImageData(51, 59, 1, 1).data;
        return r === 255 && g === 100 && b === 132;
      }, null, { timeout: 3000 });
      assert.notEqual(await pixels(page), rest, "figure changes frame while looking");
      await page.screenshot({ path: path.join(shotsDir, `looking-${label}.png`) });
      await page.locator("[data-slot='nook']:not([data-looking])").waitFor({ timeout: 4000 });
      assert.equal(await pixels(page), rest, "figure returns to resting frame");

      // Re-passing the same event id does not replay.
      await page.evaluate(() => {
        window.__nookDraws = 0;
        window.nookHarness.deliver({ id: "e1", kind: "confirmed" });
      });
      await page.waitForTimeout(250);
      assert.equal(await page.evaluate(() => window.__nookDraws), 0, "duplicate event id ignored");

      // Typing settles an active look immediately.
      await page.evaluate(() => window.nookHarness.deliver({ id: "e2", kind: "delivered" }));
      await page.locator("[data-slot='nook'][data-looking]").waitFor();
      await page.getByRole("textbox").pressSequentially("a");
      assert.equal(await nookEl(page).getAttribute("data-looking"), null, "typing ends look");
      assert.equal(await pixels(page), rest);

      // Short viewport unseats nook and allows fallback portrait glance.
      await page.setViewportSize({ width, height: 260 });
      await nookEl(page).waitFor({ state: "detached" });
      const fallback = page.locator("[data-slot='fallback-portrait']");
      await fallback.waitFor();
      await fallback.evaluate((img) => img.decode());
      await page.evaluate(() => window.nookHarness.scrollToEnd());
      await page.evaluate(() => window.nookHarness.deliver({ id: "e3", kind: "confirmed" }));
      await page.waitForFunction(() => Boolean(document.querySelector("[data-slot='fallback-portrait']")?.style.content));
      await page.setViewportSize({ width, height });
      await nookEl(page).waitFor();

      // Reading earlier stays put across short-viewport leave and re-seat.
      await page.evaluate(() => window.nookHarness.scrollToTop());
      await page.waitForTimeout(100);
      await page.setViewportSize({ width, height: 260 });
      await nookEl(page).waitFor({ state: "detached" });
      await page.setViewportSize({ width, height });
      await nookEl(page).waitFor();
      const scrollAfterRestore = await page.locator("[aria-label='Conversation with Fern']").evaluate((el) => el.scrollTop);
      assert.ok(scrollAfterRestore < 10, `reader scrolled up stays put: scrollTop=${scrollAfterRestore}`);

      // Words-only unmounts nook, clears spacing, and suppresses delivery looks without replaying stale ids.
      await page.evaluate(() => window.nookHarness.setWordsOnly(true));
      await nookEl(page).waitFor({ state: "detached" });
      assert.equal(await page.locator("[data-slot='fallback-portrait']").count(), 0);
      assert.equal(await page.evaluate(() => window.nookHarness.state().clearancePx), 0);
      assert.equal(await page.evaluate(() => window.nookHarness.state().ledgeBorderPx), 0);
      await page.evaluate(() => {
        window.__nookDraws = 0;
        window.nookHarness.deliver({ id: "e4", kind: "confirmed" });
      });
      await page.waitForTimeout(200);
      await page.evaluate(() => window.nookHarness.setWordsOnly(false));
      await nookEl(page).waitFor();
      await page.waitForTimeout(250);
      assert.equal(await nookEl(page).getAttribute("data-looking"), null, "stale words-only event does not replay");

      // Footer placement shifts anchor without textarea border, and unknown portrait unseats.
      await page.evaluate(() => window.nookHarness.setPlacement("footer"));
      await page.locator("[data-slot='nook'][data-placement='footer']").waitFor();
      assert.equal(await page.evaluate(() => window.nookHarness.state().ledgeBorderPx), 0);
      await page.evaluate(() => window.nookHarness.setPortrait("api/faces/unknown.svg"));
      await nookEl(page).waitFor({ state: "detached" });

      assert.deepEqual(errors, []);
      await context.close();
    });

    test(`stays still with reduced motion at ${label}px`, async () => {
      const { page, context, errors } = await openHarness(width, height, { reducedMotion: "reduce" });
      await nookEl(page).waitFor();
      await page.evaluate(() => {
        window.__nookDraws = 0;
        window.nookHarness.deliver({ id: "rm1", kind: "confirmed" });
      });
      await page.waitForTimeout(350);
      assert.equal(await nookEl(page).getAttribute("data-looking"), null);
      assert.equal(await page.evaluate(() => window.__nookDraws), 0);
      assert.deepEqual(errors, []);
      await context.close();
    });
  }
});
