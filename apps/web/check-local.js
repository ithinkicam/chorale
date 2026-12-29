// Working on the app without a Mac beside it: everything is invented, and nothing asks for a real conversation.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import * as engines from "playwright";
import { createServer } from "vite";

let server, browser, origin;
before(async () => {
  delete process.env.WEB_BASE;
  server = await createServer({ root: fileURLToPath(new URL(".", import.meta.url)), logLevel: "error", server: { port: 0, host: "127.0.0.1" } });
  await server.listen();
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await engines[process.env.WEB_BROWSER ?? "chromium"].launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

for (const path of ["/", "/?live=true", "/?talk=true&agent=t9", "/preview"])
  test(`${path} opens the preview`, async () => {
    const page = await browser.newPage(), asked = [];
    page.on("request", (request) => asked.push(new URL(request.url()).pathname));
    await page.goto(origin + path);
    await page.locator("#nook").waitFor({ timeout: 20000 });
    assert.deepEqual([new URL(page.url()).pathname, await page.title()], ["/preview", "Chorale preview"]);
    assert.equal(await page.getByRole("button", { name: /^Live/ }).count(), 0);
    assert.deepEqual(asked.filter((path) => path.startsWith("/api/")), []);
    await page.close();
  });
