import assert from "node:assert/strict";
import test from "node:test";
import { deliveries, talkFrom } from "../src/app/talk/delivery/index.ts";
import { draftsIn } from "../src/app/talk/delivery/drafts.ts";
import { interruptErrorNotice, interruptFrom, interruptNotice } from "../src/app/talk/delivery/interrupt/model.js";

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
    key: (i) => [...data.keys()][i] ?? null,
    get length() {
      return data.size;
    },
  };
}

function baseTalk(overrides = {}) {
  return talkFrom({
    name: "Invented Wren",
    status: "working",
    transcript: true,
    face: null,
    turns: [{ id: "1", by: "Cami", text: "Check" }],
    key: "k1",
    draftKey: "s1",
    canSend: false,
    canQueue: true,
    readOnly: false,
    terminalOnly: false,
    stopped: false,
    interrupt: { turn: 4 },
    queue: { waiting: [{ id: "s1.1", text: "Later", photos: 0 }], aside: [], received: [], note: "", problem: "", landed: {} },
    ...overrides,
  });
}

test("interruptFrom and talkFrom gate interrupt strictly on open working state", () => {
  assert.deepEqual(interruptFrom({ turn: 0 }), { turn: 0 });
  assert.deepEqual(interruptFrom({ turn: 12 }), { turn: 12 });
  for (const bad of [null, undefined, {}, { turn: -1 }, { turn: 1.5 }, { turn: "4" }, []]) {
    assert.equal(interruptFrom(bad), null, JSON.stringify(bad));
  }

  assert.deepEqual(baseTalk().interrupt, { turn: 4 });
  assert.equal(baseTalk({ status: "idle" }).interrupt, null);
  assert.equal(baseTalk({ status: "done" }).interrupt, null);
  assert.equal(baseTalk({ status: "blocked" }).interrupt, null);
  assert.equal(baseTalk({ stopped: true }).interrupt, null);
  assert.equal(baseTalk({ stop: { until: null } }).interrupt, null);
  assert.equal(baseTalk({ readOnly: true }).interrupt, null);
  assert.equal(baseTalk({ terminalOnly: true }).interrupt, null);
  assert.equal(baseTalk({ transcript: false }).interrupt, null);
  assert.equal(baseTalk({ draftKey: null }).interrupt, null);
  assert.equal(
    baseTalk({
      queue: {
        waiting: [
          { id: "s1.1", text: "Handed", photos: 0, handed: true },
          { id: "s1.2", text: "Held", photos: 0 },
        ],
        aside: [],
        received: [],
        note: "",
        problem: "",
        landed: {},
      },
    }).queue.waiting.map((item) => item.handed === true).join(","),
    "true,false",
  );
});

test("interrupt notices describe outcomes and errors honestly", () => {
  assert.equal(interruptNotice("stopped", "Wren", false), "Stopped Wren.");
  assert.equal(interruptNotice("stopped", "Wren", true), "Stopped Wren. Queued messages are held.");
  assert.equal(
    interruptNotice("stopped", "Wren", { held: true, handed: true }),
    "Stopped Wren. Queued messages are held. Messages already handed to Wren will be read.",
  );
  assert.equal(
    interruptNotice("stopped", "Wren", { held: false, handed: true }),
    "Stopped Wren. Messages already handed to Wren will be read.",
  );
  assert.equal(interruptNotice("exited", "Wren", false), "Wren exited.");
  assert.match(interruptNotice("still_working", "Wren", true), /still working.*Queued messages are held\./);
  assert.match(interruptNotice("unknown", "Wren", false), /can’t tell/);
  assert.match(interruptErrorNotice({ status: 409 }), /Nothing was stopped/);
  assert.match(interruptErrorNotice({ status: 409, held: true }), /Nothing was stopped.*Queued messages were held\./);
  assert.match(interruptErrorNotice({ status: 403 }), /Not stopped \(403\)/);
  assert.match(interruptErrorNotice(Object.assign(new Error("offline"), { held: true })), /Stop not confirmed.*Queued messages were held\./);
  assert.match(interruptErrorNotice(new Error("offline")), /Stop not confirmed/);
  assert.doesNotMatch(interruptErrorNotice(new Error("offline")), /held/);
});

test("deliveries.interrupt shares busy, preserves draft and photos, keeps notice over status change, and handles session switch", async () => {
  let resolveStop;
  const calls = [];
  const ids = ["id-1", "id-2"];
  const drafts = draftsIn(memoryStorage());
  const mac = {
    read: async () => baseTalk(),
    send: async () => ({ landed: "started" }),
    edit: async () => ({ text: "", images: [] }),
    remove: async () => {},
    interrupt: async (address, message) => {
      calls.push([address, message]);
      return await new Promise((done) => (resolveStop = done));
    },
  };
  const mail = deliveries(mac, drafts, () => ids.shift() ?? "id-x");
  const talk = baseTalk();
  mail.seen("t9", talk);
  mail.write("t9", "Draft kept across stop");

  // Second call while busy is ignored; draft stays untouched.
  const first = mail.interrupt("t9", talk);
  assert.equal(await mail.interrupt("t9", talk), false);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ["t9", { key: "k1", draftKey: "s1", id: "id-1", turn: 4 }]);
  assert.equal(drafts.get("s1"), "Draft kept across stop");
  assert.equal(mail.state("t9").busy, true);
  assert.equal(mail.state("t9").notice, "Stopping…");

  resolveStop({ ok: true, key: "esc", outcome: "stopped" });
  assert.equal(await first, true);
  assert.equal(mail.state("t9").busy, false);
  assert.equal(mail.state("t9").notice, "Stopped Invented Wren. Queued messages are held.");
  assert.equal(drafts.get("s1"), "Draft kept across stop");

  // Moving to done/idle does not wipe the stop notice.
  mail.seen("t9", baseTalk({ status: "done", interrupt: null }));
  assert.equal(mail.state("t9").notice, "Stopped Invented Wren. Queued messages are held.");

  // Session switch mid-flight prefixes Earlier session.
  const second = mail.interrupt("t9", talk);
  mail.seen("t9", baseTalk({ draftKey: "s2", status: "done", interrupt: null }));
  resolveStop({ ok: true, key: "esc", outcome: "still_working" });
  assert.equal(await second, true);
  assert.match(mail.state("t9").notice, /^Earlier session: Pressed Stop, but Invented Wren is still working/);

  // Server held:false overrides local waiting list (e.g. when the only item is already sending).
  const sendingTalk = baseTalk({
    queue: { waiting: [{ id: "s1.1", text: "In flight", photos: 0, sending: true }], aside: [], received: [], note: "", problem: "", landed: {} },
  });
  mail.seen("t9", sendingTalk);
  const third = mail.interrupt("t9", sendingTalk);
  resolveStop({ ok: true, key: "esc", outcome: "stopped", held: false });
  assert.equal(await third, true);
  assert.equal(mail.state("t9").notice, "Stopped Invented Wren.");
});
