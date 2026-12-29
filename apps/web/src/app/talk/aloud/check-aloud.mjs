import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, URL } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import react from "@vitejs/plugin-react";
import * as engines from "playwright";
import { build } from "vite";

const engine = process.env.WEB_BROWSER ?? "chromium";
const webRoot = fileURLToPath(new URL("../../../..", import.meta.url));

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
    <title>Read aloud check</title>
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
      main { display: flex; flex-direction: column; gap: 12px; max-width: 40rem; margin: 0 auto; }
      h1 { font-size: 1.1rem; margin: 0; }
      .panel { padding: 12px; border-radius: 12px; background: var(--c-panel); }
      .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    </style>
  </head>
  <body>
    <main>
      <h1>Read aloud</h1>
      <div id="root"></div>
    </main>
    <script type="module" src="./harness.js"></script>
  </body>
</html>
`;

const harnessEntry = `import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AloudSettings,
  ReadAloudButton,
  createSpeechReader,
  localVoicesFor,
  spokenPartsFromMarkdown,
  useReadAloud,
  type SpeechSynthesisLike,
  type SpeechUtteranceLike,
  type SpeechVoiceLike,
} from "@/app/talk/aloud";

interface RecordedCall {
  kind: "speak" | "cancel";
  text?: string;
  voiceURI?: string;
  lang?: string;
  rate?: number;
}

class FakeUtterance implements SpeechUtteranceLike {
  text: string;
  voice: SpeechVoiceLike | null = null;
  lang = "";
  rate = 1;
  onend: ((event?: unknown) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

const VOICES: SpeechVoiceLike[] = [
  { voiceURI: "remote-1", name: "Cloud Voice", lang: "en-US", localService: false, default: true },
  { voiceURI: "com.apple.voice.compact.en-US.Alex", name: "Alex", lang: "en-US", localService: true },
  { voiceURI: "com.apple.voice.enhanced.en-US.Samantha", name: "Samantha", lang: "en-US", localService: true },
  { voiceURI: "com.apple.voice.premium.en-US.Ava", name: "Ava", lang: "en-US", localService: true },
  { voiceURI: "com.apple.voice.premium.fr-FR.Thomas", name: "Thomas", lang: "fr-FR", localService: true },
];

const listeners = new Map<string, Set<() => void>>();
const calls: RecordedCall[] = [];
const utterances: FakeUtterance[] = [];
let wakeLockCount = 0;
let wakeLockReleases = 0;

Object.defineProperty(navigator, "wakeLock", {
  configurable: true,
  value: {
    request: async () => {
      wakeLockCount += 1;
      return {
        release: async () => {
          wakeLockReleases += 1;
        },
      };
    },
  },
});

const fakeSynth: SpeechSynthesisLike = {
  getVoices: () => VOICES,
  speak(u) {
    const fu = u as FakeUtterance;
    utterances.push(fu);
    calls.push({ kind: "speak", text: fu.text, voiceURI: fu.voice?.voiceURI, lang: fu.lang, rate: fu.rate });
  },
  cancel() {
    calls.push({ kind: "cancel" });
  },
  addEventListener(type, fn) {
    let set = listeners.get(type);
    if (!set) listeners.set(type, (set = new Set()));
    set.add(fn);
  },
  removeEventListener(type, fn) {
    listeners.get(type)?.delete(fn);
  },
};

function HarnessApp({
  initialRecipient,
  initialWordsOnly,
  initialOpen,
  initialStopWhen,
  initialCrowded,
  messageText,
  waitingPrefix,
}: {
  initialRecipient: string;
  initialWordsOnly: boolean;
  initialOpen: boolean;
  initialStopWhen: boolean;
  initialCrowded: boolean;
  messageText: string;
  waitingPrefix?: string;
}) {
  const [recipient, setRecipient] = useState(initialRecipient);
  const [wordsOnly, setWordsOnly] = useState(initialWordsOnly);
  const [open, setOpen] = useState(initialOpen);
  const [stopWhen, setStopWhen] = useState(initialStopWhen);
  const [crowded, setCrowded] = useState(initialCrowded);

  const aloud = useReadAloud({
    recipient,
    stopWhen,
    synth: fakeSynth,
    Utterance: FakeUtterance,
    language: "en-US",
  });

  (window as any).__aloudControl = {
    setRecipient,
    setWordsOnly,
    setOpen,
    setStopWhen,
    setCrowded,
    getState: () => ({
      supported: aloud.supported,
      enabled: aloud.enabled,
      readingId: aloud.readingId,
      trouble: aloud.trouble,
      voices: aloud.voices.map((v) => v.voiceURI),
      preferences: aloud.preferences,
    }),
  };

  return (
    <div className="panel">
      <AloudSettings aloud={aloud} open={open} wordsOnly={wordsOnly} />
      <div className="row" style={{ marginTop: 12 }}>
        <ReadAloudButton
          aloud={aloud}
          messageId="m1"
          text={messageText}
          waitingPrefix={waitingPrefix}
          wordsOnly={wordsOnly}
        />
        <ReadAloudButton
          aloud={aloud}
          messageId="m1"
          text={messageText}
          waitingPrefix={waitingPrefix}
          latest
          crowded={crowded}
          wordsOnly={wordsOnly}
        />
      </div>
    </div>
  );
}

const root = createRoot(document.getElementById("root")!);

(window as any).__aloudHarness = {
  calls,
  utterances,
  VOICES,
  FakeUtterance,
  createSpeechReader,
  localVoicesFor,
  spokenPartsFromMarkdown,
  wakeStats: () => ({ acquired: wakeLockCount, released: wakeLockReleases }),
  reset() {
    calls.length = 0;
    utterances.length = 0;
    wakeLockCount = 0;
    wakeLockReleases = 0;
  },
  finishCurrent() {
    utterances.at(-1)?.onend?.();
  },
  errorCurrent() {
    utterances.at(-1)?.onerror?.();
  },
  mount(opts: Partial<{
    recipient: string;
    wordsOnly: boolean;
    open: boolean;
    stopWhen: boolean;
    crowded: boolean;
    messageText: string;
    waitingPrefix: string;
  }> = {}) {
    root.render(
      <HarnessApp
        initialRecipient={opts.recipient ?? "agent-a"}
        initialWordsOnly={opts.wordsOnly ?? false}
        initialOpen={opts.open ?? true}
        initialStopWhen={opts.stopWhen ?? false}
        initialCrowded={opts.crowded ?? false}
        messageText={opts.messageText ?? "Hello **world**. Second sentence."}
        waitingPrefix={opts.waitingPrefix}
      />,
    );
  },
};
`;

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

before(async () => {
  tempDir = mkdtempSync(join(tmpdir(), "chorale-aloud-"));
  outDir = join(tempDir, "dist");
  const entryId = join(webRoot, "__aloud-harness__.tsx");
  await build({
    root: webRoot,
    configFile: false,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [
      {
        name: "aloud-harness",
        resolveId(id) {
          if (id === entryId) return entryId;
        },
        load(id) {
          if (id === entryId) return harnessEntry;
        },
      },
      react(),
    ],
    resolve: { alias: { "@": join(webRoot, "src") } },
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
    harnessHtml.replace("</head>", '  <link rel="stylesheet" href="./harness.css" />\n  </head>'),
  );
  server = createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const rel = pathname === "/" ? "index.html" : normalize(pathname.replace(/^\/+/, ""));
    try {
      res
        .writeHead(200, { "Content-Type": mime[extname(rel)] ?? "application/octet-stream" })
        .end(readFileSync(join(outDir, rel)));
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

async function openAt(width, height, fontSize = 20) {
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
  await page.goto(origin + "/");
  await page.waitForFunction(() => !!window.__aloudHarness);
  await page.evaluate((px) => {
    document.documentElement.style.fontSize = `${px}px`;
  }, fontSize);
  return { page, context, errors };
}

for (const [width, height, fontSize] of [[320, 640, 20], [320, 640, 30], [390, 740, 20]]) {
  test(`renders controls, fits without overflow, and passes axe at ${width}px / ${fontSize}px`, async () => {
    const { page, context, errors } = await openAt(width, height, fontSize);
    await page.evaluate(() => {
      localStorage.setItem("choraleAloud", JSON.stringify({ on: true, voice: "", rate: 1 }));
      window.__aloudHarness.mount();
    });
    await page.getByRole("region", { name: "Reading aloud" }).waitFor();
    await page.getByRole("button", { name: "Read", exact: true }).waitFor();

    const overflows = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    assert.equal(overflows, false, `horizontal overflow at ${width}px / ${fontSize}px`);

    const axe = await new AxeBuilder({ page }).analyze();
    assert.deepEqual(axe.violations, [], JSON.stringify(axe.violations));
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test("filters strictly to local voices, sorts Apple quality tiers, and preserves stop/breath/timeout", async () => {
  const { page, context, errors } = await openAt(390, 740);
  const result = await page.evaluate(() => {
    const h = window.__aloudHarness;
    const filtered = h.localVoicesFor(h.VOICES, "en-US").map((v) => v.voiceURI);

    const events = [];
    const scheduled = [];
    let nowMs = 1000;
    const fake = {
      getVoices: () => h.VOICES,
      speak(u) {
        events.push({ kind: "speak", text: u.text, voiceURI: u.voice.voiceURI });
        fake.last = u;
      },
      cancel() {
        events.push({ kind: "cancel" });
      },
    };
    const changes = [];
    const r = h.createSpeechReader({
      synth: fake,
      Utterance: h.FakeUtterance,
      language: "en-US",
      onChange: (msg) => changes.push({ reading: r.reading, msg }),
      now: () => nowMs,
      later: (fn, ms) => {
        scheduled.push({ fn, ms });
        return scheduled.length;
      },
      never: () => {},
    });
    r.start("m1", ["First", "Second"], { rate: 1, recipient: "a" });
    r.stop();
    const afterStopReading = r.reading;
    // Start immediately after cancel: must wait 250ms before speaking.
    nowMs = 1050;
    const speakCountBefore = events.filter((e) => e.kind === "speak").length;
    r.start("m2", ["After cancel"], { rate: 1, recipient: "a" });
    const speakCountImmediately = events.filter((e) => e.kind === "speak").length;
    const breathWait = scheduled.at(-1)?.ms;
    scheduled.at(-1).fn();
    const speakCountAfterBreath = events.filter((e) => e.kind === "speak").length;
    // Stalled speech watchdog stops reading with trouble message.
    scheduled.at(-1).fn();
    const afterTimeout = changes.at(-1);

    return {
      filtered,
      events,
      afterStopReading,
      speakCountBefore,
      speakCountImmediately,
      breathWait,
      speakCountAfterBreath,
      afterTimeout,
    };
  });

  assert.deepEqual(result.filtered, [
    "com.apple.voice.premium.en-US.Ava",
    "com.apple.voice.enhanced.en-US.Samantha",
    "com.apple.voice.compact.en-US.Alex",
  ]);
  assert.equal(result.afterStopReading, null);
  assert.equal(result.speakCountImmediately, result.speakCountBefore);
  assert.equal(result.breathWait, 200);
  assert.equal(result.speakCountAfterBreath, result.speakCountBefore + 1);
  assert.deepEqual(result.afterTimeout, { reading: null, msg: "Reading stopped partway." });
  assert.deepEqual(errors, []);
  await context.close();
});

test("isolates recipients, stops on visibility/pagehide/settings change, and keeps Stop visible when crowded", async () => {
  const { page, context, errors } = await openAt(390, 740);
  await page.evaluate(() => {
    localStorage.setItem("choraleAloud", JSON.stringify({ on: true, voice: "", rate: 1 }));
    window.__aloudHarness.mount({
      recipient: "wren",
      crowded: true,
      waitingPrefix: "Wren has a request open.",
      messageText: "Ready to review docs/plan.md at https://example.test/check.",
    });
  });
  await page.getByRole("button", { name: "Read", exact: true }).click();
  // Latest button was hidden while crowded, but Stop reading must now appear.
  await page.getByRole("button", { name: "Stop reading" }).waitFor();

  const started = await page.evaluate(() => ({
    state: window.__aloudControl.getState(),
    calls: [...window.__aloudHarness.calls],
    wake: window.__aloudHarness.wakeStats(),
  }));
  assert.equal(started.state.readingId, "m1");
  assert.equal(started.calls[0].text, "Wren has a request open.");
  assert.equal(started.calls[0].voiceURI, "com.apple.voice.premium.en-US.Ava");
  assert.equal(started.wake.acquired, 1);

  // Advance from waiting prefix to message body.
  await page.evaluate(() => window.__aloudHarness.finishCurrent());
  const second = await page.evaluate(() => window.__aloudHarness.calls.at(-1));
  assert.equal(second.text, "Ready to review plan.md at link to example.test.");

  // Switching recipient cancels immediately and releases wake lock.
  await page.evaluate(() => window.__aloudControl.setRecipient("gable"));
  await page.waitForFunction(() => window.__aloudControl.getState().readingId === null);
  const afterSwitch = await page.evaluate(() => ({
    state: window.__aloudControl.getState(),
    lastCall: window.__aloudHarness.calls.at(-1),
    wake: window.__aloudHarness.wakeStats(),
  }));
  assert.equal(afterSwitch.state.readingId, null);
  assert.equal(afterSwitch.lastCall.kind, "cancel");
  assert.equal(afterSwitch.wake.released, 1);

  // stopWhen stops active playback (e.g. pending request or drawer open).
  await page.getByRole("button", { name: "Read", exact: true }).click();
  await page.waitForFunction(() => window.__aloudControl.getState().readingId === "m1");
  await page.evaluate(() => window.__aloudControl.setStopWhen(true));
  await page.waitForFunction(() => window.__aloudControl.getState().readingId === null);
  await page.evaluate(() => window.__aloudControl.setStopWhen(false));

  // Visibility hidden stops active playback.
  await page.getByRole("button", { name: "Read", exact: true }).click();
  await page.waitForFunction(() => window.__aloudControl.getState().readingId === "m1");
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForFunction(() => window.__aloudControl.getState().readingId === null);

  // pagehide stops active playback.
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
  });
  await page.getByRole("button", { name: "Read", exact: true }).click();
  await page.waitForFunction(() => window.__aloudControl.getState().readingId === "m1");
  await page.evaluate(() => dispatchEvent(new Event("pagehide")));
  await page.waitForFunction(() => window.__aloudControl.getState().readingId === null);

  // Sample playback stops when toggled off or preference changes.
  await page.getByRole("button", { name: "Try this voice" }).click();
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
  await page.getByLabel("Speed").selectOption("1.25");
  await page.waitForFunction(() => window.__aloudControl.getState().readingId === null);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("choraleAloud")));
  assert.equal(stored.rate, 1.25);

  assert.deepEqual(errors, []);
  await context.close();
});

test("preserves words-only mode, spoken Markdown summaries, and blocked-storage fallback", async () => {
  const { page, context, errors } = await openAt(320, 640, 20);
  const spoken = await page.evaluate(() =>
    window.__aloudHarness.spokenPartsFromMarkdown(
      [
        "## Status",
        "",
        "✅ Done item with `/Users/demo/notes.md:12`.",
        "",
        "- [x] First",
        "- [ ] Second",
        "",
        "| Name | Count |",
        "| :--- | :--- |",
        "| A | 1 |",
        "| B | 2 |",
        "",
        "```ts",
        "const a = 1;",
        "const b = 2;",
        "```",
        "",
        "```mermaid",
        "flowchart LR",
        "  A --> B",
        "```",
      ].join("\n"),
    ),
  );
  assert.deepEqual(spoken, [
    "Status.",
    "Yes: Done item with notes.md.",
    "Done: First",
    "To do: Second",
    "Table, 2 rows, not read. Its columns are Name, Count.",
    "Code, 2 lines, not read.",
    "Diagram, not read.",
  ]);

  await page.evaluate(() => {
    localStorage.setItem("choraleAloud", JSON.stringify({ on: true, voice: "", rate: 1 }));
    window.__aloudHarness.mount({ wordsOnly: true });
  });
  await page.locator(".chorale-aloud--words-only").waitFor();
  assert.equal(await page.locator(".chorale-aloud svg").count(), 0);
  const axe = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(axe.violations, [], JSON.stringify(axe.violations));

  // Verify persistence survives storage errors in memory.
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new Error("QuotaExceededError");
    };
  });
  await page.getByLabel("Speed").selectOption("1.5");
  assert.equal(await page.evaluate(() => window.__aloudControl.getState().preferences.rate), 1.5);

  assert.deepEqual(errors, []);
  await context.close();
});
