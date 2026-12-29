// Durable, private text drafts for the Mac Herdr Conversation composer.
// Plaintext stays in 0700/0600 files under ~/.local/share/chorale/drafts,
// never inside the staged mod, never in shared preferences, argv or logs.

export const MAX_DRAFT_BYTES = 900_000;
const MAX_FILE_BYTES = 1_048_576;
export const DRAFT_DEBOUNCE_MS = 250;
export const DRAFT_MAX_WAIT_MS = 1000;
const DIR_CACHE_MS = 5000;
const RETRY_DELAYS_MS = [2000, 5000, 15000, 30000];

const SHA256_HEX = /^[0-9a-f]{64}$/;
const UID_PATTERN = /^\d+$/;
const SHRINK_MIN_CHARS = 20;
const SHRINK_RATIO = 0.2;
const SMALL_TYPO_CHARS = 10;

const appOf = (agent) =>
  agent?.app === "agy"
    ? "antigravity"
    : agent?.program?.key === "codex"
      ? "codex"
      : agent?.app ?? null;

/** Exact conversation draft key, or null when remote or unresolved. */
export function draftKeyFor(agent, conversationId) {
  if (!agent || !conversationId || typeof conversationId !== "string") return null;
  if (agent.address?.includes("/") || agent.tab?.includes("/")) return null;
  const app = appOf(agent);
  if (!app) return null;
  return JSON.stringify(["v1", "conversation", app, conversationId]);
}

/** UTF-8 byte count without relying on globals absent in Herdr's runtime. */
export function utf8Bytes(text) {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

const validPrevious = (previous) =>
  previous === null ||
  (typeof previous === "object" &&
    previous !== null &&
    typeof previous.text === "string" &&
    Number.isFinite(previous.at) &&
    previous.at >= 0);

/** Validates a stored draft record against its exact expected conversation key. */
export function parseDraftRecord(raw, expectedKey) {
  if (typeof raw !== "string") return { ok: false, reason: "missing" };
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "corrupt" };
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    parsed.v !== 1 ||
    parsed.key !== expectedKey ||
    typeof parsed.text !== "string" ||
    !Number.isSafeInteger(parsed.rev) ||
    parsed.rev < 0 ||
    !Number.isFinite(parsed.updatedAt) ||
    parsed.updatedAt < 0 ||
    !validPrevious(parsed.previous)
  ) {
    return { ok: false, reason: "invalid" };
  }
  return {
    ok: true,
    record: {
      v: 1,
      key: parsed.key,
      text: parsed.text,
      rev: parsed.rev,
      updatedAt: parsed.updatedAt,
      previous: parsed.previous
        ? { text: parsed.previous.text, at: parsed.previous.at }
        : null,
    },
  };
}

const isMissing = (result) =>
  result.code !== 0 &&
  /No such file or directory/i.test(result.stderr || "");

const parseStat = (stdout, withSize = false) => {
  const line = (stdout || "").trim().split("\n")[0] ?? "";
  const match = withSize
    ? /^(.+) ([0-7]{1,4}) (\d+) (\d+)$/.exec(line)
    : /^(.+) ([0-7]{1,4}) (\d+)$/.exec(line);
  if (!match) return null;
  return {
    kind: match[1],
    mode: parseInt(match[2], 8),
    uid: match[3],
    ...(withSize ? { size: Number(match[4]) } : {}),
  };
};

const isPrivate = (mode) => (mode & 0o077) === 0;

function ancestorPaths(dir) {
  const parts = [];
  let cursor = dir;
  for (let i = 0; i < 3; i++) {
    const slash = cursor.lastIndexOf("/");
    if (slash <= 0) break;
    cursor = cursor.slice(0, slash);
    parts.push(cursor);
  }
  return parts;
}

function makeSlot(state) {
  const initial = state.box.value();
  return {
    state,
    key: null,
    pendingKey: null,
    detached: null,
    detachedError: "",
    filePath: null,
    raw: null,
    rev: 0,
    updatedAt: 0,
    loaded: false,
    loading: null,
    readFailures: 0,
    readRetryAt: 0,
    readExhausted: false,
    writeFailures: 0,
    writeRetryAt: 0,
    writeExhausted: false,
    checkDraftNotice: false,
    dirty: false,
    dirtySince: 0,
    lastEditAt: 0,
    localValue: initial,
    lastNonEmpty: initial.trim() ? initial : "",
    previous: null,
    preservePrevious: false,
    joined: null,
    conflict: null,
    corrupt: false,
    error: "",
    untracked: false,
    resolvedMissing: false,
    applying: false,
    sendingDraft: null,
    writing: false,
    written: new Map(),
    disposed: false,
    turn: Promise.resolve(),
  };
}

export function draftStore({
  folder,
  read,
  write,
  exec,
  conversationOf = (_agent, history) => history?.conversationId ?? null,
  now = Date.now,
  debounceMs = DRAFT_DEBOUNCE_MS,
  maxWaitMs = DRAFT_MAX_WAIT_MS,
  maxBytes = MAX_DRAFT_BYTES,
}) {
  const slots = new Map();
  let cachedUid = null;
  let verifiedDir = null;
  const keyHashes = new Map();

  const slotOf = (state) => {
    let slot = slots.get(state);
    if (!slot) {
      slot = makeSlot(state);
      slots.set(state, slot);
    }
    return slot;
  };

  const enqueue = (slot, task, cx) => {
    const prev = slot.turn;
    const isIdle = !slot.inFlight;
    if (!cx?.spawn) {
      slot.inFlight = (slot.inFlight || 0) + 1;
      const next = (isIdle ? Promise.resolve().then(task) : prev.then(task, task)).finally(() => {
        slot.inFlight -= 1;
      });
      slot.turn = next.catch(() => {});
      return next;
    }
    slot.inFlight = (slot.inFlight || 0) + 1;
    let resolveOut;
    let rejectOut;
    const out = new Promise((resolve, reject) => {
      resolveOut = resolve;
      rejectOut = reject;
    });
    slot.turn = out.catch(() => {});
    // Herdr 0.1.21 strands host async calls (exec/read/write) started from bare
    // microtasks; running queued work via cx.spawn keeps the scheduler polling them.
    cx.spawn(async () => {
      try {
        if (!isIdle) await prev;
        resolveOut(await task());
      } catch (err) {
        rejectOut(err);
      } finally {
        slot.inFlight -= 1;
      }
    });
    return out;
  };

  const applyBox = (slot, text) => {
    slot.localValue = text;
    slot.applying = true;
    try {
      slot.state.box.set_value(text);
    } finally {
      slot.applying = false;
    }
  };

  const snapshotOf = (slot) =>
    slot.key
      ? {
          key: slot.key,
          filePath: slot.filePath,
          raw: slot.raw,
          rev: slot.rev,
          updatedAt: slot.updatedAt,
          loaded: slot.loaded,
        }
      : null;

  const recordError = (slot, key, message) => {
    if (slot.key === key) slot.error = message;
    else if (slot.detached?.key === key) slot.detachedError = message;
    else slot.error = message;
  };

  async function currentUid() {
    if (cachedUid !== null) return cachedUid;
    const res = await exec("/usr/bin/id", ["-u"]);
    const uid = (res.stdout || "").trim();
    if (res.code !== 0 || !UID_PATTERN.test(uid)) {
      throw new Error("Draft storage couldn’t verify ownership");
    }
    cachedUid = uid;
    return uid;
  }

  async function hashKey(key) {
    if (keyHashes.has(key)) return keyHashes.get(key);
    const res = await exec("/sbin/sha256", ["-q", "-s", key]);
    const digest = (res.stdout || "").trim();
    if (res.code !== 0 || !SHA256_HEX.test(digest)) {
      throw new Error("Draft storage couldn’t name this draft");
    }
    keyHashes.set(key, digest);
    return digest;
  }

  async function checkNoSymlinkParents(dir) {
    const parents = ancestorPaths(dir);
    if (!parents.length) return;
    const res = await exec("/usr/bin/stat", ["-f", "%HT %N", ...parents]);
    const badStderr = (res.stderr || "")
      .trim()
      .split("\n")
      .some((line) => line && !/No such file or directory/i.test(line));
    if (badStderr) {
      throw new Error("Draft folder path couldn’t be checked");
    }
    const lines = (res.stdout || "").trim().split("\n").filter(Boolean);
    for (const line of lines) {
      if (line.startsWith("Symbolic Link ")) {
        throw new Error("Draft folder path contains a symlink");
      }
      if (!line.startsWith("Directory ")) {
        throw new Error("Draft folder path is not a directory");
      }
    }
  }

  async function ensureDir(dir, forRead) {
    const uid = await currentUid();
    if (
      !forRead &&
      verifiedDir &&
      verifiedDir.dir === dir &&
      verifiedDir.uid === uid &&
      now() - verifiedDir.at < DIR_CACHE_MS
    ) {
      return { missing: false, uid };
    }
    await checkNoSymlinkParents(dir);
    let info = await exec("/usr/bin/stat", ["-f", "%HT %Lp %u", dir]);
    if (isMissing(info)) {
      if (forRead) return { missing: true };
      const made = await exec("/bin/mkdir", ["-p", "-m", "700", dir]);
      if (made.code !== 0) {
        throw new Error("Draft folder couldn’t be created");
      }
      await checkNoSymlinkParents(dir);
      info = await exec("/usr/bin/stat", ["-f", "%HT %Lp %u", dir]);
    }
    if (info.code !== 0) throw new Error("Draft folder couldn’t be checked");
    let parsed = parseStat(info.stdout);
    if (!parsed) throw new Error("Draft folder couldn’t be checked");
    if (parsed.kind !== "Directory") {
      throw new Error("Draft folder is not a private directory");
    }
    if (parsed.uid !== uid) {
      throw new Error("Draft folder is not owned by you");
    }
    if (!isPrivate(parsed.mode)) {
      if (forRead) {
        throw new Error("Draft folder permissions are too open");
      }
      const tightened = await exec("/bin/chmod", ["700", dir]);
      if (tightened.code !== 0) {
        throw new Error("Draft folder permissions couldn’t be restricted");
      }
      const after = await exec("/usr/bin/stat", ["-f", "%HT %Lp %u", dir]);
      parsed = after.code === 0 ? parseStat(after.stdout) : null;
      if (!parsed || parsed.kind !== "Directory" || parsed.uid !== uid || !isPrivate(parsed.mode)) {
        throw new Error("Draft folder permissions couldn’t be restricted");
      }
    }
    verifiedDir = { dir, uid, at: now() };
    return { missing: false, uid };
  }

  async function readVerified(filePath, uid) {
    const info = await exec("/usr/bin/stat", ["-f", "%HT %Lp %u %z", filePath]);
    if (isMissing(info)) return { exists: false, raw: null };
    if (info.code !== 0) throw new Error("Saved draft couldn’t be checked");
    let parsed = parseStat(info.stdout, true);
    if (!parsed) throw new Error("Saved draft couldn’t be checked");
    if (parsed.kind !== "Regular File") {
      throw new Error("Saved draft is not a regular file");
    }
    if (parsed.uid !== uid) {
      throw new Error("Saved draft is not owned by you");
    }
    if (parsed.size > MAX_FILE_BYTES) {
      throw new Error("Saved draft exceeds the 1 MB limit");
    }
    if (!isPrivate(parsed.mode)) {
      // Directory is already verified 0700 owned by uid; tighten after a crash
      // between writeTextFile and chmod without losing the user's draft.
      const tightened = await exec("/bin/chmod", ["600", filePath]);
      if (tightened.code !== 0) {
        throw new Error("Saved draft permissions couldn’t be restricted");
      }
      const recheck = await exec("/usr/bin/stat", ["-f", "%HT %Lp %u %z", filePath]);
      parsed = recheck.code === 0 ? parseStat(recheck.stdout, true) : null;
      if (!parsed || parsed.kind !== "Regular File" || parsed.uid !== uid || !isPrivate(parsed.mode)) {
        throw new Error("Saved draft permissions couldn’t be restricted");
      }
    }
    let raw;
    try {
      raw = await read(filePath);
    } catch (err) {
      if (err?.code === "ENOENT") return { exists: false, raw: null };
      throw new Error("Saved draft couldn’t be read");
    }
    if (raw === null) return { exists: false, raw: null };
    return { exists: true, raw };
  }

  async function tightenFile(filePath, uid) {
    const tightened = await exec("/bin/chmod", ["600", filePath]);
    if (tightened.code !== 0) {
      throw new Error("Draft storage permissions couldn’t be restricted");
    }
    const info = await exec("/usr/bin/stat", ["-f", "%HT %Lp %u %z", filePath]);
    const parsed = info.code === 0 ? parseStat(info.stdout, true) : null;
    if (!parsed || parsed.kind !== "Regular File" || parsed.uid !== uid || !isPrivate(parsed.mode)) {
      throw new Error("Draft storage permissions couldn’t be restricted");
    }
  }

  function serialize(key, text, rev, updatedAt, previous) {
    let body = JSON.stringify({ v: 1, key, text, rev, updatedAt, previous });
    if (utf8Bytes(body) <= maxBytes) return { body, previous };
    // Never let an older recovery copy block saving the active draft.
    if (previous !== null) {
      body = JSON.stringify({ v: 1, key, text, rev, updatedAt, previous: null });
      if (utf8Bytes(body) <= maxBytes) return { body, previous: null };
    }
    return null;
  }

  async function loadInto(slot, key, cx) {
    const dir = folder();
    try {
      const digest = await hashKey(key);
      const filePath = dir + "/" + digest + ".json";
      if (slot.key !== key) return;
      slot.filePath = filePath;
      const checked = await ensureDir(dir, true);
      if (checked.missing) {
        if (slot.key !== key) return;
        slot.raw = null;
        slot.rev = 0;
        slot.updatedAt = 0;
        slot.loaded = true;
        slot.corrupt = false;
        slot.error = "";
        return;
      }
      const found = await readVerified(filePath, checked.uid);
      if (slot.key !== key) return;
      if (!found.exists) {
        slot.raw = null;
        slot.rev = 0;
        slot.updatedAt = 0;
        slot.loaded = true;
        slot.corrupt = false;
        slot.error = "";
        return;
      }
      const parsed = parseDraftRecord(found.raw, key);
      if (!parsed.ok) {
        slot.raw = found.raw;
        slot.loaded = true;
        slot.corrupt = true;
        slot.error = "Saved draft couldn’t be read";
        cx?.notify();
        return;
      }
      const { record } = parsed;
      slot.raw = found.raw;
      slot.rev = record.rev;
      slot.updatedAt = record.updatedAt;
      slot.loaded = true;
      slot.corrupt = false;
      slot.error = "";
      const hasLocalEdit = slot.dirty || !!slot.state.box.value().trim();
      slot.readFailures = 0;
      slot.readRetryAt = 0;
      slot.readExhausted = false;
      if (hasLocalEdit) {
        if (record.text.trim() && record.text !== slot.state.box.value()) {
          // Typed before the saved words arrived: show saved words first, then hers, cursor at end.
          const typed = slot.state.box.value();
          // Her words can already begin with the saved ones, after a trip to another conversation.
          const merged = typed.startsWith(record.text) ? typed : record.text + "\n\n" + typed;
          slot.joined = merged === typed ? null : { merged, typed, saved: record.text };
          applyBox(slot, merged);
          const end = merged.length;
          slot.state.box.set_selected_range?.({ start: end, end });
          slot.lastNonEmpty = merged;
          slot.conflict = null;
          slot.dirty = true;
          slot.lastEditAt = now();
          if (!slot.dirtySince) slot.dirtySince = slot.lastEditAt;
        } else if (!slot.previous && record.previous) {
          slot.previous = record.previous;
        }
      } else {
        if (!slot.previous) slot.previous = record.previous;
        if (record.text) {
          applyBox(slot, record.text);
          const end = record.text.length;
          slot.state.box.set_selected_range?.({ start: end, end });
          slot.lastNonEmpty = record.text;
        }
      }
      cx?.notify();
    } catch (err) {
      if (slot.key !== key) return;
      const wait = RETRY_DELAYS_MS[slot.readFailures];
      slot.readFailures += 1;
      if (wait !== undefined) {
        slot.readRetryAt = now() + wait;
      } else {
        slot.readExhausted = true;
      }
      slot.error = err?.message || "Saved draft couldn’t be read";
      cx?.notify();
    }
  }

  async function writeSlot(slot, text, previous, cx, target = null) {
    const key = target ? target.key : slot.key;
    if (!key) return false;
    if (!target && (slot.conflict || slot.corrupt)) return false;
    const dir = folder();
    let expected = target ? target.raw : slot.raw;
    let baseRev = target ? target.rev : slot.rev;
    const latest = slot.written.get(key);
    if (latest && latest.rev > baseRev) {
      expected = latest.raw;
      baseRev = latest.rev;
    }
    const targetLoaded = target ? target.loaded : slot.loaded;
    slot.writing = true;
    try {
      const digest = await hashKey(key);
      const filePath =
        (target ? target.filePath : slot.filePath) ||
        dir + "/" + digest + ".json";
      if (slot.key === key) slot.filePath = filePath;
      const checked = await ensureDir(dir, false);
      if (!targetLoaded && !latest) {
        const disk = await readVerified(filePath, checked.uid);
        if (disk.exists) {
          const parsed = parseDraftRecord(disk.raw, key);
          if (!parsed.ok) {
            recordError(slot, key, "Saved draft couldn’t be read");
            cx?.notify();
            return false;
          }
          if (parsed.record.text.trim() && parsed.record.text !== text) {
            if (slot.key === key) {
              slot.conflict = {
                text: parsed.record.text,
                rev: parsed.record.rev,
                updatedAt: parsed.record.updatedAt,
              };
            }
            recordError(slot, key, "Newer draft saved elsewhere · local edits kept");
            cx?.notify();
            return false;
          }
          expected = disk.raw;
          baseRev = parsed.record.rev;
        }
      }
      const nextRev = baseRev + 1;
      const updatedAt = now();
      const packed = serialize(key, text, nextRev, updatedAt, previous);
      if (!packed) {
        recordError(slot, key, "Draft too large to save locally · draft kept");
        cx?.notify();
        return false;
      }
      const existing = await exec("/usr/bin/stat", ["-f", "%HT %Lp %u", filePath]);
      if (existing.code === 0) {
        const parsed = parseStat(existing.stdout);
        if (!parsed || parsed.kind !== "Regular File" || parsed.uid !== checked.uid) {
          throw new Error("Saved draft is not a regular file");
        }
      } else if (!isMissing(existing)) {
        throw new Error("Saved draft couldn’t be checked");
      }
      try {
        await write(filePath, packed.body, expected);
        slot.written.set(key, { raw: packed.body, rev: nextRev, updatedAt });
      } catch {
        verifiedDir = null;
        const disk = await readVerified(filePath, checked.uid).catch(() => null);
        if (disk?.exists && disk.raw !== expected) {
          const parsed = parseDraftRecord(disk.raw, key);
          if (parsed.ok) {
            if (slot.key === key) {
              slot.conflict = {
                text: parsed.record.text,
                rev: parsed.record.rev,
                updatedAt: parsed.record.updatedAt,
              };
            }
            recordError(slot, key, "Newer draft saved elsewhere · local edits kept");
            cx?.notify();
            return false;
          }
        }
        throw new Error("Draft storage couldn’t save · draft kept");
      }
      await tightenFile(filePath, checked.uid);
      if (slot.key === key) {
        slot.raw = packed.body;
        slot.rev = nextRev;
        slot.updatedAt = updatedAt;
        slot.loaded = true;
        slot.previous = packed.previous;
        slot.corrupt = false;
        slot.error = "";
        slot.writeFailures = 0;
        slot.writeRetryAt = 0;
        slot.writeExhausted = false;
        if (text.trim()) slot.lastNonEmpty = text;
        if (slot.localValue === text) {
          slot.dirty = false;
          slot.dirtySince = 0;
        }
      } else if (slot.detached?.key === key) {
        slot.detached = {
          ...slot.detached,
          filePath,
          raw: packed.body,
          rev: nextRev,
          updatedAt,
          loaded: true,
        };
        slot.detachedError = "";
      }
      cx?.notify();
      return true;
    } catch (err) {
      verifiedDir = null;
      if (slot.key === key && !slot.conflict && !slot.corrupt) {
        const wait = RETRY_DELAYS_MS[slot.writeFailures];
        slot.writeFailures += 1;
        if (wait !== undefined) {
          slot.writeRetryAt = now() + wait;
        } else {
          slot.writeExhausted = true;
        }
      }
      recordError(slot, key, err?.message || "Draft storage couldn’t save · draft kept");
      cx?.notify();
      return false;
    } finally {
      slot.writing = false;
    }
  }

  function resetForKey(slot, nextKey) {
    slot.key = nextKey;
    slot.pendingKey = null;
    slot.detached = null;
    slot.detachedError = "";
    slot.filePath = null;
    slot.raw = null;
    slot.rev = 0;
    slot.updatedAt = 0;
    slot.loaded = false;
    slot.readFailures = 0;
    slot.readRetryAt = 0;
    slot.readExhausted = false;
    slot.writeFailures = 0;
    slot.writeRetryAt = 0;
    slot.writeExhausted = false;
    slot.checkDraftNotice = false;
    slot.dirty = false;
    slot.dirtySince = 0;
    slot.lastEditAt = 0;
    slot.previous = null;
    slot.preservePrevious = false;
    slot.joined = null;
    slot.conflict = null;
    slot.corrupt = false;
    slot.error = "";
    slot.untracked = false;
  }

  function startLoad(slot, key, cx) {
    const ticket = enqueue(slot, () => loadInto(slot, key, cx), cx);
    slot.loading = ticket;
    ticket.finally(() => {
      if (slot.loading === ticket) slot.loading = null;
    });
    return ticket;
  }

  function recordClearIfNeeded(slot, before, value) {
    if (slot.sendingDraft !== null) return;
    const cleared = before.trim().length > 0 && !value.trim();
    const shrunk =
      before.length >= SHRINK_MIN_CHARS &&
      value.length < before.length * SHRINK_RATIO &&
      before.length - value.length >= SHRINK_MIN_CHARS;
    if (cleared || shrunk) {
      if (slot.preservePrevious) {
        slot.preservePrevious = false;
      } else {
        const candidate = shrunk ? before : slot.lastNonEmpty || before;
        const keepExisting =
          candidate.trim().length < SMALL_TYPO_CHARS &&
          (slot.previous?.text.trim().length ?? 0) >= SHRINK_MIN_CHARS;
        if (candidate.trim().length > 0 && !keepExisting) {
          slot.previous = { text: candidate, at: now() };
        }
      }
      if (shrunk) {
        slot.lastNonEmpty = value.trim() ? value : "";
      }
    }
    if (value.trim().length > 0 && value.length >= before.length) {
      slot.lastNonEmpty = value;
      slot.preservePrevious = false;
    }
  }

  function changed(state, value, cx) {
    const slot = slotOf(state);
    if (slot.applying || value === slot.localValue) return;
    const before = slot.localValue;
    slot.localValue = value;
    if (slot.detached) {
      if (!value.trim()) {
        const nextKey = slot.pendingKey;
        const old = slot.detached;
        if (!nextKey) {
          const candidate = slot.lastNonEmpty || before;
          enqueue(slot, () => writeSlot(slot, "", { text: candidate, at: now() }, cx, old), cx);
        }
        slot.lastNonEmpty = "";
        resetForKey(slot, nextKey);
        if (nextKey) startLoad(slot, nextKey, cx);
        cx?.notify();
        return;
      }
      if (slot.pendingKey) {
        // After /clear with words in the box, her next keystroke saves under the new
        // conversation while leaving the old conversation's file untouched.
        const nextKey = slot.pendingKey;
        resetForKey(slot, nextKey);
        slot.localValue = value;
        slot.lastNonEmpty = value;
        slot.checkDraftNotice = true;
        slot.dirty = true;
        const ts = now();
        slot.lastEditAt = ts;
        slot.dirtySince = ts;
        startLoad(slot, nextKey, cx);
        cx?.notify();
      }
      return;
    }
    if (slot.conflict && !value.trim()) {
      const key = slot.key;
      slot.lastNonEmpty = "";
      resetForKey(slot, key);
      slot.previous = { text: before, at: now() };
      slot.preservePrevious = true;
      startLoad(slot, key, cx);
      cx?.notify();
      return;
    }
    if (!value.trim()) slot.checkDraftNotice = false;
    // New words are worth one more try after the retries have run out.
    if (slot.writeExhausted) {
      slot.writeExhausted = false;
      slot.writeFailures = RETRY_DELAYS_MS.length - 1;
      slot.writeRetryAt = now();
    }
    if (slot.readExhausted) {
      slot.readExhausted = false;
      slot.readFailures = RETRY_DELAYS_MS.length - 1;
      slot.readRetryAt = now();
    }
    recordClearIfNeeded(slot, before, value);
    if (!slot.key) {
      slot.untracked = !!value.trim() && slot.resolvedMissing;
      return;
    }
    slot.untracked = false;
    slot.dirty = true;
    const ts = now();
    slot.lastEditAt = ts;
    if (!slot.dirtySince) slot.dirtySince = ts;
  }

  function flush(state, cx) {
    const slot = slotOf(state);
    if (!slot.key || !slot.dirty || slot.conflict || slot.corrupt || slot.detached) {
      return slot.turn;
    }
    return enqueue(slot, async () => {
      if (!slot.key || !slot.dirty || slot.conflict || slot.corrupt || slot.detached) {
        return;
      }
      if (!slot.loaded) await loadInto(slot, slot.key, cx);
      if (!slot.key || !slot.dirty || slot.conflict || slot.corrupt || slot.detached) {
        return;
      }
      await writeSlot(slot, slot.localValue, slot.previous, cx);
    }, cx);
  }

  function reattachDetached(slot, cx) {
    const prev = slot.detached;
    slot.key = prev.key;
    slot.filePath = prev.filePath;
    slot.raw = prev.raw;
    slot.rev = prev.rev;
    slot.updatedAt = prev.updatedAt;
    slot.loaded = prev.loaded;
    slot.detached = null;
    slot.pendingKey = null;
    slot.detachedError = "";
    slot.untracked = false;
    if (slot.localValue.trim()) {
      slot.dirty = true;
      slot.lastEditAt = now();
      if (!slot.dirtySince) slot.dirtySince = slot.lastEditAt;
    }
    cx?.notify();
    return slot.turn;
  }

  function bind(state, agent, history, cx, resolved = false) {
    const slot = slotOf(state);
    const nextKey = draftKeyFor(agent, history ? conversationOf(agent, history) : null);
    slot.resolvedMissing = resolved && nextKey === null;

    if (slot.detached) {
      if (!state.box.value().trim()) {
        slot.lastNonEmpty = "";
        resetForKey(slot, nextKey);
        if (nextKey) return startLoad(slot, nextKey, cx);
        cx?.notify();
        return slot.turn;
      }
      if (nextKey === slot.detached.key) {
        return reattachDetached(slot, cx);
      }
      slot.pendingKey = nextKey;
      cx?.notify();
      return slot.turn;
    }

    if (nextKey === slot.key) {
      if (!nextKey) {
        slot.untracked = !!state.box.value().trim() && slot.resolvedMissing;
        return slot.turn;
      }
      slot.untracked = false;
      if (!slot.loaded && !slot.loading) return startLoad(slot, nextKey, cx);
      return slot.turn;
    }

    if (slot.key === null) {
      if (!nextKey) {
        slot.untracked = !!state.box.value().trim() && slot.resolvedMissing;
        return slot.turn;
      }
      const typedBeforeResolve = !!state.box.value().trim();
      slot.localValue = state.box.value();
      slot.key = nextKey;
      slot.untracked = false;
      if (typedBeforeResolve) {
        slot.dirty = true;
        slot.lastEditAt = now();
        slot.dirtySince = slot.lastEditAt;
      }
      return startLoad(slot, nextKey, cx);
    }

    // Conversation changed while bound to a previous key.
    const oldTarget = snapshotOf(slot);
    const oldValue = slot.localValue;
    const oldPrevious = slot.previous;
    const oldDirty = slot.dirty;
    const oldConflict = slot.conflict;
    const oldCorrupt = slot.corrupt;
    if (oldDirty && oldTarget && !oldConflict && !oldCorrupt) {
      enqueue(slot, () => writeSlot(slot, oldValue, oldPrevious, cx, oldTarget), cx);
    }
    if (state.box.value().trim()) {
      slot.detached = oldTarget;
      slot.detachedError = "";
      slot.pendingKey = nextKey;
      slot.key = null;
      slot.filePath = null;
      slot.dirty = false;
      slot.dirtySince = 0;
      slot.conflict = null;
      slot.corrupt = false;
      slot.error = "";
      slot.untracked = false;
      cx?.notify();
      return slot.turn;
    }
    slot.lastNonEmpty = "";
    resetForKey(slot, nextKey);
    if (!nextKey) return slot.turn;
    return startLoad(slot, nextKey, cx);
  }

  function clearAfterCommit(state, committedDraft, cx, snapshot = null) {
    const slot = slotOf(state);
    const current = state.box.value();
    const matched = current === committedDraft;
    if (matched) {
      slot.sendingDraft = committedDraft;
      try {
        applyBox(slot, "");
      } finally {
        slot.sendingDraft = null;
      }
      slot.lastNonEmpty = "";
      slot.previous = null;
      slot.preservePrevious = false;
      slot.joined = null;
      slot.untracked = false;
      slot.checkDraftNotice = false;
      const target = snapshot?.key ? snapshot : snapshotOf(slot) ?? slot.detached;
      const nextKey = slot.detached ? slot.pendingKey : null;
      if (slot.detached) {
        resetForKey(slot, nextKey);
      }
      if (!target) {
        if (nextKey) startLoad(slot, nextKey, cx);
        return slot.turn;
      }
      if (slot.key === target.key && (slot.conflict || slot.corrupt)) {
        slot.error = "Sent, but saved draft couldn’t be cleared";
        cx?.notify();
        return slot.turn;
      }
      if (slot.key === target.key) {
        slot.dirty = true;
        slot.lastEditAt = now();
        if (!slot.dirtySince) slot.dirtySince = slot.lastEditAt;
      }
      return enqueue(slot, async () => {
        if (slot.key === target.key && (slot.conflict || slot.corrupt)) {
          slot.error = "Sent, but saved draft couldn’t be cleared";
          cx?.notify();
          return;
        }
        const valueToWrite = slot.key === target.key ? slot.localValue : "";
        const freshTarget =
          slot.key === target.key ? snapshotOf(slot) ?? target : target;
        await writeSlot(slot, valueToWrite, null, cx, freshTarget);
        if (nextKey && slot.key === nextKey && !slot.loaded && !slot.loading) {
          await loadInto(slot, nextKey, cx);
        }
      }, cx);
    }
    // Saved words can join the box while a send is on its way. What was sent leaves.
    const joined = slot.joined;
    slot.joined = null;
    if (joined?.typed === committedDraft && joined.merged === current) {
      applyBox(slot, joined.saved);
      const end = joined.saved.length;
      slot.state.box.set_selected_range?.({ start: end, end });
      slot.lastNonEmpty = joined.saved;
      slot.checkDraftNotice = false;
    } else {
      // User typed newer edits while the send/queue was in flight: keep them!
      slot.localValue = current;
    }
    if (slot.previous?.text === committedDraft) slot.previous = null;
    if (!slot.key || slot.detached) return slot.turn;
    slot.dirty = true;
    slot.lastEditAt = now();
    if (!slot.dirtySince) slot.dirtySince = slot.lastEditAt;
    return flush(state, cx);
  }

  function canRestore(state) {
    const slot = slots.get(state);
    if (!slot) return false;
    return (
      !!slot.key &&
      !slot.detached &&
      !slot.conflict &&
      !state.box.value().trim() &&
      !!slot.previous?.text.trim() &&
      !state.sending &&
      !state.importing
    );
  }

  function restorePrevious(state, cx) {
    const slot = slotOf(state);
    if (!canRestore(state)) {
      return Promise.resolve({
        ok: false,
        reason: state.box.value().trim()
          ? "Clear or finish current draft before restoring"
          : "Nothing to restore for this conversation",
      });
    }
    const targetKey = slot.key;
    const candidate = slot.previous.text;
    return enqueue(slot, async () => {
      if (
        slot.key !== targetKey ||
        state.box.value().trim() ||
        slot.detached ||
        state.sending ||
        state.importing
      ) {
        return { ok: false, reason: "Draft changed · restore skipped" };
      }
      try {
        const dir = folder();
        const checked = await ensureDir(dir, true);
        if (!checked.missing) {
          const filePath = slot.filePath || dir + "/" + (await hashKey(targetKey)) + ".json";
          const found = await readVerified(filePath, checked.uid);
          if (!found.exists) {
            slot.raw = null;
            slot.rev = 0;
            slot.updatedAt = 0;
          } else {
            const parsed = parseDraftRecord(found.raw, targetKey);
            if (!parsed.ok) {
              slot.error = "Saved draft couldn’t be read";
              cx?.notify();
              return { ok: false, reason: slot.error };
            }
            if (parsed.record.rev > slot.rev) {
              slot.conflict = {
                text: parsed.record.text,
                rev: parsed.record.rev,
                updatedAt: parsed.record.updatedAt,
              };
              slot.error = "Newer draft change saved elsewhere · restore skipped";
              cx?.notify();
              return { ok: false, reason: slot.error };
            }
            slot.raw = found.raw;
            slot.rev = parsed.record.rev;
            slot.updatedAt = parsed.record.updatedAt;
          }
        }
      } catch (err) {
        slot.error = err?.message || "Saved draft couldn’t be checked";
        cx?.notify();
        return { ok: false, reason: slot.error };
      }
      // Re-check after async disk reads so concurrent typing or switching wins.
      if (
        slot.key !== targetKey ||
        state.box.value().trim() ||
        slot.detached ||
        state.sending ||
        state.importing
      ) {
        return { ok: false, reason: "Draft changed · restore skipped" };
      }
      applyBox(slot, candidate);
      slot.lastNonEmpty = candidate;
      slot.previous = null;
      slot.conflict = null;
      slot.error = "";
      slot.dirty = true;
      slot.lastEditAt = now();
      slot.dirtySince = slot.lastEditAt;
      state.box.focus?.();
      const saved = await writeSlot(slot, candidate, null, cx);
      cx?.notify();
      return saved ? { ok: true } : { ok: false, reason: slot.error };
    }, cx);
  }

  function dismissPrevious(state, cx) {
    const slot = slotOf(state);
    if (!slot.previous) return slot.turn;
    slot.previous = null;
    if (!slot.key || slot.detached || slot.conflict || slot.corrupt) {
      cx?.notify();
      return slot.turn;
    }
    slot.dirty = true;
    slot.lastEditAt = now();
    if (!slot.dirtySince) slot.dirtySince = slot.lastEditAt;
    return flush(state, cx);
  }

  function tick(cx) {
    const ts = now();
    let started = false;
    for (const slot of slots.values()) {
      if (slot.disposed) continue;
      const boxValue = slot.state.box.value();
      if (boxValue !== slot.localValue && !slot.applying) {
        changed(slot.state, boxValue, cx);
      }
      if (
        slot.key &&
        !slot.loaded &&
        !slot.loading &&
        !slot.readExhausted &&
        ts >= slot.readRetryAt
      ) {
        startLoad(slot, slot.key, cx);
        started = true;
      }
      if (
        slot.key &&
        slot.loaded &&
        slot.dirty &&
        !slot.writing &&
        !slot.conflict &&
        !slot.corrupt &&
        !slot.detached &&
        !slot.writeExhausted &&
        ts >= slot.writeRetryAt &&
        (ts - slot.lastEditAt >= debounceMs || ts - slot.dirtySince >= maxWaitMs)
      ) {
        flush(slot.state, cx);
        started = true;
      }
    }
    return started;
  }

  function trouble(state) {
    const slot = slots.get(state);
    if (!slot) return "";
    if (slot.error) return slot.error;
    if (slot.detached) {
      return slot.detachedError || "Draft from prior conversation · not saved here";
    }
    if (slot.checkDraftNotice) return "New conversation · check draft";
    if (slot.untracked) return "Draft not saved · no local conversation id";
    return "";
  }

  function isApplying(state) {
    return !!slots.get(state)?.applying;
  }

  function snapshot(state) {
    const slot = slots.get(state);
    return slot ? snapshotOf(slot) : null;
  }

  async function dispose(state, cx) {
    const slot = slots.get(state);
    if (!slot) return;
    slot.disposed = true;
    try {
      await flush(state, cx);
    } finally {
      slots.delete(state);
    }
  }

  async function close() {
    const pending = [];
    for (const slot of slots.values()) {
      if (
        slot.key &&
        slot.dirty &&
        !slot.conflict &&
        !slot.corrupt &&
        !slot.detached
      ) {
        pending.push(flush(slot.state));
      } else {
        pending.push(slot.turn);
      }
    }
    await Promise.allSettled(pending);
  }

  return {
    bind,
    changed,
    flush,
    tick,
    snapshot,
    clearAfterSend: clearAfterCommit,
    clearAfterQueue: clearAfterCommit,
    canRestore,
    restorePrevious,
    dismissPrevious,
    trouble,
    isApplying,
    dispose,
    close,
  };
}
