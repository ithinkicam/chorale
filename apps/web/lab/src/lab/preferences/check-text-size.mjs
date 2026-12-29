import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, URL } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import react from "@vitejs/plugin-react";
import { chromium } from "playwright";
import { build } from "vite";

const labRoot = fileURLToPath(new URL("../../..", import.meta.url));
const shotsDir = process.env.TEXT_SIZE_SHOTS || join(tmpdir(), "chorale-text-size-shots");

let tempDir;
let outDir;
let server;
let browser;
let origin;

const harnessHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="icon" href="data:," />
    <title>Text size preference check</title>
    <style>
      :root {
        --c-background: #100e24;
        --c-panel: #1c1936;
        --c-text: #faf7ff;
        --c-muted: #ccc5eb;
        --c-line: #786f9d;
        --c-accent: #c4adff;
        --c-action: #8deacb;
        --c-onAction: #13112a;
        --c-focus: #ffe68e;
        --c-selected: #39305a;
      }
      * { box-sizing: border-box; }
      html { color-scheme: dark; font-size: 18px; }
      body {
        margin: 0;
        padding: 1rem;
        background: var(--c-background);
        color: var(--c-text);
        font-family: ui-monospace, Menlo, monospace;
      }
      main {
        max-width: 24rem;
        margin: 0 auto;
        padding: 1rem;
        border: 1px solid var(--c-line);
        border-radius: 18px;
        background: var(--c-panel);
      }
      h1 { font-size: 1.1rem; margin: 0 0 0.75rem; }
      p { font-size: 1rem; line-height: 1.48; margin: 0.75rem 0 0; }
    </style>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./main.tsx"></script>
  </body>
</html>
`;

const harnessEntry = `import React from "react";
import { createRoot } from "react-dom/client";
import { TextSizeControls } from "@/lab/preferences";

createRoot(document.getElementById("root")!).render(
  <main>
    <h1>Settings</h1>
    <TextSizeControls />
    <p>Sample reply line so reading scale is obvious at every step.</p>
  </main>,
);
`;

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

before(async () => {
  mkdirSync(shotsDir, { recursive: true });
  tempDir = mkdtempSync(join(tmpdir(), "chorale-text-size-"));
  outDir = join(tempDir, "dist");
  const entryId = join(labRoot, "__text-size-harness__.tsx");
  await build({
    root: labRoot,
    configFile: false,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [
      {
        name: "text-size-harness",
        resolveId(id) {
          if (id === entryId) return entryId;
        },
        load(id) {
          if (id === entryId) return harnessEntry;
        },
      },
      react(),
    ],
    resolve: {
      alias: {
        "@": join(labRoot, "src"),
      },
    },
    build: {
      outDir,
      emptyOutDir: true,
      lib: {
        entry: entryId,
        formats: ["es"],
        fileName: () => "harness.js",
        cssFileName: "harness",
      },
    },
  });
  writeFileSync(
    join(outDir, "index.html"),
    harnessHtml
      .replace("</head>", '  <link rel="stylesheet" href="./harness.css" />\n  </head>')
      .replace("./main.tsx", "./harness.js"),
  );

  server = createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const rel = pathname === "/" ? "index.html" : normalize(pathname.replace(/^\/+/, ""));
    const file = join(outDir, rel);
    try {
      const body = readFileSync(file);
      res
        .writeHead(200, { "Content-Type": mime[extname(file)] ?? "application/octet-stream" })
        .end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ channel: "chrome" });
});

after(async () => {
  await browser?.close();
  server?.close();
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
});

async function openAt(width, height, initFn, initArg) {
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  if (initFn) await page.addInitScript(initFn, initArg);
  await page.goto(origin + "/");
  await page.getByRole("group", { name: "Text size" }).waitFor();
  return { page, context, errors };
}

for (const [width, height] of [[320, 640], [390, 740]]) {
  test(`steps, persists, fits and passes axe at ${width}px`, async () => {
    const { page, context, errors } = await openAt(width, height);
    const group = page.getByRole("group", { name: "Text size" });
    const smaller = page.getByRole("button", { name: "Smaller text" });
    const larger = page.getByRole("button", { name: "Larger text" });
    const value = group.locator("output");

    const checkLayout = async (expected) => {
      assert.equal(await value.textContent(), `${expected} px`);
      assert.equal(
        await page.evaluate(() => document.documentElement.style.fontSize),
        `${expected}px`,
      );
      const overflows = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      assert.equal(overflows, false, `horizontal overflow at ${width}px / ${expected}px`);
      for (const btn of [smaller, larger]) {
        const box = await btn.boundingBox();
        assert.ok(box && box.width >= 46 && box.height >= 46, `tap target too small at ${expected}px`);
      }
      const smallerBox = await smaller.boundingBox();
      const valueBox = await value.boundingBox();
      const largerBox = await larger.boundingBox();
      assert.ok(smallerBox && valueBox && largerBox, `missing control box at ${expected}px`);
      const centerY = (b) => b.y + b.height / 2;
      assert.ok(
        Math.abs(centerY(smallerBox) - centerY(largerBox)) < 4 &&
          Math.abs(centerY(smallerBox) - centerY(valueBox)) < 4,
        `controls wrapped onto multiple lines at ${width}px / ${expected}px`,
      );
    };

    await checkLayout(20);
    await smaller.click();
    await checkLayout(17);
    assert.equal(await smaller.isDisabled(), true);

    await larger.focus();
    await page.keyboard.press("Enter");
    await checkLayout(20);
    await page.keyboard.press("Space");
    await checkLayout(23);
    await larger.click();
    await checkLayout(26);
    await larger.click();
    await checkLayout(30);
    assert.equal(await larger.isDisabled(), true);

    assert.equal(await page.evaluate(() => localStorage.getItem("choraleSize")), "30");

    const axe = await new AxeBuilder({ page }).analyze();
    assert.deepEqual(axe.violations, [], JSON.stringify(axe.violations));

    await page.screenshot({ path: join(shotsDir, `text-size-${width}-30.png`) });

    await page.reload();
    await page.getByRole("group", { name: "Text size" }).waitFor();
    await checkLayout(30);

    await smaller.click();
    await smaller.click();
    await smaller.click();
    await checkLayout(20);
    await page.screenshot({ path: join(shotsDir, `text-size-${width}-20.png`) });

    assert.deepEqual(errors, []);
    await context.close();
  });
}

test("preserves legacy choraleSize values and falls back cleanly on invalid ones", async () => {
  for (const stored of ["17", "20", "23", "26", "30"]) {
    const { page, context, errors } = await openAt(
      320,
      640,
      (val) => localStorage.setItem("choraleSize", val),
      stored,
    );
    assert.equal(await page.locator("output").textContent(), `${stored} px`);
    assert.equal(await page.evaluate(() => document.documentElement.style.fontSize), `${stored}px`);
    assert.deepEqual(errors, []);
    await context.close();
  }

  for (const bad of ["99", "0", "", "big", "NaN"]) {
    const { page, context, errors } = await openAt(
      320,
      640,
      (val) => localStorage.setItem("choraleSize", val),
      bad,
    );
    assert.equal(await page.locator("output").textContent(), "20 px");
    assert.equal(await page.evaluate(() => document.documentElement.style.fontSize), "20px");
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test("still works when storage is blocked and syncs across storage events", async () => {
  const blocked = await openAt(320, 640, () => {
    const fail = () => {
      throw new DOMException("blocked", "SecurityError");
    };
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get: fail,
    });
  });
  await blocked.page.getByRole("button", { name: "Larger text" }).click();
  assert.equal(await blocked.page.locator("output").textContent(), "23 px");
  assert.equal(await blocked.page.evaluate(() => document.documentElement.style.fontSize), "23px");
  assert.deepEqual(blocked.errors, []);
  await blocked.context.close();

  const synced = await openAt(390, 740);
  await synced.page.evaluate(() => {
    localStorage.setItem("choraleSize", "26");
    window.dispatchEvent(
      new StorageEvent("storage", { key: "choraleSize", newValue: "26" }),
    );
  });
  assert.equal(await synced.page.locator("output").textContent(), "26 px");
  assert.equal(await synced.page.evaluate(() => document.documentElement.style.fontSize), "26px");
  assert.deepEqual(synced.errors, []);
  await synced.context.close();
});
