// Headless Playwright + axe check for AlertQuietControls and AlertSettings with injected fixtures.
// Supports Chromium (default) and WebKit via WEB_BROWSER=webkit at 320px and 390px with large (30px) text.
// Zero real subscriptions, zero push sends, zero live server changes.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import AxeBuilder from "@axe-core/playwright";
import { chromium, webkit } from "playwright";
import { createServer } from "vite";

const browserName = process.env.WEB_BROWSER ?? "chromium";
const engines = { chromium, webkit };
if (!engines[browserName]) throw new Error(`Unsupported WEB_BROWSER: ${browserName}`);

const webRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const virtualId = "/__quiet_check_entry.js";
const resolvedVirtualId = "\0" + virtualId;

const fixtureHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Quiet Controls Check</title>
  </head>
  <body class="bg-background text-foreground p-4">
    <div id="root"></div>
    <script type="module" src="${virtualId}"></script>
  </body>
</html>`;

const fixtureEntry = `
import React from "react";
import { createRoot } from "react-dom/client";
import "/src/style.css";
import { AlertQuietControls, AlertSettings } from "/src/app/talk/quiet/index.ts";

const params = new URLSearchParams(location.search);
const mode = params.get("mode") || "on";
const big = params.get("big") === "1";
if (big) document.documentElement.style.fontSize = "30px";
document.documentElement.style.setProperty("--c-background", "#110c1c");
document.documentElement.style.setProperty("--c-panel", "#1b142a");
document.documentElement.style.setProperty("--c-line", "#3a2e52");
document.documentElement.style.setProperty("--c-text", "#f5f2ff");
document.documentElement.style.setProperty("--c-muted", "#c4b9e0");

const calls = [];
window.__quietCalls = calls;
window.__quietSaved = [];
window.__quietDenied = 0;

const transport = {
  async save(choices) {
    calls.push({ type: "save", choices });
    if (window.__failNextSave) {
      window.__failNextSave = false;
      throw new Error("save failed");
    }
    return choices;
  },
  async enable() {
    calls.push({ type: "enable" });
    return { needs: true, finishes: false, quiet: null };
  },
  async turnOff() {
    calls.push({ type: "turnOff" });
  },
};

const initialChoices = mode === "quiet"
  ? { needs: true, finishes: true, quiet: { from: "22:00", to: "07:00", zone: "America/New_York" } }
  : { needs: true, finishes: false, quiet: null };

const child = mode === "settings"
  ? React.createElement(AlertSettings, {
      baseUrl: "/chorale/react/",
      onDenied: () => { window.__quietDenied += 1; },
    })
  : React.createElement(AlertQuietControls, {
      initialChoices,
      enabled: mode !== "off",
      timeZone: params.get("zone") || "America/New_York",
      transport,
      onSaved: (choices) => window.__quietSaved.push(choices),
    });

const root = createRoot(document.getElementById("root"));
window.__unmountQuiet = () => root.unmount();
root.render(
  React.createElement(
    React.StrictMode,
    null,
    React.createElement("main", null, React.createElement("h1", null, "Alert Settings"), child),
  ),
);
`;

let viteServer, browser, origin;

before(async () => {
  viteServer = await createServer({
    root: webRoot,
    appType: "custom",
    server: { port: 0, host: "127.0.0.1" },
    plugins: [
      {
        name: "quiet-check-fixture",
        resolveId(id) {
          if (id === virtualId) return resolvedVirtualId;
        },
        load(id) {
          if (id === resolvedVirtualId) return fixtureEntry;
        },
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            const url = (req.url || "/").split("?")[0];
            if (url === "/__quiet_check") {
              const html = await server.transformIndexHtml(req.url, fixtureHtml);
              res.setHeader("Content-Type", "text/html; charset=utf-8");
              res.end(html);
              return;
            }
            next();
          });
        },
      },
    ],
  });
  await viteServer.listen();
  const address = viteServer.httpServer.address();
  origin = `http://127.0.0.1:${address.port}`;
  browser = await engines[browserName].launch({ headless: true });
});

after(async () => {
  await browser?.close();
  await viteServer?.close();
});

async function open(width, query = "", init) {
  const context = await browser.newContext({ viewport: { width, height: 740 }, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => errors.push(error.message));
  if (init) await init(page);
  await page.goto(`${origin}/__quiet_check${query}`);
  return { page, errors, close: () => context.close() };
}

for (const [width, big] of [[320, false], [320, true], [390, true]]) {
  test(`[${browserName}] quiet hours toggle, invalid warning, rollback, and axe at ${width}px${big ? " 30px text" : ""}`, async () => {
    const query = big ? "?big=1" : "";
    const { page, errors, close } = await open(width, query);
    await page.getByRole("region", { name: "Alerts" }).waitFor();
    const status = page.getByRole("status");
    assert.equal(await status.textContent(), "Alerts are on for this phone.");

    await page.getByRole("checkbox", { name: "Quiet hours" }).click();
    await page.locator("[data-slot='quiet-times']").waitFor();
    const from = page.getByLabel("From");
    const until = page.getByLabel("Until");
    assert.equal(await from.inputValue(), "22:00");
    assert.equal(await until.inputValue(), "07:00");
    const timeLayout = await page.evaluate(() =>
      [...document.querySelectorAll(".chorale-quiet-time-field")].map((field) => {
        const label = field.querySelector("span");
        const input = field.querySelector("input[type='time']");
        const range = document.createRange();
        range.selectNodeContents(label);
        const labelRects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
        const labelBox = label.getBoundingClientRect();
        const inputBox = input.getBoundingClientRect();
        const fieldBox = field.getBoundingClientRect();
        return {
          text: label.textContent,
          lines: labelRects.length,
          stacked: inputBox.top >= labelBox.bottom - 1,
          fitsField: inputBox.right <= fieldBox.right + 1 && input.scrollWidth <= input.clientWidth + 1,
          inputWidth: Math.round(inputBox.width),
        };
      }),
    );
    for (const item of timeLayout) {
      assert.equal(item.lines, 1, `label "${item.text}" should stay on one line`);
      assert.equal(item.stacked, true, `label "${item.text}" should stack above its time control`);
      assert.equal(item.fitsField, true, `time control for "${item.text}" should fit without clipping`);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "no horizontal overflow");

    const axe = await new AxeBuilder({ page }).analyze();
    assert.deepEqual(
      axe.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })),
      [],
      `axe violations at ${width}px`,
    );

    const beforeCalls = await page.evaluate(() => window.__quietCalls.length);
    await until.fill("22:00");
    assert.equal(await status.textContent(), "These quiet hours aren’t saved. They need two different times.");
    assert.equal(await page.evaluate(() => window.__quietCalls.length), beforeCalls);

    await until.fill("06:30");
    await page.waitForFunction(() => window.__quietSaved.at(-1)?.quiet?.to === "06:30");
    assert.equal(await status.textContent(), "Alerts are on for this phone.");

    await page.evaluate(() => { window.__failNextSave = true; });
    await page.getByRole("checkbox", { name: "When a singer finishes something I asked for" }).click();
    await page.getByRole("status").filter({ hasText: "Couldn’t save that." }).waitFor();
    assert.equal(await page.getByRole("checkbox", { name: "When a singer finishes something I asked for" }).isChecked(), false);

    assert.deepEqual(errors, []);
    await close();
  });
}

test(`[${browserName}] enable, turn off, and travel time-zone sync use injected transport only`, async () => {
  const off = await open(390, "?mode=off");
  await off.page.getByRole("region", { name: "Alerts" }).waitFor();
  await off.page.getByRole("button", { name: "Turn on alerts for this phone" }).click();
  await off.page.getByRole("group", { name: "Alert me" }).waitFor();
  assert.equal(await off.page.evaluate(() => window.__quietCalls[0]?.type), "enable");

  await off.page.getByRole("button", { name: "Turn alerts off on this phone" }).click();
  await off.page.getByRole("status").filter({ hasText: "Alerts are off for this phone." }).waitFor();
  assert.equal(await off.page.evaluate(() => window.__quietCalls.at(-1)?.type), "turnOff");
  assert.deepEqual(off.errors, []);
  await off.close();

  const traveled = await open(390, "?mode=quiet&zone=America/Los_Angeles");
  await traveled.page.waitForFunction(() => window.__quietSaved.some((c) => c.quiet?.zone === "America/Los_Angeles"));
  assert.deepEqual(traveled.errors, []);
  await traveled.close();
});

test(`[${browserName}] AlertSettings handles missing worker, 404, 403 denied access, and shared choraleAlerts without real push`, async () => {
  // Stub Web Push APIs in the page without touching real browser subscriptions.
  const stubPush = (page, { hasRegistration = true, permission = "granted", responseStatus = 200 }) => {
    const keyBase64 = btoa(String.fromCharCode(4, 1, 2, 3));
    return Promise.all([
      page.addInitScript(({ hasRegistration, permission }) => {
        Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
        Object.defineProperty(window, "Notification", {
          value: { permission, requestPermission: async () => permission },
          configurable: true,
        });
        Object.defineProperty(window, "PushManager", { value: function PushManager() {}, configurable: true });
        const fakeSub = {
          endpoint: "https://push.invalid/device-1",
          options: { applicationServerKey: null },
          toJSON: () => ({ endpoint: "https://push.invalid/device-1", keys: { p256dh: "k", auth: "a" } }),
          unsubscribe: async () => true,
        };
        const fakeReg = {
          pushManager: {
            getSubscription: async () => fakeSub,
            subscribe: async () => fakeSub,
          },
        };
        Object.defineProperty(navigator, "serviceWorker", {
          value: { getRegistration: async () => (hasRegistration ? fakeReg : undefined) },
          configurable: true,
        });
      }, { hasRegistration, permission }),
      page.route("**/chorale/react/api/push", async (route) => {
        if (responseStatus !== 200) {
          await route.fulfill({ status: responseStatus, body: "" });
          return;
        }
        if (route.request().method() === "GET") {
          await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ publicKey: keyBase64 }) });
          return;
        }
        const body = route.request().postDataJSON();
        const saved = body.choices ?? { needs: true, finishes: true, quiet: { from: "22:00", to: "07:00", zone: "America/New_York" } };
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, choices: saved }) });
      }),
    ]);
  };

  // No /chorale/ worker registration -> offers to turn alerts on here.
  const noReg = await open(390, "?mode=settings", (p) => stubPush(p, { hasRegistration: false }));
  await noReg.page.getByRole("button", { name: "Turn on alerts for this phone" }).waitFor();
  await noReg.close();

  // 404 when server push isn't configured.
  const notReady = await open(390, "?mode=settings", (p) => stubPush(p, { responseStatus: 404 }));
  await notReady.page.getByRole("status").filter({ hasText: "Alerts aren’t set up on the Mac yet." }).waitFor();
  await notReady.close();

  // 403 denied access clears controls, shows alert, and notifies host callback.
  const denied = await open(390, "?mode=settings", (p) => stubPush(p, { responseStatus: 403 }));
  await denied.page.getByRole("alert").filter({ hasText: "This device isn’t allowed to manage alerts." }).waitFor();
  assert.equal(await denied.page.getByRole("group", { name: "Alert me" }).count(), 0);
  assert.equal(await denied.page.evaluate(() => window.__quietDenied), 1);
  await denied.close();

  // 200 syncs and saves preferences under shared `choraleAlerts` localStorage key.
  const ready = await open(320, "?mode=settings&big=1", (p) => stubPush(p, { responseStatus: 200 }));
  await ready.page.getByRole("group", { name: "Alert me" }).waitFor();
  await ready.page.getByRole("checkbox", { name: "Quiet hours" }).click();
  await ready.page.waitForFunction(() => {
    const saved = JSON.parse(localStorage.getItem("choraleAlerts") || "null");
    return saved && saved.quiet === null;
  });
  await ready.close();
});

test(`[${browserName}] overlapping save failure, focus restore, and dismissed permission prompt`, async () => {
  const stageSettings = async ({ permission = "granted", subscribed = true, ask = "granted", slow = 0 } = {}) => {
    const mac = { choices: { needs: true, finishes: true, quiet: null }, posts: [], fail: () => 0 };
    const ctx = await open(390, "?mode=settings", async (p) => {
      await p.addInitScript(({ permission, subscribed, ask }) => {
        Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
        const N = { permission, requestPermission: async () => (N.permission = ask) };
        Object.defineProperty(window, "Notification", { value: N, configurable: true });
        Object.defineProperty(window, "PushManager", { value: function PushManager() {}, configurable: true });
        let have = subscribed;
        const sub = {
          endpoint: "https://push.invalid/1",
          options: { applicationServerKey: null },
          toJSON: () => ({ endpoint: "https://push.invalid/1", keys: { p256dh: "k", auth: "a" } }),
          unsubscribe: async () => { have = false; return true; },
        };
        const reg = {
          pushManager: {
            getSubscription: async () => (have ? sub : null),
            subscribe: async () => { have = true; return sub; },
          },
        };
        Object.defineProperty(navigator, "serviceWorker", {
          value: { getRegistration: async () => reg, register: async () => reg, ready: Promise.resolve(reg) },
          configurable: true,
        });
      }, { permission, subscribed, ask });
      await p.route("**/chorale/react/api/push", async (route) => {
        if (route.request().method() === "GET") {
          return route.fulfill({ json: { publicKey: btoa("\x04abc") } });
        }
        const body = route.request().postDataJSON();
        mac.posts.push(body);
        const n = mac.posts.filter((b) => b.choices).length;
        if (body.choices && slow) await new Promise((r) => setTimeout(r, slow));
        const bad = body.choices && mac.fail(n);
        if (bad) return route.fulfill({ status: bad, body: "" });
        if (body.choices) mac.choices = body.choices;
        return route.fulfill({ json: { ok: true, choices: mac.choices } }).catch(() => {});
      });
    });
    return { ...ctx, mac };
  };

  // 1. Overlapping saves: first kept by Mac, second fails -> UI rolls back to first.
  const overlap = await stageSettings({ slow: 250 });
  const needs = overlap.page.getByRole("checkbox", { name: "When a singer needs me" });
  const finishes = overlap.page.getByRole("checkbox", { name: "When a singer finishes something I asked for" });
  await needs.waitFor();
  overlap.mac.fail = (n) => (n === 2 ? 500 : 0);
  await needs.click();
  await overlap.page.waitForTimeout(40);
  await finishes.click();
  await overlap.page.getByRole("status").filter({ hasText: "Couldn’t save that." }).waitFor();
  assert.deepEqual(overlap.mac.choices, { needs: false, finishes: true, quiet: null });
  assert.equal(await needs.isChecked(), false);
  assert.equal(await finishes.isChecked(), true);
  await overlap.close();

  // 2. Focus moves to Turn on after turning off, and to "When a singer needs me" after turning on.
  const focus = await stageSettings();
  await focus.page.getByRole("button", { name: "Turn alerts off on this phone" }).press("Enter");
  const turnOn = focus.page.getByRole("button", { name: "Turn on alerts for this phone" });
  await focus.page.getByRole("status").filter({ hasText: "Alerts are off for this phone." }).waitFor();
  assert.equal(await turnOn.evaluate((el) => el === document.activeElement), true, "focus returns to turn-on button");
  await turnOn.press("Enter");
  const needsAfterOn = focus.page.getByRole("checkbox", { name: "When a singer needs me" });
  await needsAfterOn.waitFor();
  await focus.page.waitForFunction(() => document.activeElement?.getAttribute("role") === "checkbox");
  assert.equal(await needsAfterOn.evaluate((el) => el === document.activeElement), true, "focus moves to first checkbox");
  await focus.close();

  // 3. Dismissing permission keeps the Turn on button visible and focused with message.
  const dismissed = await stageSettings({ permission: "default", subscribed: false, ask: "default" });
  const retry = dismissed.page.getByRole("button", { name: "Turn on alerts for this phone" });
  await retry.press("Enter");
  await dismissed.page.getByRole("status").filter({ hasText: "Allow them in iPhone Settings" }).waitFor();
  assert.equal(await retry.count(), 1);
  assert.equal(await retry.evaluate((el) => el === document.activeElement), true, "focus stays on turn-on button");
  await dismissed.close();

  // 4. A 403 arriving on a save after AlertSettings unmounts still notifies onDenied.
  const late = await open(390, "?mode=settings", async (p) => {
    await p.addInitScript(() => {
      Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
      Object.defineProperty(window, "Notification", {
        value: { permission: "granted", requestPermission: async () => "granted" },
        configurable: true,
      });
      Object.defineProperty(window, "PushManager", { value: function PushManager() {}, configurable: true });
      const sub = {
        endpoint: "https://push.invalid/1",
        options: { applicationServerKey: null },
        toJSON: () => ({ endpoint: "https://push.invalid/1", keys: { p256dh: "k", auth: "a" } }),
        unsubscribe: async () => true,
      };
      Object.defineProperty(navigator, "serviceWorker", {
        value: { getRegistration: async () => ({ pushManager: { getSubscription: async () => sub, subscribe: async () => sub } }) },
        configurable: true,
      });
    });
    let release;
    const hold = new Promise((done) => (release = done));
    p.once("console", () => {});
    await p.route("**/chorale/react/api/push", async (route) => {
      if (route.request().method() === "GET") {
        return route.fulfill({ json: { publicKey: btoa("\x04abc") } });
      }
      const body = route.request().postDataJSON();
      if (!body.choices) {
        return route.fulfill({ json: { ok: true, choices: { needs: true, finishes: true, quiet: null } } });
      }
      await hold;
      return route.fulfill({ status: 403, body: "" });
    });
    p.__releaseLate = release;
  });
  await late.page.getByRole("checkbox", { name: "When a singer needs me" }).click();
  await late.page.evaluate(() => window.__unmountQuiet());
  late.page.__releaseLate();
  await late.page.waitForFunction(() => window.__quietDenied === 1);
  await late.close();
});
