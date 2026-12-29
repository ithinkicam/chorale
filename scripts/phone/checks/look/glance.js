// The singer's glance, on its own page at the sizes the phone uses.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, describe, test } from "node:test";
import { chromium } from "playwright";
import { faceSvg } from "../../../../shared/choir/faces.js";

const code = (await readFile(new URL("../../../../mobile/attention/glance.js", import.meta.url), "utf8")).replace(/^export /gm, "");
const policy = "default-src 'none'; connect-src 'self'; img-src 'self' data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'";
const page = `<!doctype html><style>body{margin:20px;background:#16132d;color:#fff}img{display:block;image-rendering:pixelated;aspect-ratio:1}</style>
<img id="face" alt=""><p id="under">Under</p><script>${code}</script>`;
const ids = ["200000-claude-done-603995", "513110-codex-working-603995", "031001-antigravity-idle-603995", "442100-opencode-waiting-603995"];

describe("The glance", { concurrency: 3, timeout: 60000 }, () => {
  let browser;
  before(async () => (browser = await chromium.launch({ channel: "chrome" })));
  after(() => browser.close());

  async function open(id = ids[0], { size = 52, ...options } = {}) {
    const context = await browser.newContext({ viewport: { width: 390, height: 300 }, deviceScaleFactor: 3, ...options });
    const tab = await context.newPage(), asked = [], errors = [];
    tab.on("pageerror", (error) => errors.push(error.message));
    tab.on("console", (message) => message.type() === "error" && errors.push(message.text()));
    await context.route("**/*", (route) => {
      const { pathname } = new URL(route.request().url());
      asked.push(pathname);
      if (pathname === "/") return route.fulfill({ contentType: "text/html", headers: { "Content-Security-Policy": policy }, body: page });
      const svg = faceSvg(pathname.slice(1, -4));
      return svg ? route.fulfill({ contentType: "image/svg+xml", body: svg }) : route.fulfill({ status: 404 });
    });
    await tab.goto("https://chorale.test/");
    await tab.evaluate(async ([id, size]) => {
      const img = document.querySelector("#face");
      img.style.width = size + "px";
      img.src = id + ".svg";
      await img.decode().catch(() => {});
      // Every change to the portrait's one inline style, as it happens.
      window.seen = [];
      new MutationObserver(() => window.seen.push(img.style.content ? "drawn" : "own")).observe(img, { attributeFilter: ["style"] });
    }, [id, size]);
    asked.length = 0;
    const face = tab.locator("#face");
    const close = async () => (assert.deepEqual(errors, []), context.close());
    return { tab, face, asked, close, shot: () => face.screenshot(), seen: () => tab.evaluate(() => window.seen) };
  }
  const ended = (tab) => tab.waitForFunction(() => window.seen.at(-1) === "own");
  const lookingUp = (tab) => tab.waitForFunction(() => window.seen.length === 2);

  for (const id of ids)
    test(`It plays once and leaves the portrait as it was: ${id}`, async () => {
      const { tab, asked, shot, seen, close } = await open(id);
      const layout = () => tab.evaluate(() => JSON.stringify(["#face", "#under"].map((s) => document.querySelector(s).getBoundingClientRect())));
      const [was, stood, src] = [await shot(), await layout(), await tab.evaluate(() => face.src)];
      await tab.evaluate(() => void glance(face));
      await lookingUp(tab);
      assert.notDeepEqual(await shot(), was, "she can see it");
      assert.equal(await layout(), stood);
      assert.equal(await tab.evaluate(() => face.src), src);
      await ended(tab);
      assert.deepEqual(await shot(), was);
      assert.deepEqual(await seen(), ["drawn", "drawn", "drawn", "own"]);
      assert.deepEqual(asked, []);
      await close();
    });

  test("Only the eyes change, at each size the phone uses", async () => {
    for (const size of [45, 52, 74, 192]) {
      const { tab, shot, close } = await open(ids[1], { size });
      const was = await shot();
      await tab.evaluate(() => void glance(face));
      await lookingUp(tab);
      const changed = await tab.evaluate(async (shots) => {
        const [a, b] = await Promise.all(shots.map(async (shot) => {
          const img = Object.assign(new Image(), { src: "data:image/png;base64," + shot });
          await img.decode();
          const canvas = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height }), c = canvas.getContext("2d");
          c.drawImage(img, 0, 0);
          return c.getImageData(0, 0, img.width, img.height);
        }));
        let [left, top, right, bottom] = [48, 48, 0, 0];
        for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) {
          const x = (((i >> 2) % a.width) / a.width) * 48, y = (Math.floor((i >> 2) / a.width) / a.height) * 48;
          [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)];
        }
        return [left, top, right, bottom];
      }, [was, await shot()].map((png) => png.toString("base64")));
      assert.ok(changed[0] >= 15.5 && changed[1] >= 18.5 && changed[2] <= 30.5 && changed[3] <= 25.5, size + ": " + changed);
      await close();
    }
  });

  test("Stopping puts the portrait back at once, and stopping again is harmless", async () => {
    const { tab, shot, seen, close } = await open();
    const was = await shot();
    await tab.evaluate(() => void (window.stop = glance(face)));
    await lookingUp(tab);
    await tab.evaluate(() => (stop(), stop()));
    assert.deepEqual(await shot(), was);
    // Stopped before its pictures are ready, it never starts.
    await tab.evaluate(async () => { window.seen.length = 0; glance(face)(); await new Promise((r) => setTimeout(r, 200)); });
    assert.deepEqual((await seen()).filter((one) => one === "drawn"), []);
    await close();
  });

  test("A second glance replaces the first", async () => {
    const { tab, seen, close } = await open();
    await tab.evaluate(() => void (window.first = glance(face)));
    await lookingUp(tab);
    await tab.evaluate(() => { window.seen.length = 0; glance(face); });
    await tab.waitForFunction(() => window.seen.length === 2);
    await tab.evaluate(() => first());
    await tab.waitForFunction(() => window.seen.length === 5);
    assert.deepEqual(await seen(), ["own", "drawn", "drawn", "drawn", "own"]);
    await close();
  });

  test("A portrait that changes or leaves partway is never drawn over", async () => {
    const { tab, seen, close } = await open();
    await tab.evaluate(() => void glance(face));
    await lookingUp(tab);
    await tab.evaluate(async (id) => { face.src = id + ".svg"; await face.decode(); await new Promise(requestAnimationFrame); }, ids[1]);
    assert.deepEqual(await seen(), ["drawn", "drawn", "own"], "the new picture shows as soon as it is there");
    await tab.evaluate(async () => { await face.decode(); window.gone = face; glance(gone); gone.remove(); await new Promise((r) => setTimeout(r, 200)); });
    assert.equal(await tab.evaluate(() => gone.style.content), "");
    await close();
  });

  test("Reduced motion, a missing picture, a letter and an unknown face stay still", async () => {
    for (const [id, options] of [[ids[0], { reducedMotion: "reduce" }], ["200000-claude-done-603995-deadpan", {}]]) {
      const { tab, seen, close } = await open(id, options);
      await tab.evaluate(async () => { glance(face)(); glance(face); await new Promise((r) => setTimeout(r, 200)); });
      assert.deepEqual((await seen()).filter((one) => one === "drawn"), []);
      await close();
    }
    const { tab, close } = await open();
    await tab.evaluate(async () => { for (const none of [new Image(), document.createElement("span"), null]) glance(none)(); });
    await close();
  });
});
