// Every preview opened as the phone opens it, in the server's own sandbox.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";

const dir = new URL("../../../../artifacts/phone/previews/", import.meta.url);
const names = (await readdir(dir)).filter((file) => file.endsWith(".page.html")).map((file) => file.replace(".page.html", ""));
const browser = await chromium.launch({ channel: "chrome" });
after(() => browser.close());
const rules = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'";

describe("Previews in the phone's sandbox", { timeout: 60000 }, () => {
  test("Every preview opens and runs in the phone's sandbox without a mistake", async (t) => {
    assert.ok(names.length > 5);
    await Promise.all(names.map((name) => t.test(name, async () => {
      const page = await (await browser.newContext({ viewport: { width: 390, height: 740 }, isMobile: true, hasTouch: true })).newPage(), errors = [], asked = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.route("**", async (route) => {
        const path = new URL(route.request().url()).pathname, inside = path.endsWith(`/previews/${name}/page`);
        if (!inside && !path.endsWith("/previews/" + name)) return asked.push(path), route.fulfill({ status: 404 });
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          headers: { "Content-Security-Policy": inside ? "sandbox allow-scripts allow-forms; " + rules : "frame-src 'self'; " + rules },
          body: await readFile(new URL(name + (inside ? ".page.html" : ".html"), dir)),
        });
      });
      await page.goto("https://chorale.test/chorale/previews/" + name);
      await page.frameLocator("iframe").locator("h1, h2, button").first().waitFor({ timeout: 10000 });
      await page.waitForTimeout(500);
      assert.deepEqual([errors, asked], [[], []]);
      await page.context().close();
    })));
  });
});
