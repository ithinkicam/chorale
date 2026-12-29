import { test } from "node:test";
import assert from "node:assert/strict";
import { stalls, seatName, boardAgent, glance, SIDEBAR_STACK, sidebarView } from "../shared/loft-view.js";

const spaces = [{ id: "s1", name: "~" }, { id: "s2", name: "empty" }, { id: "s3", name: "plex-server" }];
const agent = (address, space, status, extra = {}) => ({ address, space, space_name: spaces.find((s) => s.id === space).name, status, app: "claude-code", tab_name: "1", pane_name: null, program: { name: "Claude Code" }, focused: false, ...extra });

test("Stalls follow the Spaces list's order, one per space that has agents", () => {
  const list = [agent("t9", "s3", "done"), agent("t1", "s1", "working"), agent("t2", "s1", "idle")];
  const got = stalls(list, spaces);
  assert.deepEqual(got.map((s) => s.name), ["~", "plex-server"]);
  assert.deepEqual(got[0].agents.map((a) => a.address), ["t1", "t2"]);
});

test("A stall needs you when any of its agents is blocked", () => {
  const got = stalls([agent("t1", "s1", "working"), agent("t2", "s1", "blocked"), agent("t9", "s3", "idle")], spaces);
  assert.deepEqual(got.map((s) => s.needs), [true, false]);
});

test("A seated agent is named by its pane, else its tab, else its terminal title, else its program", () => {
  assert.equal(seatName(agent("t1", "s1", "idle", { pane_name: "probe", tab_name: "Loft" })), "probe");
  assert.equal(seatName(agent("t1", "s1", "idle", { tab_name: "Kometa" })), "Kometa");
  assert.equal(seatName(agent("t1", "s1", "idle", { tab_name: "3", title: "✳ Terminal/chat toggle button" })), "Terminal/chat toggle button");
  assert.equal(seatName(agent("t1", "s1", "idle", { tab_name: "3", title: "agy --conversation=d8305b9a" })), "Claude Code");
  assert.equal(seatName(agent("t1", "s1", "idle", { tab_name: "3", title: "~/Dev/herdr-mods" })), "Claude Code");
  assert.equal(seatName(agent("t1", "s1", "idle", { tab_name: "3" })), "Claude Code");
  assert.equal(seatName(agent("t1", "s1", "idle", { tab_name: "3", program: null, app: "antigravity" })), "antigravity");
});

test("The message card follows the focused agent, else the first blocked one, else the first", () => {
  const a = agent("t1", "s1", "working"), b = agent("t2", "s1", "blocked"), c = agent("t3", "s1", "idle", { focused: true });
  assert.equal(boardAgent([a, b, c]).address, "t3");
  assert.equal(boardAgent([a, b]).address, "t2");
  assert.equal(boardAgent([a]).address, "t1");
  assert.equal(boardAgent([]), null);
});

test("The message card shows the latest reply and the steps since your last message", () => {
  const items = [
    { role: "you", text: "first" },
    { role: "steps", steps: [{}, {}] },
    { role: "agent", text: "old reply" },
    { role: "you", text: "second" },
    { role: "steps", steps: [{}, {}, {}] },
    { role: "agent", text: "middle" },
    { role: "steps", steps: [{}] },
    { role: "agent", text: "newest" },
  ];
  assert.deepEqual(glance(items), { steps: 4, reply: "newest" });
  assert.deepEqual(glance([{ role: "you", text: "hi" }]), { steps: 0, reply: null });
  assert.deepEqual(glance([]), { steps: 0, reply: null });
});

test("The switch offers List and Loft and selects that child of the sidebar stack", () => {
  const calls = [];
  sidebarView("loft", (cmd, args) => calls.push([cmd, args]));
  sidebarView("list", (cmd, args) => calls.push([cmd, args]));
  assert.deepEqual(calls, [
    ["layout.select", { stack: SIDEBAR_STACK, child: "sidebar-loft" }],
    ["layout.select", { stack: SIDEBAR_STACK, child: "sidebar-list-view" }],
  ]);
});
