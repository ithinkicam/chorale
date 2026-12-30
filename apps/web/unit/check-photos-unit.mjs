// Unit checks for photoDrafts and delivery.ts photo recipient/draft/queue guards.
import assert from "node:assert/strict";
import { test } from "node:test";
import { deliveries, talkFrom } from "../src/app/talk/delivery/index.ts";
import { draftsIn } from "../src/app/talk/delivery/drafts.ts";
import { isImageId, isValidJpegDataUrl } from "../src/app/talk/photos/encode.js";
import { nameToRepeat, settle } from "../../../mobile/photos/unsure.js";
import { photoDrafts } from "../src/app/talk/photos/store.js";

const JPEG =
  "data:image/jpeg;base64," +
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]).toString("base64");
const JPEG2 =
  "data:image/jpeg;base64," +
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x47, 0xff, 0xd9]).toString("base64");

function memoryStorage() {
  const map = new Map();
  return {
    map,
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (name) => map.get(name) ?? null,
    setItem: (name, value) => map.set(name, value),
    removeItem: (name) => map.delete(name),
  };
}

const at = "t9";
const talk = (extra = {}) =>
  talkFrom({
    name: "Wren", status: "idle", transcript: true, face: null, turns: [],
    key: "k", draftKey: "one", canSend: true, canQueue: false, photos: true, queue: null, ...extra,
  });

function stage(convert = async () => JPEG) {
  const calls = [];
  const drafts = draftsIn(memoryStorage());
  const photos = photoDrafts(convert);
  const mac = {
    answer: async () => ({ landed: "started" }),
    taken: async () => ({ text: "From queue", images: [JPEG] }),
  };
  let n = 0;
  const mail = deliveries(
    {
      send: (address, message) => (calls.push(["send", address, message]), mac.answer()),
      edit: (id) => (calls.push(["edit", id]), mac.taken()),
      remove: async (id) => void calls.push(["remove", id]),
    },
    drafts,
    () => "id" + ++n,
    photos,
  );
  return { calls, drafts, photos, mac, mail };
}

const fakeFile = (name, type, size = 100) => ({ name, type, size });
const waitTick = () => new Promise((done) => setTimeout(done, 15));

test("validates JPEG data URLs and rejects invalid files or more than 3 photos", async () => {
  assert.equal(isValidJpegDataUrl(JPEG), true);
  assert.equal(isValidJpegDataUrl("data:image/png;base64,AAAA"), false);
  assert.equal(isValidJpegDataUrl("data:image/jpeg;base64,/9j/AA=="), false);

  let count = 0;
  const store = photoDrafts(async () => (++count === 1 ? JPEG : JPEG2));
  store.add("s1", [fakeFile("notes.txt", "text/plain")]);
  assert.equal(store.get("s1").error, "Only images can be attached.");

  store.add("s1", [fakeFile("huge.jpg", "image/jpeg", 21_000_000)]);
  assert.equal(store.get("s1").error, "Each photo must be 20 MB or smaller.");

  store.add("s1", [fakeFile("1.jpg", "image/jpeg"), fakeFile("2.jpg", "image/jpeg"), fakeFile("3.jpg", "image/jpeg"), fakeFile("4.jpg", "image/jpeg")]);
  assert.equal(store.get("s1").error, "You can attach up to 3 photos.");
  await waitTick();
  assert.equal(store.get("s1").images.length, 3);

  store.removeAt("s1", 0);
  assert.equal(store.get("s1").images.length, 2);
  assert.equal(store.get("s1").error, "");
});

test("photos stay scoped to their session and never leak across recipient changes", async () => {
  const { mail, calls, drafts, mac } = stage();
  mail.seen(at, talk());
  mail.attach(at, [fakeFile("a.jpg", "image/jpeg")]);
  await waitTick();
  assert.equal(mail.photos(at).images.length, 1);

  // Sending while the page disagrees about draftKey is refused.
  assert.equal(await mail.send(at, talk({ draftKey: "two" })), false);
  assert.equal(calls.length, 0);

  // Changing session keeps old photos on session "one" and gives "two" an empty tray.
  mail.seen(at, talk({ draftKey: "two" }));
  assert.match(mail.state(at).notice, /Your earlier draft was not carried over/);
  assert.equal(mail.photos(at).images.length, 0);

  // Returning to session "one" restores its photos, and photo-only send clears them on success.
  mail.seen(at, talk({ draftKey: "one" }));
  assert.equal(mail.photos(at).images.length, 1);
  mac.answer = async () => { throw Object.assign(Error("conflict"), { status: 409 }); };
  assert.equal(await mail.send(at, talk()), false);
  assert.equal(mail.photos(at).images.length, 1, "refused send keeps photos");

  mac.answer = async () => ({ landed: "started" });
  assert.equal(await mail.send(at, talk()), true);
  assert.equal(mail.photos(at).images.length, 0);
  assert.equal(drafts.get("one"), "");
  assert.deepEqual(calls.at(-1)[2].images, [JPEG]);
});

test("editing a queued photo message restores text and photos only for the same session", async () => {
  const item = { id: "aaaa.1", text: "From queue", photos: 1, sending: false, why: "" };
  const { mail, drafts, mac, calls } = stage();
  mail.seen(at, talk());
  mail.attach(at, [fakeFile("a.jpg", "image/jpeg")]);
  await waitTick();
  await mail.takeBack(at, item, true);
  assert.equal(mail.state(at).notice, "Send or clear this draft first.");
  assert.equal(calls.length, 0);

  mail.removePhoto(at, 0);
  await mail.takeBack(at, item, true);
  assert.equal(drafts.get("one"), "From queue");
  assert.deepEqual(mail.photos(at).images, [JPEG]);
  assert.deepEqual(calls, [["edit", "aaaa.1"], ["remove", "aaaa.1"]]);

  // If session changes mid-edit, nothing is moved into the new session.
  mail.removePhoto(at, 0);
  drafts.set("one", "");
  mac.taken = async () => (mail.seen(at, talk({ draftKey: "two" })), { text: "Oops", images: [JPEG] });
  assert.equal(await mail.takeBack(at, item, true), false);
  assert.equal(drafts.get("two"), "");
  assert.equal(mail.photos(at).images.length, 0);
});

test("a waiting message stays on the Mac if any of its photos can't be read back", async () => {
  const item = { id: "aaaa.1", text: "From queue", photos: 2, sending: false, why: "" };
  const { mail, drafts, mac, calls } = stage();
  mail.seen(at, talk());
  mac.taken = async () => ({ text: "From queue", images: [JPEG, "data:image/jpeg;base64,broken"] });
  assert.equal(await mail.takeBack(at, item, true), false);
  assert.deepEqual(calls, [["edit", "aaaa.1"]], "it is never removed");
  assert.deepEqual([drafts.get("one"), mail.photos(at).images.length], ["", 0]);
  assert.equal(mail.state(at).notice, "A photo couldn’t be read, so that message wasn’t moved.");
});

for (const looked of [true, false])
test(`photos go once when the phone page hears first that they arrived${looked ? "" : ", even tried again before the next look"}`, async () => {
  const { mail, drafts, mac, calls } = stage();
  const busy = (received = []) => talk({ canSend: false, canQueue: true, queue: { waiting: [], aside: [], received } });
  mail.seen(at, busy());
  mail.write(at, "With words");
  mail.attach(at, [fakeFile("a.jpg", "image/jpeg")]);
  await waitTick();
  mac.answer = async () => { throw new Error("lost"); };
  assert.equal(await mail.send(at, busy()), false);
  const { id } = calls[0][2];
  // What the phone page leaves in the shared draft.
  drafts.setUnsure("one", null);
  drafts.set("one", "");
  if (looked) {
    mail.seen(at, busy([id]));
    assert.deepEqual([mail.photos(at).images, mail.state(at).notice], [[], "Queued."]);
    return;
  }
  mac.answer = async () => ({ queued: true });
  assert.equal(await mail.send(at, busy()), true);
  assert.equal(calls[1][2].id, id, "the Mac ignores a name it already has");
  assert.equal(mail.photos(at).images.length, 0);
});

test("a photo that wasn't accepted stops being mentioned once the message has gone", async () => {
  const { mail } = stage();
  mail.seen(at, talk());
  mail.write(at, "Only words");
  mail.attach(at, [fakeFile("notes.txt", "text/plain")]);
  assert.equal(mail.photos(at).error, "Only images can be attached.");
  assert.equal(await mail.send(at, talk()), true);
  assert.equal(mail.photos(at).error, "");
});

test("a message sent to wait keeps its name only while it is the same message", () => {
  const own = { id: "A", text: "Look", images: [JPEG] }, plain = { id: "B", text: "Look" };
  const box = (text, images = [], loading = false) => ({ text, images, loading });
  const cases = [
    ["the same message", { own, shared: { ...plain, id: "A", photos: 1 } }, box("Look", [JPEG]), "A"],
    ["cleared by the other page", { own, shared: null }, box("", [JPEG]), "A"],
    ["the other page's own message is waiting", { own, shared: plain }, box("", [JPEG]), "A"],
    ["words cleared by hand", { own, shared: { ...plain, id: "A", photos: 1 } }, box("", [JPEG]), null],
    ["new words", { own, shared: null }, box("Other", [JPEG]), null],
    ["another photo", { own, shared: null }, box("Look", [JPEG2]), null],
    ["a photo still being read", { own, shared: null }, box("Look", [JPEG], true), null],
    ["words alone, from either page", { own: null, shared: plain }, box("Look"), "B"],
    ["words whose photos are on the other page", { own: null, shared: { ...plain, photos: 1 } }, box("Look"), null],
    ["words, with a photo added", { own: null, shared: plain }, box("Look", [JPEG]), null],
    ["nothing sent", { own: null, shared: null }, box("Look"), null],
  ];
  for (const [what, sent, now, name] of cases) assert.equal(nameToRepeat(sent, now), name, what);
});

test("what the Mac has leaves the box, and nothing else does", () => {
  const own = { id: "A", text: "Look", images: [JPEG] }, shared = { id: "B", text: "Look" };
  const box = (text, images = []) => ({ text, images, loading: false });
  const kept = (done) => done && [done.own, done.shared, done.text, done.left];
  const cases = [
    ["neither has arrived", { own, shared }, [], box("Look", [JPEG]), null],
    ["the other page's words arrived, the photo didn't", { own, shared }, ["B"], box("Look", [JPEG]), [false, true, "", true]],
    ["both arrived", { own, shared }, ["A", "B"], box("Look", [JPEG]), [true, true, "", false]],
    ["the photo arrived, other words are still waiting", { own, shared: { id: "B", text: "Next" } }, ["A"], box("Next", [JPEG]), null],
    ["then those arrive too", { own, shared: { id: "B", text: "Next" } }, ["A", "B"], box("Next", [JPEG]), [true, true, "", false]],
    ["it arrived, and she has written something new", { own, shared: null }, ["A"], box("New", [JPEG]), [true, false, "New", true]],
    ["words sent with photos by the other page", { own: null, shared: { ...shared, photos: 1 } }, ["B"], box("Look"), [false, true, "", false]],
  ];
  for (const [what, sent, received, now, left] of cases) assert.deepEqual(kept(settle(sent, received, now)), left, what);
});

test("clearing cancels an in-flight photo encode", async () => {
  let finish, started;
  const began = new Promise((resolve) => { started = resolve; });
  const store = photoDrafts(() => new Promise((resolve) => { finish = resolve; started(); }));
  store.add("s1", [fakeFile("slow.jpg", "image/jpeg")]);
  assert.equal(store.get("s1").loading, true);
  await began;
  store.clear("s1");
  assert.equal(store.get("s1").loading, false);
  finish(JPEG);
  await waitTick();
  assert.deepEqual(store.get("s1").images, []);
});

test("server capability photos=false blocks sending attachments", async () => {
  const { mail, calls } = stage();
  mail.seen(at, talk({ photos: false }));
  mail.attach(at, [fakeFile("a.jpg", "image/jpeg")]);
  await waitTick();
  assert.equal(await mail.send(at, talk({ photos: false })), false);
  assert.equal(calls.length, 0);
});

test("talkFrom filters transcript image IDs to 32-char lowercase hex only", () => {
  const valid = "0123456789abcdef0123456789abcdef";
  assert.equal(isImageId(valid), true);
  assert.equal(isImageId("../secret"), false);
  assert.equal(isImageId(valid.toUpperCase()), false);
  const parsed = talk({
    turns: [
      { id: "1", by: "Cami", text: "One", pictures: 3, images: [valid, "../x", "BAD"] },
      { id: "2", by: "Wren", text: "Two", pictures: 1, images: ["nope"] },
    ],
  });
  assert.deepEqual(parsed.turns[0].images, [valid]);
  assert.equal(parsed.turns[1].images, undefined);
});
