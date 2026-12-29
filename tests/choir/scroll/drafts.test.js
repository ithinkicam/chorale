import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  chmod,
  lstat,
  mkdir,
  readdir,
  readFile,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { temporary } from "../../tidy/temporary.js";
import {
  MAX_DRAFT_BYTES,
  draftKeyFor,
  draftStore,
  parseDraftRecord,
  utf8Bytes,
} from "../../../native/composer/drafts.js";
import { conversationOf } from "../../../shared/choir/people.js";

const keyOf = (agent, history) =>
  draftKeyFor(agent, history ? conversationOf(agent, history) : null);

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";
const ID_C = "33333333-3333-4333-8333-333333333333";

const agentA = { address: "t1", tab: "a", app: "claude-code", program: { key: "claude-code" } };
const agentB = { address: "t2", tab: "b", app: "codex", program: { key: "codex" } };
const historyA = { sessionId: ID_A, path: `/claude/${ID_A}.jsonl`, items: [] };
const historyA2 = { sessionId: ID_C, path: `/claude/${ID_C}.jsonl`, items: [] };
const historyB = { id: ID_B, path: `/codex/rollout-${ID_B}.jsonl`, items: [] };

const runExec = (file, args = []) =>
  new Promise((resolve) =>
    execFile(file, args, { encoding: "utf8", timeout: 10000 }, (err, stdout, stderr) =>
      resolve({
        code: err ? (typeof err.code === "number" ? err.code : 1) : 0,
        stdout: stdout ?? "",
        stderr: stderr ?? "",
      }),
    ),
  );

function makeFs() {
  const execArgs = [];
  const logs = [];
  return {
    execArgs,
    logs,
    async read(path) {
      try {
        return await readFile(path, "utf8");
      } catch (err) {
        if (err.code === "ENOENT") return null;
        throw err;
      }
    },
    async write(path, text, expected) {
      let existing = null;
      try {
        existing = await readFile(path, "utf8");
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
      }
      if (expected !== existing) {
        const err = new Error("stale snapshot");
        err.code = "ECONFLICT";
        throw err;
      }
      // Deliberately emulate Herdr's writeTextFile creating mode 0644.
      await writeFile(path, text, { encoding: "utf8", mode: 0o644 });
    },
    async exec(file, args = []) {
      execArgs.push([file, ...args]);
      return runExec(file, args);
    },
  };
}

function makeState(initial = "") {
  let value = initial;
  const listeners = {};
  return {
    target: null,
    images: [],
    sending: false,
    importing: false,
    notice: "",
    box: {
      value: () => value,
      focused: false,
      focus() { this.focused = true; },
      blur() { this.focused = false; },
      on(name, fn) { listeners[name] = fn; },
      set_value(next) {
        value = next;
        listeners.change?.({}, { notify() {} });
      },
    },
    type(next, store, cx) {
      value = next;
      store.changed(this, next, cx);
    },
  };
}

function makeHarness(overrides = {}) {
  const root = temporary("chorale-drafts");
  const folder = join(root, "local/share/chorale/drafts");
  const io = makeFs();
  let clock = 1_800_000_000_000;
  let notifies = 0;
  const cx = {
    notify() { notifies++; },
    spawn(task) { void task(cx); },
    async sleep() {},
  };
  const store = draftStore({
    folder: () => folder,
    read: io.read,
    write: io.write,
    exec: io.exec,
    conversationOf,
    now: () => clock,
    debounceMs: 250,
    maxWaitMs: 1000,
    ...overrides,
  });
  return {
    root,
    folder,
    io,
    cx,
    store,
    notifies: () => notifies,
    advance(ms) { clock += ms; },
    now: () => clock,
  };
}

test("Drafts persist across restart, reload and switching for the exact conversation", async () => {
  const h = makeHarness();
  const s1 = makeState();
  await h.store.bind(s1, agentA, historyA, h.cx, true);
  s1.type("First paragraph\n\nSecond paragraph with detail", h.store, h.cx);

  // Before debounce expires, not written yet unless flushed.
  h.advance(249);
  assert.equal(h.store.tick(h.cx), false);
  h.advance(1);
  await h.store.flush(s1);
  assert.equal(h.store.trouble(s1), "");

  // Simulate switching away and back (flush on leave).
  s1.type("First paragraph\n\nSecond paragraph with detail and more", h.store, h.cx);
  await h.store.flush(s1);

  // Simulate full Herdr restart / mod reload with a brand-new store & state.
  const h2 = makeHarness({ folder: () => h.folder });
  const restarted = makeState();
  await h2.store.bind(restarted, agentA, historyA, h2.cx, true);
  assert.equal(restarted.box.value(), "First paragraph\n\nSecond paragraph with detail and more");
  assert.equal(h2.store.trouble(restarted), "");

  // Also test max-wait flush during continuous typing.
  restarted.type("a", h2.store, h2.cx);
  h2.advance(200);
  restarted.type("ab", h2.store, h2.cx);
  h2.advance(200);
  restarted.type("abc", h2.store, h2.cx);
  h2.advance(200);
  restarted.type("abcd", h2.store, h2.cx);
  h2.advance(200);
  restarted.type("abcde", h2.store, h2.cx);
  h2.advance(200);
  assert.equal(h2.store.tick(h2.cx), true);
  await h2.store.close();

  const h3 = makeHarness({ folder: () => h.folder });
  const afterClose = makeState();
  await h3.store.bind(afterClose, agentA, historyA, h3.cx, true);
  assert.equal(afterClose.box.value(), "abcde");

  // Unrelated conversation loads empty.
  const other = makeState();
  await h3.store.bind(other, agentB, historyB, h3.cx, true);
  assert.equal(other.box.value(), "");
  assert.notEqual(keyOf(agentA, historyA), keyOf(agentB, historyB));

  // Unresolved conversation returns null key.
  assert.equal(keyOf(agentA, null), null);
  assert.equal(keyOf({ ...agentA, address: "mini/t1" }, historyA), null);
});

test("Drafts never transfer on conversation clear, replacement process or different recipient", async () => {
  const h = makeHarness();
  const sA = makeState();
  await h.store.bind(sA, agentA, historyA, h.cx, true);
  sA.type("Private note for conversation A", h.store, h.cx);
  await h.store.flush(sA);

  // Conversation B already has its own saved draft.
  const sB = makeState();
  await h.store.bind(sB, agentB, historyB, h.cx, true);
  sB.type("Existing note for B", h.store, h.cx);
  await h.store.flush(sB);

  // /clear happens in terminal A while A's draft is still in the box (even if unflushed).
  sA.type("Unflushed note for conversation A", h.store, h.cx);
  await h.store.bind(sA, agentA, historyA2, h.cx, true);
  assert.equal(sA.box.value(), "Unflushed note for conversation A");
  assert.match(h.store.trouble(sA), /prior conversation/i);

  const checkA = makeState();
  await h.store.bind(checkA, agentA, historyA, h.cx, true);
  assert.equal(checkA.box.value(), "Unflushed note for conversation A");

  const checkA2 = makeState();
  await h.store.bind(checkA2, agentA, historyA2, h.cx, true);
  assert.equal(checkA2.box.value(), "");

  // Typing a new keystroke after /clear saves under A2 while keeping A's file intact.
  sA.type("Fresh draft for A2", h.store, h.cx);
  await h.store.flush(sA);
  assert.match(h.store.trouble(sA), /check draft/i);

  const verifyA = makeState();
  await h.store.bind(verifyA, agentA, historyA, h.cx, true);
  assert.equal(verifyA.box.value(), "Unflushed note for conversation A");

  const verifyA2 = makeState();
  await h.store.bind(verifyA2, agentA, historyA2, h.cx, true);
  assert.equal(verifyA2.box.value(), "Fresh draft for A2");

  // Clean /clear with empty box loads A2 directly with no transfer from A.
  const emptySwitch = makeState();
  await h.store.bind(emptySwitch, agentA, historyA, h.cx, true);
  assert.equal(emptySwitch.box.value(), "Unflushed note for conversation A");
  emptySwitch.type("", h.store, h.cx);
  await h.store.flush(emptySwitch);
  await h.store.bind(emptySwitch, agentA, historyA2, h.cx, true);
  assert.equal(emptySwitch.box.value(), "Fresh draft for A2");

  // Replacement process in terminal A with a new conversation never inherits A.
  const replacement = makeState();
  await h.store.bind(replacement, agentA, historyA2, h.cx, true);
  assert.equal(replacement.box.value(), "Fresh draft for A2");
  assert.notEqual(replacement.box.value(), "Unflushed note for conversation A");

  // Recipient B still has only B's draft.
  const verifyB = makeState();
  await h.store.bind(verifyB, agentB, historyB, h.cx, true);
  assert.equal(verifyB.box.value(), "Existing note for B");
});

test("Drafts never overwrite newer edits saved elsewhere", async () => {
  const h = makeHarness();
  const s1 = makeState();
  const s2 = makeState();
  await h.store.bind(s1, agentA, historyA, h.cx, true);
  await h.store.bind(s2, agentA, historyA, h.cx, true);

  s1.type("Older baseline", h.store, h.cx);
  await h.store.flush(s1);

  // s2 loads the same baseline, then s1 saves a newer edit.
  const s2Fresh = makeState();
  await h.store.bind(s2Fresh, agentA, historyA, h.cx, true);
  assert.equal(s2Fresh.box.value(), "Older baseline");

  h.advance(500);
  s1.type("Newer edit saved from window one", h.store, h.cx);
  await h.store.flush(s1);

  // s2Fresh tries to save stale edits on top of s1's newer edit.
  h.advance(100);
  s2Fresh.type("Conflicting stale edit from window two", h.store, h.cx);
  await h.store.flush(s2Fresh);

  // Disk keeps window one's newer edit; window two keeps its local text and surfaces conflict.
  assert.equal(s2Fresh.box.value(), "Conflicting stale edit from window two");
  assert.match(h.store.trouble(s2Fresh), /newer/i);

  const check = makeState();
  await h.store.bind(check, agentA, historyA, h.cx, true);
  assert.equal(check.box.value(), "Newer edit saved from window one");

  // Typing before initial load finishes must not overwrite an existing saved draft either.
  let releaseRead;
  const readGate = new Promise((r) => { releaseRead = r; });
  const slowRead = makeHarness({
    folder: () => h.folder,
    read: async (path) => {
      await readGate;
      return h.io.read(path);
    },
  });
  const racer = makeState();
  const binding = slowRead.store.bind(racer, agentA, historyA, slowRead.cx, true);
  racer.type("Typed before load finished", slowRead.store, slowRead.cx);
  releaseRead();
  await binding;
  await slowRead.store.flush(racer);

  assert.equal(racer.box.value(), "Newer edit saved from window one\n\nTyped before load finished");
  assert.equal(slowRead.store.canRestore(racer), false);
  assert.equal(slowRead.store.trouble(racer), "");

  const afterRace = makeState();
  await h.store.bind(afterRace, agentA, historyA, h.cx, true);
  assert.equal(afterRace.box.value(), "Newer edit saved from window one\n\nTyped before load finished");
});

test("Accidental clear preserves previous draft for explicit local restore", async () => {
  const h = makeHarness();
  const s = makeState();
  await h.store.bind(s, agentA, historyA, h.cx, true);
  const longText = "A long carefully written draft that Cami really does not want to lose.";
  s.type(longText, h.store, h.cx);
  await h.store.flush(s);

  // Simulate Cmd+A then Backspace.
  h.advance(300);
  s.type("", h.store, h.cx);
  await h.store.flush(s);

  assert.equal(s.box.value(), "");
  assert.equal(h.store.canRestore(s), true);

  // Restart does NOT auto-restore text, but still offers explicit local restore.
  const h2 = makeHarness({ folder: () => h.folder });
  const restarted = makeState();
  await h2.store.bind(restarted, agentA, historyA, h2.cx, true);
  assert.equal(restarted.box.value(), "");
  assert.equal(h2.store.canRestore(restarted), true);

  // Explicit restore brings back the exact previous draft and clears restore offer.
  const result = await h2.store.restorePrevious(restarted, h2.cx);
  assert.equal(result.ok, true);
  assert.equal(restarted.box.value(), longText);
  assert.equal(h2.store.canRestore(restarted), false);

  // Also handles huge single-step shrink (Cmd+A then stray keypress).
  restarted.type("x", h2.store, h2.cx);
  await h2.store.flush(restarted);
  assert.equal(h2.store.canRestore(restarted), false); // box is non-empty, never auto-overwrite
  restarted.type("", h2.store, h2.cx);
  await h2.store.flush(restarted);
  assert.equal(h2.store.canRestore(restarted), true);
  const restored2 = await h2.store.restorePrevious(restarted, h2.cx);
  assert.equal(restored2.ok, true);
  assert.equal(restarted.box.value(), longText);

  // Restore refuses if box already has text.
  restarted.type("", h2.store, h2.cx);
  await h2.store.flush(restarted);
  restarted.type("new typing", h2.store, h2.cx);
  const refused = await h2.store.restorePrevious(restarted, h2.cx);
  assert.equal(refused.ok, false);
  assert.equal(restarted.box.value(), "new typing");

  // Restore refuses if disk has a newer non-empty draft from elsewhere.
  const other = makeState();
  await h.store.bind(other, agentA, historyA, h.cx, true);
  h.advance(1000);
  other.type("Brand new draft saved elsewhere", h.store, h.cx);
  await h.store.flush(other);

  restarted.type("", h2.store, h2.cx);
  const blocked = await h2.store.restorePrevious(restarted, h2.cx);
  assert.equal(blocked.ok, false);
  assert.match(h2.store.trouble(restarted), /newer/i);

  // Explicit dismiss clears previous offer across restart.
  const h3 = makeHarness();
  const s3 = makeState();
  await h3.store.bind(s3, agentA, historyA, h3.cx, true);
  s3.type("Temporary draft to dismiss", h3.store, h3.cx);
  await h3.store.flush(s3);
  s3.type("", h3.store, h3.cx);
  await h3.store.flush(s3);
  assert.equal(h3.store.canRestore(s3), true);
  await h3.store.dismissPrevious(s3, h3.cx);
  assert.equal(h3.store.canRestore(s3), false);

  // Restore refuses across different conversations.
  const sOther = makeState();
  await h3.store.bind(sOther, agentB, historyB, h3.cx, true);
  assert.equal(h3.store.canRestore(sOther), false);
});

test("Draft clears after confirmed send and stays saved on failure or newer edits", async () => {
  const h = makeHarness();
  const s = makeState();
  await h.store.bind(s, agentA, historyA, h.cx, true);

  s.type("Message to send", h.store, h.cx);
  await h.store.flush(s);

  // Failed send keeps draft on disk and in box.
  const afterFail = makeState();
  await h.store.bind(afterFail, agentA, historyA, h.cx, true);
  assert.equal(afterFail.box.value(), "Message to send");

  // Confirmed send with newer edit typed while in flight keeps the newer edit!
  s.type("Message to send plus follow-up edit", h.store, h.cx);
  await h.store.clearAfterSend(s, "Message to send");
  assert.equal(s.box.value(), "Message to send plus follow-up edit");

  const afterPartial = makeState();
  await h.store.bind(afterPartial, agentA, historyA, h.cx, true);
  assert.equal(afterPartial.box.value(), "Message to send plus follow-up edit");

  // Confirmed send when box matches clears text AND previous (no accidental-clear offer).
  await h.store.clearAfterSend(s, "Message to send plus follow-up edit");
  assert.equal(s.box.value(), "");
  assert.equal(h.store.canRestore(s), false);

  const afterSend = makeState();
  await h.store.bind(afterSend, agentA, historyA, h.cx, true);
  assert.equal(afterSend.box.value(), "");
  assert.equal(h.store.canRestore(afterSend), false);

  // Confirmed queue clears box & disk without creating an accidental-clear restore offer.
  s.type("Queued follow-up", h.store, h.cx);
  await h.store.flush(s);
  await h.store.clearAfterQueue(s, "Queued follow-up");
  assert.equal(s.box.value(), "");
  assert.equal(h.store.canRestore(s), false);
});

test("Draft storage uses private permission-restricted files outside the staged mod and surfaces failures", async () => {
  const h = makeHarness();
  const s = makeState();
  await h.store.bind(s, agentA, historyA, h.cx, true);
  s.type("Sensitive private draft", h.store, h.cx);
  await h.store.flush(s);

  // Verify directory is 0700 and file is 0600 (even though write mocked 0644).
  const dirStat = await lstat(h.folder);
  assert.equal(dirStat.isDirectory(), true);
  assert.equal(dirStat.mode & 0o777, 0o700);
  const files = await readdir(h.folder);
  assert.equal(files.length, 1);
  assert.match(files[0], /^[0-9a-f]{64}\.json$/);
  const fileStat = await lstat(join(h.folder, files[0]));
  assert.equal(fileStat.isFile(), true);
  assert.equal(fileStat.mode & 0o777, 0o600);

  // Directory replaced with a symlink is refused and surfaced.
  const hSym = makeHarness();
  const realTarget = join(hSym.root, "elsewhere");
  await mkdir(realTarget, { recursive: true, mode: 0o700 });
  await mkdir(join(hSym.root, "local/share/chorale"), { recursive: true });
  await symlink(realTarget, hSym.folder);
  const sSym = makeState();
  await hSym.store.bind(sSym, agentA, historyA, hSym.cx, true);
  sSym.type("Should not write through symlink", hSym.store, hSym.cx);
  await hSym.store.flush(sSym);
  assert.match(hSym.store.trouble(sSym), /private|directory|folder/i);
  assert.deepEqual(await readdir(realTarget), []);

  // Group/other writable directory is refused on read until safe.
  const hLoose = makeHarness();
  await mkdir(hLoose.folder, { recursive: true, mode: 0o777 });
  await chmod(hLoose.folder, 0o777);
  const key = keyOf(agentA, historyA);
  const hash = (await runExec("/sbin/sha256", ["-q", "-s", key])).stdout.trim();
  const record = JSON.stringify({
    v: 1,
    key,
    text: "Untrusted text",
    rev: 1,
    updatedAt: 1000,
    previous: null,
  });
  await writeFile(join(hLoose.folder, hash + ".json"), record, { mode: 0o600 });
  const sLoose = makeState();
  await hLoose.store.bind(sLoose, agentA, historyA, hLoose.cx, true);
  assert.equal(sLoose.box.value(), "");
  assert.match(hLoose.store.trouble(sLoose), /permission|private/i);

  // Corrupt JSON on disk is surfaced without crashing.
  const hCorrupt = makeHarness();
  await mkdir(hCorrupt.folder, { recursive: true, mode: 0o700 });
  await chmod(hCorrupt.folder, 0o700);
  await writeFile(join(hCorrupt.folder, hash + ".json"), "{broken", { mode: 0o600 });
  const sCorrupt = makeState();
  await hCorrupt.store.bind(sCorrupt, agentA, historyA, hCorrupt.cx, true);
  assert.match(hCorrupt.store.trouble(sCorrupt), /read|damaged|corrupt/i);

  // Write failure surfaces error and keeps draft in memory.
  const hFail = makeHarness({
    write: async () => { throw new Error("disk full"); },
  });
  const sFail = makeState();
  await hFail.store.bind(sFail, agentA, historyA, hFail.cx, true);
  sFail.type("Secret text must survive error", hFail.store, hFail.cx);
  await hFail.store.flush(sFail);
  assert.equal(sFail.box.value(), "Secret text must survive error");
  assert.match(hFail.store.trouble(sFail), /save|storage/i);
  assert.equal(hFail.store.trouble(sFail).includes("Secret text"), false);

  // chmod failure after write surfaces permission error.
  const hChmodFail = makeHarness({
    exec: async (file, args = []) => {
      if (file === "/bin/chmod" && args[0] === "600") {
        return { code: 1, stdout: "", stderr: "Operation not permitted" };
      }
      return runExec(file, args);
    },
  });
  const sChmod = makeState();
  await hChmodFail.store.bind(sChmod, agentA, historyA, hChmodFail.cx, true);
  sChmod.type("Needs private mode", hChmodFail.store, hChmodFail.cx);
  await hChmodFail.store.flush(sChmod);
  assert.match(hChmodFail.store.trouble(sChmod), /permission/i);
});

test("Drafts over the safe size limit fail visibly without truncating or losing typed text", async () => {
  const h = makeHarness();
  const s = makeState();
  await h.store.bind(s, agentA, historyA, h.cx, true);

  const valid = "small baseline";
  s.type(valid, h.store, h.cx);
  await h.store.flush(s);

  const oversized = "x".repeat(MAX_DRAFT_BYTES + 100);
  s.type(oversized, h.store, h.cx);
  await h.store.flush(s);

  assert.equal(s.box.value(), oversized);
  assert.match(h.store.trouble(s), /large/i);
  assert.equal(utf8Bytes("é") === 2, true);

  // Previous valid saved draft stays intact and untruncated on disk.
  const check = makeState();
  await h.store.bind(check, agentA, historyA, h.cx, true);
  assert.equal(check.box.value(), valid);
});

test("No draft text is logged or written to shared preferences", async () => {
  const secret = "UNIQUE_PRIVATE_DRAFT_SENTINEL_9f8e7d";
  const h = makeHarness();
  const logged = [];
  const origLog = console.log;
  const origWarn = console.warn;
  const origErr = console.error;
  console.log = (...a) => logged.push(a.join(" "));
  console.warn = (...a) => logged.push(a.join(" "));
  console.error = (...a) => logged.push(a.join(" "));
  try {
    const s = makeState();
    await h.store.bind(s, agentA, historyA, h.cx, true);
    s.type(secret, h.store, h.cx);
    await h.store.flush(s);
    s.type("", h.store, h.cx);
    await h.store.flush(s);
    await h.store.restorePrevious(s, h.cx);
    await h.store.clearAfterSend(s, secret);

    assert.equal(logged.some((l) => l.includes(secret)), false);
    assert.equal(
      h.io.execArgs.some((args) => args.some((a) => String(a).includes(secret))),
      false,
    );
    assert.equal(h.store.trouble(s).includes(secret), false);

    // Source check: drafts.js and main.js must not call console.* or write draft text to shared preferences.
    const draftsSrc = await readFile(
      new URL("../../../native/composer/drafts.js", import.meta.url),
      "utf8",
    );
    const mainSrc = await readFile(
      new URL("../../../native/composer/main.js", import.meta.url),
      "utf8",
    );
    assert.equal(/\bconsole\./.test(draftsSrc), false);
    assert.equal(/\bsetShared\b|\blocalStorage\b/.test(draftsSrc), false);
    assert.equal(/\bconsole\./.test(mainSrc), false);
    assert.equal(/\blocalStorage\b/.test(mainSrc), false);
    for (const call of mainSrc.matchAll(/setShared\s*\(([^)]*)\)/g)) {
      assert.equal(/draft|box\.value/i.test(call[1]), false, call[0]);
    }
  } finally {
    console.log = origLog;
    console.warn = origWarn;
    console.error = origErr;
  }

  // parseDraftRecord rejects mismatched keys and malformed records.
  const key = keyOf(agentA, historyA);
  assert.equal(parseDraftRecord(JSON.stringify({ v: 1, key: "other", text: "x", rev: 1, updatedAt: 1, previous: null }), key).ok, false);
  assert.equal(parseDraftRecord("not json", key).ok, false);
  assert.equal(parseDraftRecord(JSON.stringify({ v: 2, key, text: "x", rev: 1, updatedAt: 1, previous: null }), key).ok, false);
});

test("Review regressions cover detached flicker, races, parent symlinks, corrupt tick, and shrink recovery", async () => {
  // 1. Blocker regression: keyA -> null -> keyB and keyA -> keyB -> keyC must never transfer.
  const h1 = makeHarness();
  const s1 = makeState();
  await h1.store.bind(s1, agentA, historyA, h1.cx, true);
  s1.type("Secret for A only", h1.store, h1.cx);
  await h1.store.flush(s1);

  await h1.store.bind(s1, agentA, null, h1.cx, true);
  assert.match(h1.store.trouble(s1), /prior conversation/i);
  await h1.store.bind(s1, agentA, historyA2, h1.cx, true);
  assert.match(h1.store.trouble(s1), /prior conversation/i);
  // Without typing after /clear, B/A2 files stay untouched.
  await h1.store.bind(s1, agentA, historyB, h1.cx, true);
  assert.match(h1.store.trouble(s1), /prior conversation/i);

  const checkA2 = makeState();
  await h1.store.bind(checkA2, agentA, historyA2, h1.cx, true);
  assert.equal(checkA2.box.value(), "");
  const checkB = makeState();
  await h1.store.bind(checkB, agentB, historyB, h1.cx, true);
  assert.equal(checkB.box.value(), "");

  // Transient flicker keyA -> null -> keyA re-attaches cleanly.
  const hFlicker = makeHarness();
  const sFlicker = makeState();
  await hFlicker.store.bind(sFlicker, agentA, historyA, hFlicker.cx, true);
  sFlicker.type("Kept across flicker", hFlicker.store, hFlicker.cx);
  await hFlicker.store.flush(sFlicker);
  await hFlicker.store.bind(sFlicker, agentA, null, hFlicker.cx, true);
  await hFlicker.store.bind(sFlicker, agentA, historyA, hFlicker.cx, true);
  assert.equal(hFlicker.store.trouble(sFlicker), "");
  sFlicker.type("Kept across flicker plus more", hFlicker.store, hFlicker.cx);
  await hFlicker.store.flush(sFlicker);
  const checkFlicker = makeState();
  await hFlicker.store.bind(checkFlicker, agentA, historyA, hFlicker.cx, true);
  assert.equal(checkFlicker.box.value(), "Kept across flicker plus more");

  // 2. Dirty + !loaded switch keyA -> keyB never overwrites existing saved draft for A and surfaces error.
  const hPre = makeHarness();
  const existingA = makeState();
  await hPre.store.bind(existingA, agentA, historyA, hPre.cx, true);
  existingA.type("Existing saved draft A", hPre.store, hPre.cx);
  await hPre.store.flush(existingA);

  let releaseSlow;
  const slowGate = new Promise((r) => { releaseSlow = r; });
  const hSlow = makeHarness({
    folder: () => hPre.folder,
    read: async (path) => {
      await slowGate;
      return hPre.io.read(path);
    },
  });
  const sSlow = makeState();
  const loadPromise = hSlow.store.bind(sSlow, agentA, historyA, hSlow.cx, true);
  sSlow.type("Pre-load edit before switch", hSlow.store, hSlow.cx);
  const switchPromise = hSlow.store.bind(sSlow, agentA, historyA2, hSlow.cx, true);
  releaseSlow();
  await Promise.all([loadPromise, switchPromise]);
  assert.match(hSlow.store.trouble(sSlow), /newer|prior conversation/i);
  const verifyA = makeState();
  await hPre.store.bind(verifyA, agentA, historyA, hPre.cx, true);
  assert.equal(verifyA.box.value(), "Existing saved draft A");

  // 3. clearAfterQueue followed immediately by typing keeps the new draft on disk.
  const hQ = makeHarness();
  const sQ = makeState();
  await hQ.store.bind(sQ, agentA, historyA, hQ.cx, true);
  sQ.type("Queued message one", hQ.store, hQ.cx);
  await hQ.store.flush(sQ);
  const snapQ = hQ.store.snapshot(sQ);
  const clearP = hQ.store.clearAfterQueue(sQ, "Queued message one", hQ.cx, snapQ);
  sQ.type("Immediate follow-up typing", hQ.store, hQ.cx);
  await clearP;
  await hQ.store.flush(sQ);
  const checkQ = makeState();
  await hQ.store.bind(checkQ, agentA, historyA, hQ.cx, true);
  assert.equal(checkQ.box.value(), "Immediate follow-up typing");

  // 4. clearAfterSend when detached during send clears A's disk file and re-binds cleanly.
  const hDet = makeHarness();
  const sDet = makeState();
  await hDet.store.bind(sDet, agentA, historyA, hDet.cx, true);
  sDet.type("Sending before clear", hDet.store, hDet.cx);
  await hDet.store.flush(sDet);
  const snapSend = hDet.store.snapshot(sDet);
  await hDet.store.bind(sDet, agentA, historyA2, hDet.cx, true);
  await hDet.store.clearAfterSend(sDet, "Sending before clear", hDet.cx, snapSend);
  assert.equal(sDet.box.value(), "");
  assert.equal(hDet.store.trouble(sDet), "");
  const checkDetA = makeState();
  await hDet.store.bind(checkDetA, agentA, historyA, hDet.cx, true);
  assert.equal(checkDetA.box.value(), "");

  // 5. restorePrevious re-checks state after async disk read and handles deleted file & empty newer rev.
  const hRes = makeHarness();
  const sRes = makeState();
  await hRes.store.bind(sRes, agentA, historyA, hRes.cx, true);
  sRes.type("Long recoverable draft text for async race check", hRes.store, hRes.cx);
  await hRes.store.flush(sRes);
  sRes.type("", hRes.store, hRes.cx);
  await hRes.store.flush(sRes);

  let releaseResRead;
  const resGate = new Promise((r) => { releaseResRead = r; });
  const hRace = makeHarness({
    folder: () => hRes.folder,
    read: async (path) => {
      await resGate;
      return hRes.io.read(path);
    },
  });
  const sRace = makeState();
  const origRead = hRace.io.read;
  // First bind uses normal read so previous loads, then slow the restore read.
  let slowRestore = false;
  const hRace2 = makeHarness({
    folder: () => hRes.folder,
    read: async (path) => {
      if (slowRestore) await resGate;
      return origRead(path);
    },
  });
  await hRace2.store.bind(sRace, agentA, historyA, hRace2.cx, true);
  assert.equal(hRace2.store.canRestore(sRace), true);
  slowRestore = true;
  const restoreP = hRace2.store.restorePrevious(sRace, hRace2.cx);
  sRace.type("Fresh typing during restore", hRace2.store, hRace2.cx);
  releaseResRead();
  const raceRes = await restoreP;
  assert.equal(raceRes.ok, false);
  assert.equal(sRace.box.value(), "Fresh typing during restore");

  // Newer empty tombstone revision on disk blocks restore.
  const hTomb = makeHarness();
  const sTomb1 = makeState();
  const sTomb2 = makeState();
  await hTomb.store.bind(sTomb1, agentA, historyA, hTomb.cx, true);
  sTomb1.type("Draft before clear and external send", hTomb.store, hTomb.cx);
  await hTomb.store.flush(sTomb1);
  sTomb1.type("", hTomb.store, hTomb.cx);
  await hTomb.store.flush(sTomb1);
  await hTomb.store.bind(sTomb2, agentA, historyA, hTomb.cx, true);
  sTomb2.type("External message", hTomb.store, hTomb.cx);
  await hTomb.store.flush(sTomb2);
  await hTomb.store.clearAfterSend(sTomb2, "External message", hTomb.cx);
  const blockedTomb = await hTomb.store.restorePrevious(sTomb1, hTomb.cx);
  assert.equal(blockedTomb.ok, false);
  assert.match(hTomb.store.trouble(sTomb1), /newer/i);

  // 6. Parent directory symlink is refused.
  const hPar = makeHarness();
  const decoy = join(hPar.root, "decoy");
  await mkdir(decoy, { recursive: true, mode: 0o700 });
  await mkdir(join(hPar.root, "local/share"), { recursive: true });
  await symlink(decoy, join(hPar.root, "local/share/chorale"));
  const sPar = makeState();
  await hPar.store.bind(sPar, agentA, historyA, hPar.cx, true);
  sPar.type("Must not create through symlink parent", hPar.store, hPar.cx);
  await hPar.store.flush(sPar);
  assert.match(hPar.store.trouble(sPar), /symlink|private|directory/i);
  assert.deepEqual(await readdir(decoy), []);

  // 7. dispose(old) flushes before new state resumes the same UUID.
  const hDisp = makeHarness();
  const oldState = makeState();
  await hDisp.store.bind(oldState, agentA, historyA, hDisp.cx, true);
  oldState.type("Saved on process replacement", hDisp.store, hDisp.cx);
  await hDisp.store.dispose(oldState, hDisp.cx);
  const newState = makeState();
  await hDisp.store.bind(newState, agentA, historyA, hDisp.cx, true);
  assert.equal(newState.box.value(), "Saved on process replacement");

  // 8. tick() does not churn on a corrupt slot.
  const hCor = makeHarness();
  const key = keyOf(agentA, historyA);
  const hash = (await runExec("/sbin/sha256", ["-q", "-s", key])).stdout.trim();
  await mkdir(hCor.folder, { recursive: true, mode: 0o700 });
  await chmod(hCor.folder, 0o700);
  await writeFile(join(hCor.folder, hash + ".json"), "{broken", { mode: 0o600 });
  const sCor = makeState();
  await hCor.store.bind(sCor, agentA, historyA, hCor.cx, true);
  sCor.type("Edited after corrupt load", hCor.store, hCor.cx);
  hCor.advance(2000);
  assert.equal(hCor.store.tick(hCor.cx), false);
  assert.match(hCor.store.trouble(sCor), /read/i);

  // 9. Intentional shrink followed by stray char preserves the shrunk draft, not stale older peak.
  const hShr = makeHarness();
  const sShr = makeState();
  await hShr.store.bind(sShr, agentA, historyA, hShr.cx, true);
  sShr.type("1".repeat(80), hShr.store, hShr.cx);
  await hShr.store.flush(sShr);
  sShr.type("short intentional draft", hShr.store, hShr.cx);
  await hShr.store.flush(sShr);
  sShr.type("x", hShr.store, hShr.cx);
  sShr.type("", hShr.store, hShr.cx);
  await hShr.store.flush(sShr);
  const rShr = await hShr.store.restorePrevious(sShr, hShr.cx);
  assert.equal(rShr.ok, true);
  assert.equal(sShr.box.value(), "short intentional draft");

  // 10. Pre-resolve accidental clear is preserved when initial empty load finishes.
  let releaseInit;
  const initGate = new Promise((r) => { releaseInit = r; });
  const hPreClear = makeHarness({
    read: async (path) => {
      await initGate;
      return hPreClear.io.read(path);
    },
  });
  const sPreClear = makeState();
  const initP = hPreClear.store.bind(sPreClear, agentA, historyA, hPreClear.cx, true);
  sPreClear.type("Typed and cleared before initial load resolved", hPreClear.store, hPreClear.cx);
  sPreClear.type("", hPreClear.store, hPreClear.cx);
  releaseInit();
  await initP;
  assert.equal(hPreClear.store.canRestore(sPreClear), true);
  const restoredPre = await hPreClear.store.restorePrevious(sPreClear, hPreClear.cx);
  assert.equal(restoredPre.ok, true);
  assert.equal(sPreClear.box.value(), "Typed and cleared before initial load resolved");
});

test("Pre-load typing merges saved words first, hides Restore on conflict, and clears detached sends and empties", async () => {
  // Pre-load typing merges saved words, blank line, then newly typed text with cursor at end.
  const h = makeHarness();
  const seed = makeState();
  await h.store.bind(seed, agentA, historyA, h.cx, true);
  seed.type("A made-up letter about the garden.", h.store, h.cx);
  await h.store.flush(seed);

  let releaseLoad;
  const loadGate = new Promise((r) => { releaseLoad = r; });
  const hReload = makeHarness({
    folder: () => h.folder,
    read: async (path) => {
      await loadGate;
      return h.io.read(path);
    },
  });
  const sReload = makeState();
  let cursor = null;
  sReload.box.set_selected_range = (range) => { cursor = range; };
  const bindP = hReload.store.bind(sReload, agentA, historyA, hReload.cx, true);
  sReload.type("and then the roses", hReload.store, hReload.cx);
  releaseLoad();
  await bindP;
  const merged = "A made-up letter about the garden.\n\nand then the roses";
  assert.equal(sReload.box.value(), merged);
  assert.deepEqual(cursor, { start: merged.length, end: merged.length });
  assert.equal(hReload.store.canRestore(sReload), false);
  await hReload.store.flush(sReload);
  const checkMerged = makeState();
  await h.store.bind(checkMerged, agentA, historyA, h.cx, true);
  assert.equal(checkMerged.box.value(), merged);

  // Conflict hides Restore previous, and emptying the box clears the conflict and reloads.
  const hConf = makeHarness();
  const w1 = makeState();
  const w2 = makeState();
  await hConf.store.bind(w1, agentA, historyA, hConf.cx, true);
  await hConf.store.bind(w2, agentA, historyA, hConf.cx, true);
  w1.type("Baseline", hConf.store, hConf.cx);
  await hConf.store.flush(w1);
  const w2Fresh = makeState();
  await hConf.store.bind(w2Fresh, agentA, historyA, hConf.cx, true);
  w1.type("Newer from window one", hConf.store, hConf.cx);
  await hConf.store.flush(w1);
  w2Fresh.type("Conflicting local edit", hConf.store, hConf.cx);
  await hConf.store.flush(w2Fresh);
  assert.match(hConf.store.trouble(w2Fresh), /newer/i);
  assert.equal(hConf.store.canRestore(w2Fresh), false);
  w2Fresh.type("", hConf.store, hConf.cx);
  await hConf.store.flush(w2Fresh);
  assert.equal(w2Fresh.box.value(), "Newer from window one");
  assert.equal(hConf.store.trouble(w2Fresh), "");

  // Detached send without snapshot clears the detached file on disk.
  const hLostSend = makeHarness();
  const sLS = makeState();
  await hLostSend.store.bind(sLS, agentA, historyA, hLostSend.cx, true);
  sLS.type("Sent during failed lookup", hLostSend.store, hLostSend.cx);
  await hLostSend.store.flush(sLS);
  await hLostSend.store.bind(sLS, agentA, null, hLostSend.cx, true);
  await hLostSend.store.clearAfterSend(sLS, "Sent during failed lookup", hLostSend.cx);
  const checkLS = makeState();
  await hLostSend.store.bind(checkLS, agentA, historyA, hLostSend.cx, true);
  assert.equal(checkLS.box.value(), "");

  // Emptying the box during a failed lookup saves the empty draft (with previous) to the detached file.
  const hLostEmpty = makeHarness();
  const sLE = makeState();
  await hLostEmpty.store.bind(sLE, agentA, historyA, hLostEmpty.cx, true);
  sLE.type("Long draft before lost lookup", hLostEmpty.store, hLostEmpty.cx);
  await hLostEmpty.store.flush(sLE);
  await hLostEmpty.store.bind(sLE, agentA, null, hLostEmpty.cx, true);
  sLE.type("", hLostEmpty.store, hLostEmpty.cx);
  await hLostEmpty.store.flush(sLE);
  const checkLE = makeState();
  await hLostEmpty.store.bind(checkLE, agentA, historyA, hLostEmpty.cx, true);
  assert.equal(checkLE.box.value(), "");
  assert.equal(hLostEmpty.store.canRestore(checkLE), true);

  // Own write followed by chmod failure still remembers written raw/rev so later saves succeed.
  let failChmod = false;
  const hChmod = makeHarness({
    exec: async (file, args = []) => {
      if (failChmod && file === "/bin/chmod" && args[0] === "600") {
        return { code: 1, stdout: "", stderr: "timed out" };
      }
      return runExec(file, args);
    },
  });
  const sChmod = makeState();
  await hChmod.store.bind(sChmod, agentA, historyA, hChmod.cx, true);
  failChmod = true;
  sChmod.type("First write", hChmod.store, hChmod.cx);
  await hChmod.store.flush(sChmod);
  failChmod = false;
  hChmod.advance(2500);
  sChmod.type("First write and more", hChmod.store, hChmod.cx);
  await hChmod.store.flush(sChmod);
  assert.equal(hChmod.store.trouble(sChmod), "");
  const checkChmod = makeState();
  await hChmod.store.bind(checkChmod, agentA, historyA, hChmod.cx, true);
  assert.equal(checkChmod.box.value(), "First write and more");

  // In-flight write followed by edit and /clear preserves the latest edit on A.
  let releaseWrite;
  const writeGate = new Promise((r) => { releaseWrite = r; });
  let gatedFirst = true;
  const hInflight = makeHarness({
    write: async (path, text, expected) => {
      if (gatedFirst) {
        gatedFirst = false;
        await writeGate;
      }
      let existing = null;
      try { existing = await readFile(path, "utf8"); } catch (err) { if (err.code !== "ENOENT") throw err; }
      if (expected !== existing) throw Object.assign(new Error("stale"), { code: "ECONFLICT" });
      await writeFile(path, text, { encoding: "utf8", mode: 0o644 });
    },
  });
  const sIF = makeState();
  await hInflight.store.bind(sIF, agentA, historyA, hInflight.cx, true);
  sIF.type("First words", hInflight.store, hInflight.cx);
  const firstFlush = hInflight.store.flush(sIF);
  sIF.type("First words and the rest of them", hInflight.store, hInflight.cx);
  const switchP = hInflight.store.bind(sIF, agentA, historyA2, hInflight.cx, true);
  releaseWrite();
  await Promise.all([firstFlush, switchP]);
  const checkIF = makeState();
  await hInflight.store.bind(checkIF, agentA, historyA, hInflight.cx, true);
  assert.equal(checkIF.box.value(), "First words and the rest of them");

  // Failed reads retry with growing backoff and stop at the retry limit.
  let readCalls = 0;
  const hBackoff = makeHarness({
    read: async () => {
      readCalls++;
      throw new Error("busy");
    },
  });
  await mkdir(hBackoff.folder, { recursive: true, mode: 0o700 });
  await chmod(hBackoff.folder, 0o700);
  const keyA = keyOf(agentA, historyA);
  const hashA = (await runExec("/sbin/sha256", ["-q", "-s", keyA])).stdout.trim();
  await writeFile(join(hBackoff.folder, hashA + ".json"), "{}", { mode: 0o600 });
  const sBO = makeState();
  await hBackoff.store.bind(sBO, agentA, historyA, hBackoff.cx, true);
  assert.equal(readCalls, 1);
  assert.equal(hBackoff.store.tick(hBackoff.cx), false);
  for (const gap of [2000, 5000, 15000, 30000]) {
    hBackoff.advance(gap - 1);
    assert.equal(hBackoff.store.tick(hBackoff.cx), false);
    hBackoff.advance(1);
    assert.equal(hBackoff.store.tick(hBackoff.cx), true);
    await hBackoff.store.close();
  }
  const afterLimit = readCalls;
  hBackoff.advance(600_000);
  assert.equal(hBackoff.store.tick(hBackoff.cx), false);
  assert.equal(readCalls, afterLimit);

  // Full disk backs off writes instead of spawning on every tick.
  let writeAttempts = 0;
  const hFull = makeHarness({
    write: async () => {
      writeAttempts++;
      throw new Error("No space left on device");
    },
  });
  const sFull = makeState();
  await hFull.store.bind(sFull, agentA, historyA, hFull.cx, true);
  sFull.type("Kept during full disk", hFull.store, hFull.cx);
  hFull.advance(250);
  assert.equal(hFull.store.tick(hFull.cx), true);
  await hFull.store.close();
  const attemptsAfterFirst = writeAttempts;
  hFull.advance(1000);
  assert.equal(hFull.store.tick(hFull.cx), false);
  assert.equal(writeAttempts, attemptsAfterFirst);
});

test("Typing after retries run out gets one more write or read try, then waits 30s again", async () => {
  // Write retries exhausted -> new typing gets one more try, then 30s gap, then stops again when idle.
  let failWrite = true;
  let writeCalls = 0;
  const hWrite = makeHarness({
    write: async (path, text, expected) => {
      writeCalls++;
      if (failWrite) throw new Error("No space left on device");
      let existing = null;
      try { existing = await readFile(path, "utf8"); } catch (err) { if (err.code !== "ENOENT") throw err; }
      if (expected !== existing) throw Object.assign(new Error("stale"), { code: "ECONFLICT" });
      await writeFile(path, text, { encoding: "utf8", mode: 0o644 });
    },
  });
  let onNotify = null;
  const rawNotify = hWrite.cx.notify;
  hWrite.cx.notify = () => {
    rawNotify();
    const done = onNotify;
    onNotify = null;
    if (done) queueMicrotask(done);
  };
  const nextNotify = () => new Promise((resolve) => { onNotify = resolve; });
  const sW = makeState();
  await hWrite.store.bind(sW, agentA, historyA, hWrite.cx, true);
  sW.type("One", hWrite.store, hWrite.cx);
  hWrite.advance(250);
  let waited = nextNotify();
  assert.equal(hWrite.store.tick(hWrite.cx), true);
  await waited;
  await new Promise((r) => setImmediate(r));
  for (const gap of [2000, 5000, 15000, 30000]) {
    hWrite.advance(gap - 1);
    assert.equal(hWrite.store.tick(hWrite.cx), false);
    hWrite.advance(1);
    waited = nextNotify();
    assert.equal(hWrite.store.tick(hWrite.cx), true);
    await waited;
    await new Promise((r) => setImmediate(r));
  }
  const exhaustedWrites = writeCalls;
  hWrite.advance(120_000);
  assert.equal(hWrite.store.tick(hWrite.cx), false);
  assert.equal(writeCalls, exhaustedWrites);

  // Typing after exhaustion while disk is still full gets one more try, then 30s gap, then stops.
  sW.type("One two", hWrite.store, hWrite.cx);
  hWrite.advance(250);
  waited = nextNotify();
  assert.equal(hWrite.store.tick(hWrite.cx), true);
  await waited;
  await new Promise((r) => setImmediate(r));
  assert.equal(writeCalls, exhaustedWrites + 1);
  hWrite.advance(29_999);
  assert.equal(hWrite.store.tick(hWrite.cx), false);
  hWrite.advance(1);
  waited = nextNotify();
  assert.equal(hWrite.store.tick(hWrite.cx), true);
  await waited;
  await new Promise((r) => setImmediate(r));
  assert.equal(writeCalls, exhaustedWrites + 2);
  hWrite.advance(120_000);
  assert.equal(hWrite.store.tick(hWrite.cx), false);
  assert.equal(writeCalls, exhaustedWrites + 2);

  // Once disk has room, typing after exhaustion saves cleanly.
  failWrite = false;
  sW.type("One two three", hWrite.store, hWrite.cx);
  hWrite.advance(250);
  waited = nextNotify();
  assert.equal(hWrite.store.tick(hWrite.cx), true);
  await waited;
  await hWrite.store.close();
  const checkW = makeState();
  await hWrite.store.bind(checkW, agentA, historyA, hWrite.cx, true);
  assert.equal(checkW.box.value(), "One two three");

  // Read retries exhausted -> new typing gets one more read try, then waits 30s again, then stops.
  let failRead = true;
  let readCalls = 0;
  const hRead = makeHarness({
    read: async (path) => {
      readCalls++;
      if (failRead) throw new Error("busy");
      try { return await readFile(path, "utf8"); } catch (err) { if (err.code === "ENOENT") return null; throw err; }
    },
  });
  let onReadNotify = null;
  const rawReadNotify = hRead.cx.notify;
  hRead.cx.notify = () => {
    rawReadNotify();
    const done = onReadNotify;
    onReadNotify = null;
    if (done) queueMicrotask(done);
  };
  const nextReadNotify = () => new Promise((resolve) => { onReadNotify = resolve; });
  await mkdir(hRead.folder, { recursive: true, mode: 0o700 });
  await chmod(hRead.folder, 0o700);
  const keyA = keyOf(agentA, historyA);
  const hashA = (await runExec("/sbin/sha256", ["-q", "-s", keyA])).stdout.trim();
  const savedRaw = JSON.stringify({
    v: 1,
    key: keyA,
    text: "Saved letter",
    rev: 1,
    updatedAt: 1000,
    previous: null,
  });
  await writeFile(join(hRead.folder, hashA + ".json"), savedRaw, { mode: 0o600 });
  const sR = makeState();
  await hRead.store.bind(sR, agentA, historyA, hRead.cx, true);
  for (const gap of [2000, 5000, 15000, 30000]) {
    hRead.advance(gap);
    waited = nextReadNotify();
    assert.equal(hRead.store.tick(hRead.cx), true);
    await waited;
    await new Promise((r) => setImmediate(r));
  }
  const exhaustedReads = readCalls;
  hRead.advance(120_000);
  assert.equal(hRead.store.tick(hRead.cx), false);
  sR.type("After limit", hRead.store, hRead.cx);
  waited = nextReadNotify();
  assert.equal(hRead.store.tick(hRead.cx), true);
  await waited;
  await new Promise((r) => setImmediate(r));
  assert.equal(readCalls, exhaustedReads + 1);
  hRead.advance(29_999);
  assert.equal(hRead.store.tick(hRead.cx), false);
  hRead.advance(1);
  waited = nextReadNotify();
  assert.equal(hRead.store.tick(hRead.cx), true);
  await waited;
  await new Promise((r) => setImmediate(r));
  assert.equal(readCalls, exhaustedReads + 2);
  hRead.advance(120_000);
  assert.equal(hRead.store.tick(hRead.cx), false);
  failRead = false;
  sR.type("After room", hRead.store, hRead.cx);
  waited = nextReadNotify();
  assert.equal(hRead.store.tick(hRead.cx), true);
  await waited;
  await hRead.store.close();
  assert.equal(sR.box.value(), "Saved letter\n\nAfter room");
});

test("Sending before saved words have loaded leaves only the saved words in the box", async () => {
  let failRead = true;
  const h = makeHarness({
    read: async (path) => {
      if (failRead) throw new Error("busy");
      try { return await readFile(path, "utf8"); } catch (err) { if (err.code === "ENOENT") return null; throw err; }
    },
  });
  const seed = makeState();
  await h.store.bind(seed, agentA, historyA, h.cx, true);
  seed.type("Saved letter from earlier.", h.store, h.cx);
  await h.store.flush(seed);

  const s = makeState();
  await h.store.bind(s, agentA, historyA, h.cx, true);
  s.type("Yes please", h.store, h.cx);
  failRead = false;
  await h.store.flush(s);
  const snap = h.store.snapshot(s);
  assert.equal(s.box.value(), "Saved letter from earlier.\n\nYes please");
  await h.store.clearAfterSend(s, "Yes please", h.cx, snap);
  assert.equal(s.box.value(), "Saved letter from earlier.");
  const reloaded = makeState();
  await h.store.bind(reloaded, agentA, historyA, h.cx, true);
  assert.equal(reloaded.box.value(), "Saved letter from earlier.");
});

test("Check draft notice clears when the draft is sent or the box is emptied", async () => {
  const h = makeHarness();
  const s = makeState();
  await h.store.bind(s, agentA, historyA, h.cx, true);
  s.type("Words for A", h.store, h.cx);
  await h.store.flush(s);

  // /clear then type -> check draft notice appears
  await h.store.bind(s, agentA, historyA2, h.cx, true);
  s.type("Words for A2", h.store, h.cx);
  await h.store.flush(s);
  assert.equal(h.store.trouble(s), "New conversation · check draft");

  // Sending clears the notice
  await h.store.clearAfterSend(s, "Words for A2", h.cx, h.store.snapshot(s));
  assert.equal(s.box.value(), "");
  assert.equal(h.store.trouble(s), "");

  // /clear with words, type, then emptying also clears the notice
  s.type("More for A2", h.store, h.cx);
  await h.store.flush(s);
  await h.store.bind(s, agentA, historyA, h.cx, true);
  s.type("Words back in A", h.store, h.cx);
  await h.store.flush(s);
  assert.equal(h.store.trouble(s), "New conversation · check draft");
  s.type("", h.store, h.cx);
  await h.store.flush(s);
  assert.equal(h.store.trouble(s), "");
});

test("Going back to an old conversation never doubles already-present saved words", async () => {
  const h = makeHarness();
  const s = makeState();
  await h.store.bind(s, agentA, historyA, h.cx, true);
  s.type("Words for A", h.store, h.cx);
  await h.store.flush(s);

  // /clear to A2, type, then return to A and edit -> words stay single, not doubled.
  await h.store.bind(s, agentA, historyA2, h.cx, true);
  s.type("Words for A and more", h.store, h.cx);
  await h.store.flush(s);
  await h.store.bind(s, agentA, historyA, h.cx, true);
  s.type("Words for A and more yet", h.store, h.cx);
  await h.store.flush(s);
  assert.equal(s.box.value(), "Words for A and more yet");
});

test("Emptying the box during a conflict keeps local words for Restore previous and restores them", async () => {
  const h = makeHarness();
  const s = makeState();
  await h.store.bind(s, agentA, historyA, h.cx, true);
  s.type("Baseline", h.store, h.cx);
  await h.store.flush(s);

  // Simulate another window saving a newer revision.
  const files = await readdir(h.folder);
  const filePath = join(h.folder, files[0]);
  const disk = JSON.parse(await readFile(filePath, "utf8"));
  await writeFile(
    filePath,
    JSON.stringify({ ...disk, text: "From the other window", rev: disk.rev + 1 }),
  );

  s.type("Baseline and a long local thought of hers", h.store, h.cx);
  await h.store.flush(s);
  assert.match(h.store.trouble(s), /Newer draft saved elsewhere/i);
  assert.equal(h.store.canRestore(s), false);

  // Empty box releases conflict, loads other window's draft, and preserves her words.
  s.type("", h.store, h.cx);
  await h.store.bind(s, agentA, historyA, h.cx, true);
  await h.store.close();
  assert.equal(s.box.value(), "From the other window");

  // Emptying the loaded other-window draft reveals Restore previous with HER words.
  s.type("", h.store, h.cx);
  assert.equal(h.store.canRestore(s), true);
  const restored = await h.store.restorePrevious(s, h.cx);
  assert.equal(restored.ok, true);
  assert.equal(s.box.value(), "Baseline and a long local thought of hers");
});
