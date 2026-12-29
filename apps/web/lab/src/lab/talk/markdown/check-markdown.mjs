import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, URL } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import react from "@vitejs/plugin-react";
import * as engines from "playwright";
import { build } from "vite";

const engine = process.env.LAB_BROWSER ?? "chromium";

const labRoot = fileURLToPath(new URL("../../../..", import.meta.url));
const repoRoot = join(labRoot, "../../..");
const markdownFixture = readFileSync(join(repoRoot, "tests/fixtures/markdown.md"), "utf8");
const shotsDir = process.env.MARKDOWN_SHOTS || join(tmpdir(), "chorale-markdown-shots");

function buildPhoneMarkdownScript() {
  const read = (rel) => readFileSync(join(repoRoot, rel), "utf8");
  return [
    "const { blocksOf } = (() => {",
    read("shared/conversation/blocks.js").replace(/^export /gm, ""),
    "return { blocksOf }; })();",
    "const { withEmoji } = (() => {",
    read("shared/conversation/emoji.js").replace(/^export /gm, ""),
    "return { withEmoji }; })();",
    "const { math } = (() => {",
    read("shared/conversation/math.js").replace(/^export /gm, ""),
    "return { math }; })();",
    "const { plainer } = (() => {",
    read("shared/conversation/plainer.js").replace(/^import .*$/gm, "").replace(/^export /gm, ""),
    "return { plainer }; })();",
    "const marked = ((module) => { const exports = module.exports;",
    read("vendor/marked/marked.umd.js"),
    "return module.exports; })({ exports: {} });",
    read("mobile/markdown.js"),
    "window.__phoneDocumentOf = documentOf;",
    "window.__phoneLinked = linked;",
  ].join("\n");
}

let tempDir;
let outDir;
let devOutDir;
let server;
let browser;
let origin;

const harnessHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="icon" href="data:," />
    <title>Markdown message check</title>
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
      html { color-scheme: dark; font-size: 20px; }
      body {
        margin: 0;
        padding: 12px;
        background: var(--c-background);
        color: var(--c-text);
        font-family: ui-monospace, Menlo, monospace;
      }
      main {
        display: flex;
        flex-direction: column;
        gap: 12px;
        max-width: 48rem;
        margin: 0 auto;
      }
      h1 {
        font-size: 1.1rem;
        margin: 0;
      }
      .bubble {
        max-width: 92%;
        min-width: 0;
        padding: 10px 12px;
        border-radius: 12px;
        background: var(--c-panel);
        line-height: 1.5;
        font-size: 1rem;
        overflow: hidden;
      }
      .bubble--user {
        align-self: flex-end;
        background: var(--c-selected);
      }
    </style>
  </head>
  <body>
    <main>
      <h1>Conversation</h1>
      <div id="root"></div>
      <div class="bubble"><p id="phone-row" data-turn="phone-t1"></p></div>
    </main>
    <script src="./phone-md.js"></script>
    <script type="module" src="./main.tsx"></script>
  </body>
</html>
`;

const harnessEntry = `import React from "react";
import { createRoot } from "react-dom/client";
import { MessageBody } from "@/lab/talk/markdown";
import { passageOf, rangeOf } from "../../../mobile/attention/stand/passage.js";

declare global {
  interface Window {
    __markdownHarness?: {
      render: (props: { text: string; isUser?: boolean; interactiveFiles?: boolean; wrapper?: "p" | "div" }) => void;
      openedFiles: string[];
      xssCount: number;
      passageOf: typeof passageOf;
      rangeOf: typeof rangeOf;
    };
  }
}

const root = createRoot(document.getElementById("root")!);

window.__markdownHarness = {
  openedFiles: [],
  xssCount: 0,
  passageOf,
  rangeOf,
  render({ text, isUser = false, interactiveFiles = false, wrapper = "div" }) {
    const onOpenFile = interactiveFiles
      ? (path: string) => window.__markdownHarness!.openedFiles.push(path)
      : undefined;
    const inner = <MessageBody text={text} isUser={isUser} onOpenFile={onOpenFile} />;
    root.render(
      <div className={isUser ? "bubble bubble--user" : "bubble"}>
        {wrapper === "div" ? <div data-turn="t1">{inner}</div> : <p data-turn="t1">{inner}</p>}
      </div>,
    );
  },
};
`;

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

async function buildHarness(targetDir, mode) {
  const entryId = join(labRoot, "__markdown-harness__.tsx");
  await build({
    root: labRoot,
    configFile: false,
    mode,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify(mode) },
    plugins: [
      {
        name: "markdown-harness",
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
      outDir: targetDir,
      emptyOutDir: true,
      lib: {
        entry: entryId,
        formats: ["es"],
        fileName: () => "harness.js",
        cssFileName: "harness",
      },
    },
  });
  writeFileSync(join(targetDir, "phone-md.js"), buildPhoneMarkdownScript());
  writeFileSync(
    join(targetDir, "index.html"),
    harnessHtml
      .replace("</head>", '  <link rel="stylesheet" href="./harness.css" />\n  </head>')
      .replace("./main.tsx", "./harness.js"),
  );
}

before(async () => {
  mkdirSync(shotsDir, { recursive: true });
  tempDir = mkdtempSync(join(tmpdir(), "chorale-markdown-"));
  outDir = join(tempDir, "dist");
  devOutDir = join(tempDir, "dist-dev");
  await buildHarness(outDir, "production");
  await buildHarness(devOutDir, "development");

  server = createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const isDev = pathname.startsWith("/dev/");
    const stripped = isDev ? pathname.slice(4) : pathname;
    const rel = stripped === "/" ? "index.html" : normalize(stripped.replace(/^\/+/, ""));
    const file = join(isDev ? devOutDir : outDir, rel);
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
  browser = await engines[engine].launch();
});

after(async () => {
  await browser?.close();
  server?.close();
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
});

async function openAt(width, height, fontSize = 20, path = "/") {
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
  });
  const page = await context.newPage();
  const errors = [];
  const warnings = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
    if (msg.type() === "warning") warnings.push(msg.text());
  });
  await page.goto(origin + path);
  await page.waitForFunction(() => !!window.__markdownHarness);
  await page.evaluate((px) => {
    document.documentElement.style.fontSize = `${px}px`;
  }, fontSize);
  return { page, context, errors, warnings };
}

for (const [width, height, fontSize] of [[320, 640, 20], [320, 640, 30], [390, 740, 20]]) {
  test(`renders markdown fixture with Midnight highlighting and passes axe at ${width}px / ${fontSize}px`, async () => {
    const { page, context, errors } = await openAt(width, height, fontSize);
    await page.evaluate((text) => window.__markdownHarness.render({ text }), markdownFixture);
    await page.locator(".chorale-md hr").first().waitFor();

    // Note: @tanstack/markdown 1.2.4 supports ATX headings (#), not setext underlines (---).
    assert.deepEqual(
      await page.getByRole("heading", { name: /heading/i }).allTextContents(),
      ["Heading one"],
    );
    // TanStack Highlight emits semantic th-* token spans styled by build-time Midnight CSS.
    assert.ok(await page.locator(".chorale-md pre.tm-code .th-keyword").count() >= 1);
    assert.equal(
      await page.locator(".chorale-md").evaluate((el) => getComputedStyle(el).getPropertyValue("--th-background").trim()),
      "#100e24",
    );
    assert.ok(
      await page.locator(".chorale-md pre.tm-code .th-keyword").first().evaluate((el) => getComputedStyle(el).color),
      "rgb(255, 207, 155)",
    );

    const texts = (sel) => page.locator(".chorale-md " + sel).allInnerTexts();
    assert.deepEqual(await texts("em"), ["italic", "both", "italic too", "emphasis"]);
    assert.deepEqual(await texts("del"), ["struck", "x"]);
    assert.equal(
      await page.getByRole("link", { name: "the docs" }).getAttribute("rel"),
      "noopener noreferrer",
    );
    assert.equal(
      await page.getByRole("link", { name: "the docs" }).getAttribute("target"),
      "_blank",
    );
    assert.equal(
      await page.getByRole("link", { name: "Image: Badge" }).getAttribute("href"),
      "https://example.test/page",
    );
    assert.deepEqual(await texts(".file"), ["build.js", "here", "half"]);
    assert.equal(await page.locator(".chorale-md ol[start='3'] > li").count(), 2);
    assert.equal(await page.locator(".chorale-md ul ul ol li").innerText(), "Deep");
    assert.equal(await page.getByRole("img", { name: "Done", exact: true }).count(), 1);
    assert.equal(await page.getByRole("img", { name: "To do" }).count(), 1);
    assert.equal(await page.locator(".chorale-md blockquote blockquote").innerText(), "nested");
    assert.deepEqual(
      await page.locator(".chorale-md th").evaluateAll((all) => all.map((el) => el.style.textAlign)),
      ["left", "center", "right"],
    );
    assert.equal(await page.locator(".chorale-md :is(script, img)").count(), 0);
    // Unsafe links must never produce an anchor with javascript:.
    assert.equal(await page.locator('.chorale-md a[href*="javascript:"]').count(), 0);

    const bodyText = (await page.locator(".chorale-md").innerText()).replace(/\s+/g, " ");
    for (const expected of [
      "Image: shot (/tmp/shot.png)",
      "here (docs/a.md), half (docs/50%.md)",
      "const a = `x` > 5;",
      "indented code",
      // Note: @tanstack/markdown 1.2.4 parses leading ">=" as a blockquote.
      "= 5 stays",
    ]) {
      assert.ok(bodyText.includes(expected), `missing: ${expected}`);
    }

    const overflows = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    assert.equal(overflows, false, `horizontal overflow at ${width}px / ${fontSize}px`);

    const axe = await new AxeBuilder({ page }).analyze();
    assert.deepEqual(axe.violations, [], JSON.stringify(axe.violations));

    if (fontSize === 20) {
      await page.screenshot({ path: join(shotsDir, `markdown-${width}.png`), fullPage: true });
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test("blocks raw HTML, unsafe schemes, credentials, and renders local files safely", async () => {
  const { page, context, errors } = await openAt(390, 740);
  const nasty = [
    '<script>window.__markdownHarness.xssCount++</script>',
    '<img src="x" onerror="window.__markdownHarness.xssCount++" />',
    '<svg onload="window.__markdownHarness.xssCount++"></svg>',
    '<a href="javascript:alert(1)">raw anchor</a>',
    '[bad1](javascript:alert(1))',
    '[bad2](data:text/html,<script>alert(1)</script>)',
    '[bad3](vbscript:msgbox(1))',
    '[bad4](&#106;avascript:alert(1))',
    '[insecure](http://example.test/plain)',
    'Plain http://example.test/bare link.',
    '[cred](https://user:pass@example.test/secret)',
    'Mail mailto:hello@example.test and plain hello@example.test.',
    'Check docs/plan.md:12 and `notes/todo.txt#next` and [guide](file:///Users/demo/guide.md).',
    '> [!NOTE]\n> Callout body.',
    '```mermaid\nflowchart LR\n  A --> B\n```',
    '```ts\nconst answer: number = 42;\n```',
  ].join("\n\n");

  await page.evaluate((text) => window.__markdownHarness.render({ text, interactiveFiles: false }), nasty);
  assert.equal(await page.evaluate(() => window.__markdownHarness.xssCount), 0);
  assert.equal(await page.locator(".chorale-md :is(script, img, svg)").count(), 0);
  assert.equal(await page.locator(".chorale-md a").count(), 0);
  assert.equal(await page.locator(".chorale-md .open-file").count(), 0);
  assert.deepEqual(
    await page.locator(".chorale-md .file").evaluateAll((els) => els.map((el) => el.dataset.path)),
    ["docs/plan.md:12", "notes/todo.txt#next", "/Users/demo/guide.md"],
  );
  assert.equal(await page.locator(".chorale-md .markdown-alert-note").count(), 1);
  assert.equal(await page.getByRole("group", { name: "Diagram, as written" }).count(), 1);
  assert.equal(await page.getByRole("group", { name: "Code block (ts)" }).count(), 1);
  assert.ok(await page.locator(".chorale-md pre[data-lang='ts'] .th-keyword").count() >= 1);

  await page.evaluate((text) => window.__markdownHarness.render({ text, interactiveFiles: true }), nasty);
  const buttons = page.locator(".chorale-md .open-file");
  assert.equal(await buttons.count(), 3);
  await buttons.nth(0).click();
  await buttons.nth(1).focus();
  await page.keyboard.press("Enter");
  await buttons.nth(2).focus();
  await page.keyboard.press("Space");
  assert.deepEqual(await page.evaluate(() => window.__markdownHarness.openedFiles), [
    "docs/plan.md:12",
    "notes/todo.txt#next",
    "/Users/demo/guide.md",
  ]);
  const axe = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(axe.violations, [], JSON.stringify(axe.violations));

  assert.deepEqual(errors, []);
  await context.close();
});

test("keeps user messages literal with web links and safe local file paths only", async () => {
  const { page, context, errors } = await openAt(320, 640);
  const userText =
    'Please check **bold** and # not-a-heading, see https://example.test/x., http://example.test/plain, [doc](https://example.test/y), [nope](javascript:alert(1)), and notes/list.md.';
  await page.evaluate(
    (text) => window.__markdownHarness.render({ text, isUser: true, interactiveFiles: true }),
    userText,
  );
  assert.equal(await page.locator(".chorale-md strong").count(), 0);
  assert.equal(await page.locator(".chorale-md").getByRole("heading").count(), 0);
  assert.deepEqual(
    await page.locator(".chorale-md a").evaluateAll((els) => els.map((el) => [el.textContent, el.getAttribute("href")])),
    [
      ["https://example.test/x", "https://example.test/x"],
      ["doc", "https://example.test/y"],
    ],
  );
  assert.deepEqual(
    await page.locator(".chorale-md .open-file").evaluateAll((els) => els.map((el) => el.dataset.path)),
    ["notes/list.md"],
  );
  const bodyText = await page.locator(".chorale-md").innerText();
  assert.ok(bodyText.includes("**bold**"));
  assert.ok(bodyText.includes("# not-a-heading"));
  assert.ok(bodyText.includes("[nope](javascript:alert(1))"));
  const axe = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(axe.violations, [], JSON.stringify(axe.violations));
  assert.deepEqual(errors, []);
  await context.close();
});

test("falls back safely on empty/non-string input and keeps progressive prefixes intact", async () => {
  const { page, context, errors } = await openAt(390, 740);
  for (let end = 1; end <= markdownFixture.length; end += 25) {
    const slice = markdownFixture.slice(0, end);
    await page.evaluate((text) => window.__markdownHarness.render({ text }), slice);
  }
  await page.evaluate(() => window.__markdownHarness.render({ text: "" }));
  assert.equal(await page.locator(".chorale-md").innerText(), "");
  await page.evaluate(() => window.__markdownHarness.render({ text: 42 }));
  assert.equal(await page.locator(".chorale-md").innerText(), "42");
  assert.deepEqual(errors, []);
  await context.close();
});

test("passage bookmarking round-trips formatted text and multi-block offsets", async () => {
  const { page, context, errors } = await openAt(390, 740);
  const formatted = [
    "## Plan",
    "",
    "Read **bold** and *italic* with `code` plus [docs](https://example.test/docs) and [here](docs/a.md).",
    "",
    "- first item",
    "- second item",
    "",
    "```ts",
    "const x = 1;",
    "```",
    "",
    "After code.",
  ].join("\n");
  await page.evaluate((text) => window.__markdownHarness.render({ text }), formatted);

  const check = async (fromText, toText, expected) => {
    const result = await page.evaluate(([from, to]) => {
      const row = document.querySelector("[data-turn]");
      const find = (needle) => {
        const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) {
          const at = walk.currentNode.data.indexOf(needle);
          if (at >= 0) return [walk.currentNode, at];
        }
        return null;
      };
      const start = find(from);
      const end = find(to);
      if (!start || !end) return { missing: [from, to] };
      const range = document.createRange();
      range.setStart(start[0], start[1]);
      range.setEnd(end[0], end[1] + to.length);
      const saved = window.__markdownHarness.passageOf(row, range);
      const found = saved && window.__markdownHarness.rangeOf(row, saved);
      return { saved, roundTripText: found ? found.toString() : null };
    }, [fromText, toText]);
    assert.ok(result.saved, `passageOf returned null for ${fromText}..${toText}`);
    assert.equal(result.saved.text, expected);
    assert.ok(result.roundTripText, `rangeOf failed for ${JSON.stringify(result.saved)}`);
  };

  await check("bold", "code", "bold and italic with code");
  await check("docs", "here", "docs and here");
  await check("Plan", "italic", "Plan\nRead bold and italic");
  await check("first item", "second item", "first item\nsecond item");
  await check("const", "After code.", "const x = 1;\nAfter code.");

  // Re-render freshly (simulating Stand opening an earlier message) and verify rangeOf still matches.
  const savedOnFirst = await page.evaluate(() => {
    const row = document.querySelector("[data-turn]");
    const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    let a, b;
    while (walk.nextNode()) {
      const i = walk.currentNode.data.indexOf("bold");
      if (i >= 0) a = [walk.currentNode, i];
      const j = walk.currentNode.data.indexOf("docs");
      if (j >= 0) b = [walk.currentNode, j];
    }
    const range = document.createRange();
    range.setStart(a[0], a[1]);
    range.setEnd(b[0], b[1] + 4);
    return window.__markdownHarness.passageOf(row, range);
  });
  await page.evaluate((text) => window.__markdownHarness.render({ text }), formatted);
  const reFound = await page.evaluate((saved) => {
    const row = document.querySelector("[data-turn]");
    const range = window.__markdownHarness.rangeOf(row, saved);
    return range && window.__markdownHarness.passageOf(row, range);
  }, savedOnFirst);
  assert.deepEqual(reFound, savedOnFirst);

  assert.deepEqual(errors, []);
  await context.close();
});

test("wide code and tables scroll inside themselves at 320px / 30px without page overflow", async () => {
  const { page, context, errors } = await openAt(320, 640, 30);
  const wide = [
    "```ts",
    "const extremelyLongIdentifierNameForHorizontalScrollingCheck = { alpha: 1, beta: 2, gamma: 3, delta: 4 };",
    "```",
    "",
    "| Column One | Column Two | Column Three | Column Four | Column Five |",
    "| :--- | :--- | :--- | :--- | :--- |",
    "| value-one-wide | value-two-wide | value-three-wide | value-four-wide | value-five-wide |",
  ].join("\n");
  await page.evaluate((text) => window.__markdownHarness.render({ text }), wide);
  await page.locator(".chorale-md pre.tm-code").waitFor();

  const metrics = await page.evaluate(() => {
    const pageOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;
    const wraps = [...document.querySelectorAll(".chorale-md .wide")].map((el) => ({
      label: el.getAttribute("aria-label"),
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    return { pageOverflow, wraps };
  });
  assert.equal(metrics.pageOverflow, false, JSON.stringify(metrics));
  assert.equal(metrics.wraps.length, 2, JSON.stringify(metrics));
  for (const wrap of metrics.wraps) {
    assert.ok(wrap.scrollWidth > wrap.clientWidth, `expected inner scroll for ${JSON.stringify(wrap)}`);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test("checks zero dev-build React DOM nesting errors in <div> Words", async () => {
  const sample = [
    "First paragraph with **bold** words.",
    "",
    "- [x] Done task",
    "- [ ] Open task",
    "",
    "| Head A | Head B |",
    "| :--- | :--- |",
    "| cell a | x<br>y |",
    "",
    "```ts",
    "const n = 1;",
    "```",
    "",
    "```ts",
    "const m = 2;",
    "```",
    "",
    "> quoted line",
  ].join("\n");

  const { page, context, errors, warnings } = await openAt(390, 740, 20, "/dev/");
  await page.evaluate((text) => window.__markdownHarness.render({ text, wrapper: "div" }), sample);
  await page.locator(".chorale-md table").waitFor();
  assert.deepEqual(
    { errors, warnings },
    { errors: [], warnings: [] },
    `dev build emitted diagnostics inside <div> on ${engine}`,
  );
  await context.close();
});

test("compares counted passage text between phone renderer and React renderer and preserves fixed phone bookmarks", async () => {
  const { page, context, errors } = await openAt(390, 740);
  // Fixed values captured from the unmodified phone page before these edits.
  const cases = [
    {
      name: "core",
      text: "First paragraph with **bold** words.\n\nSecond paragraph.\n\n- list item one\n- list item two\n\n| Head A | Head B |\n| :--- | :--- |\n| cell a | cell b |\n\n```ts\nconst n = 1;\n```\n\nLast paragraph.",
      isUser: false,
      legacy: {
        start: 0,
        end: 126,
        text: "First paragraph with bold words.\nSecond paragraph.\nlist item one\nlist item two\nHead A\tHead B\ncell a\tcell b\nconst n = 1;\nLast paragraph.",
      },
    },
    {
      name: "twoCode",
      text: "```js\nconst a = 1;\n```\n\n```js\nconst b = 2;\n```",
      isUser: false,
      legacy: { start: 0, end: 24, text: "const a = 1;\nconst b = 2;" },
    },
    {
      name: "task",
      text: "- [x] Done\n- [ ] Todo",
      isUser: false,
      legacy: { start: 0, end: 10, text: "☑Done\n☐Todo" },
    },
    {
      name: "tableBr",
      text: "| A | B |\n|:--|:--|\n| 1 | x<br>y |",
      isUser: false,
      legacy: { start: 0, end: 5, text: "A\tB\n1\tx\ny" },
    },
    {
      name: "blockquoteList",
      text: "> quote line\n> - item\n>\n> > nested",
      isUser: false,
    },
    {
      name: "headingParaHr",
      text: "# Title\n\nBody\n\n---\n\nEnd",
      isUser: false,
    },
    {
      name: "userPlain",
      text: "Hello **bold** https://example.test/a and notes/todo.md",
      isUser: true,
      legacy: { start: 0, end: 55, text: "Hello **bold** https://example.test/a and notes/todo.md" },
    },
  ];

  for (const item of cases) {
    await page.evaluate(({ text, isUser }) => {
      window.__markdownHarness.render({ text, isUser, wrapper: "div" });
      const phoneRow = document.getElementById("phone-row");
      phoneRow.replaceChildren(isUser ? window.__phoneLinked(text) : window.__phoneDocumentOf(text));
    }, item);
    await page.waitForFunction(
      (expected) => document.querySelector("[data-turn='t1']")?.textContent?.includes(expected),
      item.name === "core" ? "Last paragraph." : item.name === "twoCode" ? "const b" : item.name === "task" ? "Todo" : item.name === "tableBr" ? "y" : item.name === "blockquoteList" ? "nested" : item.name === "headingParaHr" ? "End" : "notes/todo.md",
    );

    const comparison = await page.evaluate((legacy) => {
      const phoneRow = document.getElementById("phone-row");
      const reactRow = document.querySelector("[data-turn='t1']");
      const whole = (row) => {
        const range = document.createRange();
        range.selectNodeContents(row);
        return window.__markdownHarness.passageOf(row, range);
      };
      const phone = whole(phoneRow);
      const react = whole(reactRow);
      const phoneInReact = phone && window.__markdownHarness.rangeOf(reactRow, phone);
      const reactInPhone = react && window.__markdownHarness.rangeOf(phoneRow, react);
      const legacyInReact = legacy && window.__markdownHarness.rangeOf(reactRow, legacy);
      return {
        phone,
        react,
        phoneInReact: phoneInReact ? window.__markdownHarness.passageOf(reactRow, phoneInReact) : null,
        reactInPhone: reactInPhone ? window.__markdownHarness.passageOf(phoneRow, reactInPhone) : null,
        legacyInReact: legacyInReact ? window.__markdownHarness.passageOf(reactRow, legacyInReact) : null,
      };
    }, item.legacy ?? null);

    assert.deepEqual(comparison.react, comparison.phone, `${item.name} mismatch on ${engine}: ${JSON.stringify(comparison)}`);
    assert.deepEqual(comparison.phoneInReact, comparison.phone, `${item.name} phone->React round-trip failed on ${engine}`);
    assert.deepEqual(comparison.reactInPhone, comparison.react, `${item.name} React->phone round-trip failed on ${engine}`);
    if (item.legacy) {
      assert.deepEqual(comparison.legacyInReact, item.legacy, `${item.name} fixed legacy bookmark failed on ${engine}`);
    }
  }

  // Direct plain text beside a list inside <div data-turn> must not crash passage.js on null closest().
  const plainNextToList = await page.evaluate(() => {
    const row = document.createElement("div");
    row.setAttribute("data-turn", "plain-list");
    const text = document.createTextNode("Lead words");
    const ul = document.createElement("ul");
    const li = document.createElement("li");
    li.textContent = "List item";
    ul.append(li);
    row.append(text, ul);
    document.body.append(row);
    const range = document.createRange();
    range.selectNodeContents(row);
    const saved = window.__markdownHarness.passageOf(row, range);
    const found = saved && window.__markdownHarness.rangeOf(row, saved);
    const roundTrip = found ? found.toString() : null;
    row.remove();
    return { saved, roundTrip };
  });
  assert.deepEqual(plainNextToList.saved, { start: 0, end: 19, text: "Lead words\nList item" });
  assert.ok(plainNextToList.roundTrip);

  // Passage starting inside a heading, crossing a list and table row, and ending inside a code block.
  const crossDoc = [
    "# Section Title",
    "",
    "- first bullet",
    "- second bullet",
    "",
    "| Col A | Col B |",
    "| :--- | :--- |",
    "| one | two |",
    "",
    "```js",
    "const answer = 42;",
    "```",
  ].join("\n");
  await page.evaluate((text) => {
    window.__markdownHarness.render({ text, wrapper: "div" });
    document.getElementById("phone-row").replaceChildren(window.__phoneDocumentOf(text));
  }, crossDoc);
  await page.waitForFunction(() => document.querySelector("[data-turn='t1']")?.textContent?.includes("answer = 42"));
  const cross = await page.evaluate(() => {
    const pick = (row) => {
      const find = (needle) => {
        const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) {
          const at = walk.currentNode.data.indexOf(needle);
          if (at >= 0) return [walk.currentNode, at];
        }
        return null;
      };
      const a = find("Title");
      const b = find("answer");
      const range = document.createRange();
      range.setStart(a[0], a[1]);
      range.setEnd(b[0], b[1] + "answer".length);
      return window.__markdownHarness.passageOf(row, range);
    };
    const phoneRow = document.getElementById("phone-row");
    const reactRow = document.querySelector("[data-turn='t1']");
    const saved = pick(reactRow);
    const onPhone = saved && window.__markdownHarness.rangeOf(phoneRow, saved);
    const backOnReact = onPhone && window.__markdownHarness.rangeOf(reactRow, window.__markdownHarness.passageOf(phoneRow, onPhone));
    return {
      saved,
      phoneSaved: pick(phoneRow),
      onPhone: onPhone ? window.__markdownHarness.passageOf(phoneRow, onPhone) : null,
      backOnReact: backOnReact ? window.__markdownHarness.passageOf(reactRow, backOnReact) : null,
    };
  });
  assert.deepEqual(cross.saved, cross.phoneSaved, `cross-block mismatch on ${engine}: ${JSON.stringify(cross)}`);
  assert.deepEqual(cross.onPhone, cross.saved, `cross-block React->phone failed on ${engine}`);
  assert.deepEqual(cross.backOnReact, cross.saved, `cross-block phone->React failed on ${engine}`);

  assert.deepEqual(errors, []);
  await context.close();
});
