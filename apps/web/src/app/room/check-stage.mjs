// What both checks of the Green Room open: the room in a real browser, through the server's own route and the phone's
// own handlers. The room, key and singers are all made up, in a temporary folder, and nothing here can reach a singer.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { after, before, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import * as engines from "playwright";
import { build } from "vite";
import { roomApi, roomReactApi } from "../../../../../scripts/phone-api.js";
import { reactRoute } from "../../../../../scripts/phone/answers/react.js";
import { grantGate } from "../../../../../scripts/phone/grant.js";
import { roomNotes, roomPost, roomReact } from "../../../../../scripts/phone/room.js";
import { writeReaction } from "../../../../../shared/choir/room/reactions.js";
import { writeNote } from "../../../../../shared/choir/room/store.js";

const web = fileURLToPath(new URL("../../..", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "react-room-"));
export const shots = process.env.ROOM_SHOTS;
const base = "/chorale/react/";
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const faceOf = (n) => ({ skin: n % 6, hair: (n * 2) % 6, style: n % 4, glasses: n === 1, beard: false, moustache: false });
const face = "api/faces/251100-claude-working-603995.svg";
export let world;
let server, browser, origin, rooms = 0;

const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><link rel="stylesheet" href="${base}part.css"><title>Green Room check</title></head>
<body><div id="root"></div><script type="module" src="${base}part.js"></script></body></html>`;

before(async () => {
  const release = join(temp, "release");
  if (shots) mkdirSync(shots, { recursive: true });
  await build({
    root: web, configFile: false, base, logLevel: "error",
    plugins: [react(), tailwindcss()],
    define: { "process.env.NODE_ENV": '"production"' },
    resolve: { alias: { "@": join(web, "src") } },
    build: { outDir: release, emptyOutDir: true, lib: { entry: join(web, "src/app/room/check-harness.tsx"), formats: ["es"], fileName: () => "part.js", cssFileName: "part" } },
  });
  writeFileSync(join(release, "index.html"), page);
  server = createServer(async (req, res) => {
    const path = req.url.split("?")[0];
    if (path.startsWith(base + "api/")) {
      const key = `${req.method} ${path.slice(base.length + 4)}`;
      world.asked.push(key);
      Object.assign(req.headers, { "tailscale-user-login": "owner", "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": world.allow ? [{ access: true }] : [] }) });
      // Tailscale serves the real page over https, and the server refuses a change from anywhere else.
      if (req.headers.origin === origin) req.headers.origin = origin.replace("http:", "https:");
      if (world.down) return req.socket.destroy();
      if (world.off) return res.writeHead(world.off).end();
      const { hold, lose } = world.odd[key] ?? {};
      const end = res.end.bind(res);
      // The Mac did its part, and the page hears late or never.
      if (hold || lose) res.end = (...sent) => void Promise.resolve(hold).then(() => (lose ? res.destroy() : end(...sent)));
      return world.route(req, res);
    }
    const file = extname(path) ? path.slice(base.length) : "index.html";
    try {
      res.writeHead(200, { "Content-Type": types[extname(file)] }).end(readFileSync(join(release, file)));
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await engines[process.env.WEB_BROWSER ?? "chromium"].launch();
});
after(async () => {
  await browser?.close();
  server?.close();
  rmSync(temp, { recursive: true, force: true });
});

export const started = Date.now() - 3 * 3600000;
export const idOf = (n) => `${started + n}-${String(n).padStart(12, "0")}`;
export const singer = (name, app = "codex", session = "made-up-" + name) => ({ name, face: faceOf(name.length), app, session, verified: true });
export const add = (n, author, extra = {}) =>
  writeNote(world.folder, { v: 1, id: idOf(n), at: started + n, text: `Note ${n}. The lantern song is in the folder.`, to: null, project: null, links: [], author, ...extra });
export const cast = (...names) => names.map((name, i) => ({ address: `t${i + 1}`, name, face, app: "claude", status: "working" }));

beforeEach(async () => {
  const folder = join(temp, "room-" + ++rooms), keyPaths = { keyPath: join(temp, `key-${rooms}.key`), pubPath: join(temp, `key-${rooms}.pub`) };
  const host = origin.slice(7), guard = { host, login: "owner", granted: grantGate("1", { host, login: "owner" }) };
  world = { folder, asked: [], allow: true, down: false, odd: {}, agents: cast("Wren", "Sage") };
  const paths = { folder, keyPaths };
  world.route = reactRoute({
    env: { CHORALE_REACT_ENABLED: "1", CHORALE_REACT_ROOT: join(temp, "release"), CHORALE_REACT_SEND: "1" }, host, warn() {}, granted: guard.granted,
    singers: { list: async () => world.agents },
    talk: { room: roomApi({ ...guard, notes: roomNotes(folder, keyPaths), post: roomPost(paths) }), roomReact: roomReactApi({ ...guard, react: roomReact(paths) }) },
  });
});

export async function open({ width = 390, height = 740, size = 20, keyboard, before, motion, beside } = {}) {
  const context = beside ?? await browser.newContext({ viewport: { width, height }, hasTouch: true, reducedMotion: motion ?? "reduce" });
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(7000);
  page.on("pageerror", (error) => errors.push(error.message));
  // The server's own checks want the page to be at the address it names.
  // Her own choice of size, under the name the page reads.
  await page.addInitScript((size) => localStorage.setItem("choraleSize", size), String(size));
  // A phone's keyboard takes the bottom of the page and leaves the window as it was.
  if (keyboard) await page.addInitScript((left) => Object.defineProperty(visualViewport, "height", { get: () => left }), keyboard);
  if (before) await page.addInitScript(before);
  await page.goto(`${origin}${base}room`);
  const notes = page.getByLabel("Green Room notes"), box = page.getByRole("textbox", { name: "Note for the Green Room" });
  return {
    context, page, notes, box, send: page.getByRole("button", { name: "Post note" }),
    note: (n) => page.locator(`article[data-id="${idOf(n)}"]`),
    says: (text) => page.getByRole("status").filter({ hasText: text }).waitFor(),
    gap: () => notes.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop),
    topOf: (n) => page.locator(`article[data-id="${idOf(n)}"]`).evaluate((el) => el.getBoundingClientRect().top),
    async up(to) {
      await notes.hover();
      await notes.evaluate((el) => el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -10 })));
      await notes.evaluate((el, to) => (el.scrollTop = to), to);
      await page.waitForTimeout(100);
    },
    draft: () => page.evaluate(() => JSON.parse(localStorage.getItem("choraleRoomDraft"))),
    async close() {
      assert.deepEqual(errors, []);
      await context.close();
    },
  };
}
export const many = async (from, to, name = (n) => (n % 3 ? "Wren" : "Sage")) => { for (let n = from; n < to; n++) await add(n, singer(name(n))); };
export const reactAs = (n, name, mark) => writeReaction(world.folder, idOf(n), "made-up-" + name, { v: 1, noteId: idOf(n), mark, at: Date.now(), author: singer(name) });
