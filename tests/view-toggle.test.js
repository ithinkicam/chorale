import { test } from "node:test";
import assert from "node:assert/strict";
import { STACK, CHAT, TERMINAL, followAgent, viewOf, setView, canChat, headerControls } from "../shared/view-toggle.js";

const agents = [
  { address: "t1", tab: "A", pane: "p1", app: "claude-code" },
  { address: "t2", tab: "A", pane: "p2", app: "claude-code" },
  { address: "t3", tab: "B", pane: "p3", app: "antigravity" },
];

test("The chat follows the focused agent in the shown tab", () => {
  assert.equal(followAgent({ focused: { tab: "A", terminal: "t2" }, agents, previous: null }), "t2");
  assert.equal(followAgent({ focused: { tab: "A", terminal: "t1" }, agents, previous: "t2" }), "t1");
  assert.equal(followAgent({ focused: { tab: "B", terminal: "t3" }, agents, previous: "t1" }), "t3");
});

test("When the chat has the keyboard, it keeps following the agent it was showing in that tab", () => {
  assert.equal(followAgent({ focused: { tab: "A", terminal: null }, agents, previous: "t2" }), "t2");
  assert.equal(followAgent({ focused: { tab: "A", terminal: null }, agents, previous: "t3" }), "t1");
  assert.equal(followAgent({ focused: { tab: "A", terminal: "shell" }, agents, previous: "t2" }), "t2");
});

test("A tab with no agent follows nothing", () => {
  assert.equal(followAgent({ focused: { tab: "C", terminal: "t9" }, agents, previous: "t1" }), null);
  assert.equal(followAgent({ focused: null, agents, previous: "t1" }), null);
});

test("Each agent keeps the view it was left in, and an agent never toggled shows its terminal", () => {
  const views = { t1: "chat", t2: "terminal" };
  assert.equal(viewOf(views, "t1"), "chat");
  assert.equal(viewOf(views, "t2"), "terminal");
  assert.equal(viewOf(views, "t5"), "terminal");
  assert.equal(viewOf(undefined, "t1"), "terminal");
  assert.equal(viewOf(views, null), "terminal");
});

test("Switching an agent's view records it and selects that child of the stack", () => {
  let store = { "chorale.views": { t1: "terminal" } };
  const ran = [];
  const host = {
    shared: (k) => store[k],
    setShared: (k, v) => { store = { ...store, [k]: v }; },
    run: (name, args) => ran.push([name, args]),
  };
  setView({ address: "t1", view: "chat", ...host });
  assert.deepEqual(store["chorale.views"], { t1: "chat" });
  assert.deepEqual(ran.at(-1), ["layout.select", { stack: STACK, child: CHAT }]);
  setView({ address: "t2", view: "terminal", ...host });
  assert.deepEqual(store["chorale.views"], { t1: "chat", t2: "terminal" });
  assert.deepEqual(ran.at(-1), ["layout.select", { stack: STACK, child: TERMINAL }]);
});

test("Only agents whose conversation the chat can read get the toggle", () => {
  assert.equal(canChat("claude-code"), true);
  
  assert.equal(canChat("codex"), false);
  assert.equal(canChat(null), false);
  assert.equal(headerControls({ status: "idle", app: "claude-code" }).toggle, true);
  assert.equal(headerControls({ status: "idle", app: "codex" }).toggle, false);
  assert.equal(headerControls({ status: null, app: null }).toggle, false);
});

test("Agent panes have no close button in their header, and other panes keep it", () => {
  assert.equal(headerControls({ status: "working", app: "claude-code" }).close, false);
  assert.equal(headerControls({ status: "idle", app: "antigravity" }).close, false);
  assert.equal(headerControls({ status: null, app: null }).close, true);
});
