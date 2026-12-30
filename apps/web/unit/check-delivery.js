// When a draft is let go and when a message may go, with a made-up Mac and made-up storage.
import assert from "node:assert/strict";
import { test } from "node:test";
import { deliveries, talkFrom, unsendable } from "../src/app/talk/delivery/index.ts";
import { draftsIn } from "../src/app/talk/delivery/drafts.ts";

function box(broken = false) {
  const map = new Map();
  return {
    map,
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (name) => map.get(name) ?? null,
    setItem: (name, value) => { if (broken) throw Error("full"); map.set(name, value); },
    removeItem: (name) => map.delete(name),
  };
}
const at = "t9";
const seen = (extra) => talkFrom({ name: "Wren", status: "idle", transcript: true, face: null, turns: [], key: "k", draftKey: "one", canSend: true, canQueue: false, queue: null, ...extra });
function stage(storage = box()) {
  const calls = [], drafts = draftsIn(storage);
  const mac = { answer: async () => ({ landed: "started" }), taken: async () => ({ text: "Taken back", images: [] }) };
  let n = 0;
  const mail = deliveries({
    send: (address, message) => (calls.push(["send", address, message]), mac.answer()),
    edit: (id) => (calls.push(["edit", id]), mac.taken()),
    remove: async (id) => void calls.push(["remove", id]),
  }, drafts, () => "id" + ++n);
  return { storage, calls, drafts, mac, mail };
}
const fails = (status) => async () => { throw Object.assign(Error("no"), { status }); };

test("a draft is let go only when the Mac has the words", async () => {
  const { mail, drafts, calls, mac } = stage();
  mail.seen(at, seen());
  drafts.set("one", "Hello");
  for (const [status, words] of [[undefined, /not confirmed.*Check the conversation/], [503, /not confirmed/], [409, /chat changed/], [403, /Not sent \(403\)/]]) {
    mac.answer = fails(status);
    assert.equal(await mail.send(at, seen()), false);
    assert.match(mail.state(at).notice, words);
    assert.match(mail.state(at).notice, /draft is kept/);
    assert.equal(drafts.get("one"), "Hello");
  }
  mac.answer = async () => ({ landed: "none" });
  assert.equal(await mail.send(at, seen()), true);
  assert.deepEqual([drafts.get("one"), mail.state(at).notice], ["", "Sent. Nothing has started yet."]);
  assert.deepEqual(calls.at(-1), ["send", at, { key: "k", draftKey: "one", id: "id5", text: "Hello", orQueue: true }]);
});

test("a Send that had to wait says Queued, and one whose answer was lost is never sent twice", async () => {
  const { mail, drafts, calls, mac } = stage();
  mail.seen(at, seen());
  drafts.set("one", "Hello");
  mac.answer = async () => ({ queued: true });
  assert.equal(await mail.send(at, seen()), true);
  assert.deepEqual([drafts.get("one"), mail.state(at).notice, mail.state(at).delivered], ["", "Queued.", 0]);
  // The Mac queued it, and the page never heard. The next try is a queued one with the same name.
  drafts.set("one", "Again");
  mac.answer = fails(undefined);
  await mail.send(at, seen());
  await mail.send(at, seen({ canSend: false, canQueue: true }));
  assert.equal(calls.at(-1)[2].id, calls.at(-2)[2].id);
  const item = { id: "a.1", text: "Again", photos: 0 };
  mail.seen(at, seen({ queue: { waiting: [item], aside: [], received: [calls.at(-1)[2].id] } }));
  assert.deepEqual([drafts.get("one"), mail.state(at).notice], ["", "Queued."]);
  // One that went straight there is said to be sent.
  drafts.set("one", "Third");
  await mail.send(at, seen());
  mail.seen(at, seen({ queue: { waiting: [], aside: [], received: [calls.at(-1)[2].id] } }));
  assert.deepEqual([drafts.get("one"), mail.state(at).notice], ["", "Sent."]);
});

test("one message at a time, even after leaving and coming back", async () => {
  const { mail, drafts, calls, mac } = stage();
  mail.seen(at, seen());
  drafts.set("one", "Hello");
  let land;
  mac.answer = () => new Promise((done) => (land = done));
  const first = mail.send(at, seen());
  mail.seen(at, seen());
  assert.equal(await mail.send(at, seen()), false);
  land({});
  assert.equal(await first, true);
  assert.equal(calls.length, 1);
});

test("a changed session never gets the earlier one's words", async () => {
  const { mail, drafts, calls, mac } = stage();
  mail.seen(at, seen());
  drafts.set("one", "For the first Wren");
  assert.equal(await mail.send(at, seen({ draftKey: "two" })), false, "the page shows somebody the box wasn't written for");
  mail.seen(at, seen({ draftKey: "two" }));
  assert.match(mail.state(at).notice, /session changed\. Your earlier draft was not carried over/);
  assert.deepEqual([drafts.get("two"), drafts.get("one")], ["", "For the first Wren"]);
  mail.seen(at, seen({ draftKey: null }));
  assert.equal(mail.state(at).session, "two", "not knowing isn't a change");
  assert.equal(await mail.send(at, seen({ draftKey: null })), false);
  // It changes while a message is on its way.
  drafts.set("two", "On its way");
  mac.answer = async () => (mail.seen(at, seen({ draftKey: "three" })), {});
  await mail.send(at, seen({ draftKey: "two" }));
  assert.equal(mail.state(at).notice, "Sent to the earlier session.");
  assert.deepEqual([drafts.get("two"), calls.length], ["", 1]);
});

test("a queued message whose answer was lost keeps its name, on this page or the phone's", async () => {
  const { mail, drafts, calls, mac, storage } = stage();
  const busy = (queue) => seen({ status: "working", canSend: false, canQueue: true, queue });
  mail.seen(at, busy());
  drafts.set("one", "Later");
  mac.answer = fails();
  await mail.send(at, busy());
  assert.match(mail.state(at).notice, /Trying again won’t add it twice/);
  assert.equal(mail.state(at).queueing, false);
  // After a reload, from what is on the device.
  const again = stage(storage);
  again.mail.seen(at, busy());
  assert.equal(again.drafts.get("one"), "Later");
  let resolveAgain;
  again.mac.answer = () => new Promise((done) => (resolveAgain = done));
  const pending = again.mail.send(at, busy());
  assert.equal(again.mail.state(at).queueing, true);
  resolveAgain({});
  await pending;
  assert.equal(again.mail.state(at).queueing, false);
  assert.deepEqual([calls[0][2].id, again.calls[0][2].id, again.calls[0][2].queue], ["id1", "id1", true]);
  assert.deepEqual([again.drafts.get("one"), again.mail.state(at).notice, storage.map.has("choraleDraft:one:queued")], ["", "Queued.", false]);
  // Or the Mac says it already has it.
  drafts.set("one", "Second");
  mac.answer = fails();
  await mail.send(at, busy());
  assert.equal(mail.state(at).queueing, false);
  mail.seen(at, busy({ received: ["id2"] }));
  assert.deepEqual([drafts.get("one"), mail.state(at).notice], ["", "Queued."]);
});

test("queueing is true only while a queued send is busy and cleared on resolve or failure", async () => {
  const { mail, drafts, mac } = stage();
  const busy = (queue) => seen({ status: "working", canSend: false, canQueue: true, queue });
  // Non-queued send never sets queueing.
  mail.seen(at, seen());
  drafts.set("one", "Now");
  let releaseNow;
  mac.answer = () => new Promise((done) => (releaseNow = done));
  const sendNow = mail.send(at, seen());
  assert.deepEqual([mail.state(at).busy, mail.state(at).queueing], [true, false]);
  releaseNow({});
  await sendNow;
  assert.deepEqual([mail.state(at).busy, mail.state(at).queueing], [false, false]);

  // Queued send keeps queueing true while in flight, even after a poll shows it, and clears on resolve.
  mail.seen(at, busy());
  drafts.set("one", "Later");
  let releaseLater;
  mac.answer = () => new Promise((done) => (releaseLater = done));
  const sendLater = mail.send(at, busy());
  assert.deepEqual([mail.state(at).busy, mail.state(at).queueing], [true, true]);
  mail.seen(at, busy({ waiting: [{ id: "aaaa.1", text: "Later", photos: 0, sending: false, why: "" }], received: ["id2"] }));
  assert.deepEqual([drafts.get("one"), mail.state(at).queueing], ["Later", true], "draft stays kept until POST resolves");
  releaseLater({});
  await sendLater;
  assert.deepEqual([drafts.get("one"), mail.state(at).busy, mail.state(at).queueing], ["", false, false]);

  // Failed queued send clears queueing and busy while keeping the draft and unsure id.
  drafts.set("one", "Retry me");
  let rejectLater;
  mac.answer = () => new Promise((_, fail) => (rejectLater = fail));
  const sendFail = mail.send(at, busy());
  assert.deepEqual([mail.state(at).busy, mail.state(at).queueing], [true, true]);
  rejectLater(Object.assign(Error("dropped"), { status: 503 }));
  assert.equal(await sendFail, false);
  assert.deepEqual([drafts.get("one"), mail.state(at).busy, mail.state(at).queueing], ["Retry me", false, false]);
});

test("words written since are kept when the earlier message turns out to be queued", async () => {
  const { mail, drafts, mac } = stage();
  const busy = seen({ status: "working", canSend: false, canQueue: true });
  mail.seen(at, busy);
  drafts.set("one", "Later");
  mac.answer = fails();
  await mail.send(at, busy);
  drafts.set("one", "Something else");
  mail.seen(at, { ...busy, queue: { ...busy.queue, received: ["id1"] } });
  assert.deepEqual([drafts.get("one"), mail.state(at).notice], ["Something else", "The earlier message was queued. This draft is kept."]);
});

test("a waiting message comes back to the box, and the Mac lets go only once it is saved", async () => {
  const item = { id: "aaaa.1", text: "Taken back", photos: 0, sending: false, why: "" };
  const { mail, drafts, calls, mac } = stage();
  mail.seen(at, seen());
  drafts.set("one", "Mine");
  await mail.takeBack(at, item, true);
  assert.deepEqual([calls, mail.state(at).notice], [[], "Send or clear this draft first."]);
  drafts.set("one", "");
  await mail.takeBack(at, item, true);
  assert.deepEqual([drafts.get("one"), calls], ["Taken back", [["edit", "aaaa.1"], ["remove", "aaaa.1"]]]);
  drafts.set("one", "");
  mac.taken = async () => (mail.seen(at, seen({ draftKey: "two" })), { text: "Taken back" });
  await mail.takeBack(at, item, true);
  assert.deepEqual([drafts.get("two"), calls.at(-1)], ["", ["edit", "aaaa.1"]], "it stays on the Mac");
  const full = stage(box(true));
  full.mail.seen(at, seen());
  await full.mail.takeBack(at, item, true);
  assert.deepEqual([full.drafts.get("one"), full.drafts.kept("one"), full.calls], ["Taken back", false, [["edit", "aaaa.1"]]]);
});

test("what can't be sent is held here, and an odd answer is never trusted", () => {
  for (const text of ["/clear", "  !ls", "a".repeat(16001)]) assert.notEqual(unsendable(text), "");
  for (const text of ["", "and/or", "a".repeat(16000)]) assert.equal(unsendable(text), "");
  for (const odd of [null, {}, { ...seen(), draftKey: "" }, { ...seen(), name: "Cami" }, { ...seen(), turns: [{}] }]) assert.throws(() => talkFrom(odd));
  for (const shut of [{ status: "blocked" }, { readOnly: true }, { terminalOnly: true }, { transcript: false }, { draftKey: null }, { canSend: "yes" }])
    assert.equal(seen(shut).canSend, false, JSON.stringify(shut));
});

const about = { name: "Wren", text: "I’d like to talk about “The kettle”.\n\n" };
test("a project's start goes in the box once the Mac names the session, and is never sent by itself", () => {
  const { mail, drafts, calls } = stage();
  mail.begin(at, about);
  for (const later of [{ draftKey: null }, { transcript: false }, { readOnly: true }, { terminalOnly: true }]) mail.seen(at, seen(later));
  assert.equal(drafts.get("one"), "", "not while anything about the conversation is unsure");
  mail.seen("t8", seen({ draftKey: "two" }));
  mail.seen(at, seen());
  assert.deepEqual([drafts.get("one"), drafts.get("two"), mail.state(at).notice], [about.text, "", "The project is in the box. Change it as you like. Nothing goes until you send it."]);
  mail.write(at, "");
  mail.seen(at, seen());
  assert.deepEqual([drafts.get("one"), calls], ["", []], "it is put there once");
});

test("a project's start never replaces what is there, and never goes to somebody else", () => {
  const left = /already started a message here, so it was left alone/;
  const words = stage();
  words.mail.seen(at, seen());
  words.mail.write(at, "Mine");
  words.mail.begin(at, about);
  words.mail.seen(at, seen());
  assert.deepEqual([words.drafts.get("one"), left.test(words.mail.state(at).notice)], ["Mine", true]);

  const lost = stage();
  lost.drafts.setUnsure("one", { id: "x", text: "Perhaps sent" });
  lost.mail.begin(at, about);
  lost.mail.seen(at, seen());
  assert.deepEqual([lost.drafts.get("one"), left.test(lost.mail.state(at).notice)], ["", true]);

  const other = stage();
  other.mail.begin(at, about);
  other.mail.seen(at, seen({ name: "Lark" }));
  assert.deepEqual([other.drafts.get("one"), other.mail.state(at).notice], ["", "This is Lark now, not Wren, so nothing was put in the box."]);

  // A draft from an earlier session stays with it, and both things are said.
  const moved = stage();
  moved.mail.seen(at, seen());
  moved.mail.write(at, "Mine");
  moved.mail.begin(at, about);
  moved.mail.seen(at, seen({ draftKey: "two" }));
  assert.deepEqual([moved.drafts.get("one"), moved.drafts.get("two")], ["Mine", about.text]);
  assert.match(moved.mail.state(at).notice, /not carried over\. The project is in the box/);

  const gone = stage();
  gone.mail.begin(at, about);
  gone.mail.forgetStart(at);
  gone.mail.seen(at, seen());
  assert.equal(gone.drafts.get("one"), "", "leaving first takes it along");
});

test("reload can detect an unsaved draft even in another conversation", () => {
  const { mail, drafts } = stage(box(true));
  drafts.set("two", "do not lose");
  assert.equal(mail.unsent().memoryOnly, true);
  drafts.set("two", "");
  assert.equal(mail.unsent().memoryOnly, false);
});
