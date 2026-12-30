// The real Mac composer in a pretend window that has heights, a scroll position
// and a clock moved by hand. It keeps to what Herdr's gpui-kit.d.ts says: the
// position is the last layout's, a request to reveal runs once after layout and
// moves as little as it can, and a page that gets shorter pulls the position up.
// `world.remount` says how the list's first layout goes after it was out of sight:
// "top" loses the position, and "short" has room for only the first few rows.
import { mock } from "node:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { folderWith, kit } from "../../../native/fake.js";
import { temporary } from "../../tidy/temporary.js";

const row = 24, wide = 60;
const rows = (text, room = 540) => text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / Math.floor(room / 9))), 0) * row;
const beside = (el) => el.kind === "h_flex" && !el.set.flex_wrap;

/** How tall an element is drawn, from its own sizes and what is in it. */
function tall(el, room = 540) {
  if (typeof el === "string") return rows(el, room);
  if (!el?.kids) return 0;
  const { h, size, min_h = 0, p = 0, py = p, pt = py, pb = py, gap = 0, max_h = Infinity } = el.set;
  if (h ?? size) return h ?? size;
  const own = (kid) => kid?.set?.w ?? kid?.set?.size;
  const fixed = beside(el) ? el.kids.reduce((sum, kid) => sum + (own(kid) ?? 0), 0) + gap * Math.max(0, el.kids.length - 1) : 0;
  const kids = el.kids.map((kid) => tall(kid, own(kid) ?? room - fixed));
  const inside = beside(el) || el.kind === "Button" ? Math.max(0, ...kids) : kids.reduce((a, b) => a + b, 0) + gap * Math.max(0, kids.length - 1);
  return Math.min(max_h, Math.max(min_h, inside + pt + pb + (el.words ? rows(el.words, room) : 0) + (el.kind === "Textarea" ? 3 * row : 0)));
}
const find = (el, test) => (el?.kids && test(el) ? el : (el?.kids ?? []).map((kid) => find(kid, test)).find(Boolean));
const named = (el, name) => find(el, (one) => one.name === name);

const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise(setImmediate);
};

export async function open(pages, { height = 800, options = {} } = {}) {
  let now = Date.UTC(2026, 0, 5, 18);
  mock.timers.enable({ apis: ["Date"], now });
  const home = temporary("chorale-scroll");
  const world = (globalThis.choraleWindow = {
    home, pages, options, focus: null, views: {}, slow: null, window: null, still: false, shared: {}, looks: 0, lost: false,
    read(path) {
      if (!path.includes("/room/left/")) throw Error("No file");
      return readFileSync(path, "utf8");
    },
    list: Object.keys(pages).map((address) => ({ address, tab: address, app: "claude-code", status: "working", program: { key: "claude-code", name: "Claude Code" } })),
    hc: async (args) => ({ code: 0, stdout: JSON.stringify({ address: args[1], created_ms: 1, foreground: { pid: 7, start_ms: 1 } }) }),
    async exec(file, args) {
      if (world.slow) await world.slow;
      // A singer's note is a real file here, looked at with the Mac's own tools.
      if (
        file === "/sbin/sha256" ||
        args.at(-1)?.includes("/room/left/") ||
        file === "/usr/bin/id" ||
        ((file === "/usr/bin/stat" || file === "/bin/mkdir" || file === "/bin/chmod") &&
          args.some((a) => String(a).includes("/.local/share/chorale/drafts") || String(a).includes(world.home)))
      ) {
        if (args.at(-1)?.includes("/room/left/")) {
          world.looks++;
          if (world.lost) throw Error("Too slow");
        }
        const { status: code, stdout, stderr } = spawnSync(file, args, { encoding: "utf8" });
        return { code, stdout, stderr };
      }
      if (file === "defaults") return { code: 0, stdout: world.still ? "1\n" : "0\n" };
      const name = "00000000-0000-4000-8000-000000000001.png";
      if (file === "/bin/realpath") return { code: 0, stdout: args[0] + "\n" };
      if (file.endsWith("env")) return { code: 0, stdout: name + "\n300\n400\nA made-up diagram" };
      return { code: 0, stdout: name + "\n1.5\n" };
    },
  });
  for (const one of world.list) world.views[JSON.stringify([one.address, one.tab, one.app, one.program.key])] = true;
  const folder = await folderWith(`
const world = globalThis.choraleWindow;
export const agents = () => world.list;
export const terminals = () => [];
export const focused = () => world.focus;
export const shared = (key) => key === "chorale-dev.conversations" ? world.views : world.shared[key] ?? null;
export const setShared = (key, value) => { world.shared[key] = value; };
export const checking = () => false;
export const theme = () => new Proxy({}, { get: () => "#c4adff" });
export const home = () => world.home;
export const appHome = () => world.home;
export const window = () => world.window;
export const hc = (args) => world.hc(args);
export const { exec } = world;
export const readTextFile = async (path) => world.read(path);
export const writeTextFile = async () => null;
export const pickFiles = async () => [];
export const nextCommand = () => new Promise(resolve => { world.command = resolve; });
export const settings = () => ({});
export const layoutOptions = () => world.options;`, {
    "package.json": '{"type":"module"}',
    "reader.js": `export const readConversation = async (agent) => globalThis.choraleWindow.pages[agent.address];
export const findSession = async () => null;`,
  }, kit);

  let drawn = false, sleepers = [], on = true, draws = 0;
  const cx = {
    notify: () => (drawn = false),
    sleep: (ms) => new Promise((wake) => on && sleepers.push({ at: now + ms, wake })),
    spawn: (task) => void task(cx),
  };
  const { default: Composer } = await import(pathToFileURL(join(folder, "composer.js")));
  const view = new Composer();
  view.init({}, cx);
  const state = () => view.sessions.get(view.key);
  let tree, list, last;
  function layout() {
    drawn = true;
    draws++;
    tree = view.render();
    list = find(tree, (el) => el.name?.startsWith("reading-") && el.set.track_scroll);
    const back = list && list.name !== last && world.remount;
    last = list?.name;
    if (!list) return;
    const { frame } = state().scroll;
    const draft = named(tree, "draft-area"), { px, pt, gap } = list.set;
    let top = pt;
    frame.rows = list.kids.map((kid) => {
      const one = { top, height: tall(kid, 540), kid };
      top += one.height + gap;
      return one;
    });
    frame.viewport = height - tall(draft);
    frame.content = Math.max(frame.viewport, top - gap);
    const wanted = frame.rows[frame.wanted];
    frame.wanted = null;
    if (wanted && wanted.top < frame.y) frame.y = wanted.top;
    else if (wanted && wanted.top + wanted.height > frame.y + frame.viewport) frame.y = wanted.top + wanted.height - frame.viewport;
    if (back === "top") frame.y = 0;
    if (back === "short") frame.y = Math.min(frame.y, 200);
    frame.y = Math.max(0, Math.min(frame.y, frame.content - frame.viewport));
  }
  async function pass(ms) {
    for (const end = now + ms; now < end; ) {
      now += 50;
      mock.timers.tick(50);
      const due = sleepers.filter(({ at }) => at <= now);
      sleepers = sleepers.filter(({ at }) => at > now);
      due.forEach(({ wake }) => wake());
      await settle();
      if (!drawn) layout();
    }
  }
  const frame = () => state().scroll.frame;
  const body = (el) => (typeof el === "string" ? el : el?.words || (el?.kids ?? []).map(body).join(" "));
  return {
    world, state, pass, frame,
    async look(address, ms = 2500, redraw = true) {
      world.focus = { terminal: address, tab: address };
      if (redraw) cx.notify();
      await pass(ms);
    },
    /** The wheel, by as many pixels. Up is a minus. */
    async wheel(by) {
      layout();
      list.set.on_scroll_wheel({ delta: { x: 0, y: -by } }, cx);
      frame().y = Math.max(0, Math.min(frame().y + by, frame().content - frame().viewport));
      await pass(600);
    },
    /** The words at the top of the window, and how far their row starts above it. */
    top() {
      const at = frame().rows.find(({ top, height }) => top + height > frame().y);
      return [body(at.kid).trim().slice(0, 60), Math.round(at.top - frame().y)];
    },
    atEnd: () => frame().content - frame().viewport - frame().y <= 1,
    shows: (words) => {
      const at = frame().rows.find(({ kid }) => body(kid).includes(words));
      return !!at && at.top < frame().y + frame().viewport && at.top + at.height > frame().y;
    },
    press(name) {
      const el = named(tree, name);
      if (!el?.clicks) throw Error("Nothing to press: " + name);
      el.clicks({}, cx);
    },
    key: (key) => tree.keys?.({ key }, cx),
    has: (name) => !!named(tree, name),
    words: (name) => body(named(tree, name)).trim(),
    find: (test) => find(tree, test),
    tall: (name) => tall(named(tree, name)),
    draws: () => draws,
    send: () => state().box.enter(cx, true),
    room: () => frame().viewport,
    draw: cx.notify,
    close() {
      on = false;
      mock.timers.reset();
    },
  };
}
