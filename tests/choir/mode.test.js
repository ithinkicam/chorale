import { test } from "node:test";
import assert from "node:assert/strict";
import {
  active,
  sessionKey,
  showing,
  switchMode,
} from "../../native/composer/mode.js";
import { resumeId, codexPath } from "../../shared/choir/match.js";
test("Conversation follows the exact terminal without adopting a sibling", () => {
  const a = { address: "a", tab: "1", app: "codex" },
    b = { ...a, address: "b" };
  let prefs;
  const get = () => prefs,
    set = (_, v) => (prefs = v);
  const commands = [];
  switchMode(a, true, get, set, (_, args) => commands.push(args.child));
  assert.equal(showing(a, get), true);
  assert.equal(showing(b, get), false);
  assert.equal(active({ tab: "1", terminal: "shell" }, [a, b]), null);
  assert.equal(active({ tab: "1", terminal: "a", shown: "b" }, [a, b]), b);
  assert.notEqual(sessionKey(a), sessionKey({ ...a, tab: "2" }));
  switchMode(a, false, get, set, (_, args) => commands.push(args.child));
  assert.deepEqual(commands, ["chorale-reader", "main"]);
});
test("Codex requires an exact resume ID or a unique open rollout", () => {
  const id = "12345678-1234-1234-1234-123456789abc";
  const path =
    "/sessions/2026/12/21/rollout-2026-12-21T11-29-44-" + id + ".jsonl";
  assert.equal(resumeId(["codex", "resume", id]), id);
  assert.equal(resumeId(["codex", "resume", "--last"]), null);
  assert.equal(codexPath("/sessions", path, id), path);
  assert.equal(codexPath("/sessions", path + "\n" + path, null), null);
  assert.equal(codexPath("/sessions", path, id.replace("a", "f")), null);
});

test("A resume id is read with or without the flag that skips the shared server", () => {
  const id = "12345678-1234-1234-1234-123456789abc";
  assert.equal(resumeId(["/bin/codex", "--no-daemon", "resume", id]), id);
  assert.equal(resumeId(["codex", "--other", "resume", id]), null);
  assert.equal(resumeId(["codex", "resume", "--no-daemon", id]), null);
  assert.equal(resumeId(["codex", "--no-daemon", "--no-daemon", "resume", id]), null);
  assert.equal(resumeId(["codex", "--no-daemon"]), null);
});

import { plainView, togglePlain } from "../../native/composer/mode.js";

test("Mac words only follows a known conversation and keeps the latest hundred choices", () => {
  let saved;
  const read = () => saved, write = (_, value) => (saved = value);
  const state = { target: { app: "codex" }, history: {} };
  togglePlain(state, read, write);
  assert.equal(saved, undefined);
  const visit = path => { state.conversation = state.history.path = path; };
  visit("/one");
  togglePlain(state, read, write);
  assert.equal(plainView(state, read), true);
  state.history.path = "/two";
  assert.equal(plainView(state, read), false);
  visit("/two");
  assert.equal(plainView(state, read), false);
  visit("/one");
  togglePlain(state, read, write);
  assert.equal(plainView(state, read), false);
  for (let i = 0; i < 101; i++) {
    visit("/" + i);
    togglePlain(state, read, write);
  }
  visit("/0");
  assert.equal(plainView(state, read), false);
  visit("/1");
  assert.equal(plainView(state, read), true);
});
