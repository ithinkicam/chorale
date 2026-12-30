import assert from "node:assert/strict";
import { test } from "node:test";
import { deliveries, talkFrom } from "../src/app/talk/delivery/index.ts";
import { draftsIn } from "../src/app/talk/delivery/drafts.ts";
import { answerErrorNotice, lastingChoice, outcomeNotice, reasonText, requestFrom, stopFrom } from "../src/app/talk/approvals/model.js";

const reqId = "a".repeat(32);
const nextId = "b".repeat(32);
const request = (overrides = {}) => ({
  id: reqId,
  heading: "Invented permission",
  text: "Run made-up check?",
  cut: false,
  choices: ["Yes", "Yes, and always allow", "No"],
  answered: false,
  ...overrides,
});

function talk(overrides = {}) {
  return talkFrom({
    name: "Wren",
    status: "blocked",
    transcript: true,
    face: null,
    turns: [{ id: "1", by: "Wren", text: "Waiting." }],
    key: "k1",
    draftKey: "s1",
    canSend: false,
    canQueue: false,
    readOnly: false,
    terminalOnly: false,
    stopped: false,
    photos: false,
    queue: { waiting: [], aside: [], received: [], note: "", problem: "", landed: {} },
    request: request(),
    ...overrides,
  });
}

function makeHarness(overrides = {}) {
  const store = new Map();
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => void store.set(k, v),
    removeItem: (k) => void store.delete(k),
    key: (i) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  let count = 0;
  const calls = { send: [], answer: [] };
  const mac = {
    read: async () => talk(),
    send: async (_addr, msg) => {
      calls.send.push(msg);
      return overrides.send ? overrides.send(msg) : { landed: "started" };
    },
    answer: async (_addr, msg) => {
      calls.answer.push(msg);
      return overrides.answer ? overrides.answer(msg) : { outcome: "moved" };
    },
    edit: async () => ({ text: "", images: [] }),
    remove: async () => ({}),
  };
  const drafts = draftsIn(storage);
  const mail = deliveries(mac, drafts, () => `id-${++count}`);
  return { mail, drafts, calls };
}

test("requestFrom, stopFrom, lastingChoice and notices follow phone semantics", () => {
  assert.deepEqual(requestFrom({ ...request(), extra: 1 }), request());
  assert.equal(requestFrom({ ...request(), id: "short" }), null);
  assert.equal(requestFrom({ ...request(), choices: [""] }), null);
  assert.deepEqual(requestFrom(request({ choices: [], answered: true })), request({ choices: [], answered: true }));
  assert.deepEqual(stopFrom({ until: null }), { until: null });
  assert.deepEqual(stopFrom({ until: 12345 }), { until: 12345 });
  assert.equal(stopFrom({ until: NaN }), null);
  assert.equal(stopFrom({ until: "later" }), null);

  assert.equal(lastingChoice("Yes"), false);
  assert.equal(lastingChoice("Allow once"), false);
  assert.equal(lastingChoice("Yes, allow this time"), false);
  assert.equal(lastingChoice("Yes, and always allow"), true);
  assert.equal(lastingChoice("Allow for this project"), true);
  assert.equal(lastingChoice("Yes, allow all commands from now on"), true);
  assert.equal(lastingChoice("No, and tell Wren what to do differently"), false);
  assert.deepEqual(requestFrom(request({ choices: [], reason: "question" })).reason, "question");
  assert.equal(requestFrom(request({ choices: [], reason: "bogus" })).reason, undefined);
  assert.match(reasonText("question"), /question prompt/i);
  assert.match(reasonText("auth"), /sign-in prompt/i);
  assert.match(reasonText("partial-list"), /off the screen/i);
  assert.match(reasonText("unknown"), /Answer this one in Terminal/);
  assert.match(outcomeNotice("moved", "Yes", "Wren"), /moved on/);
  assert.match(outcomeNotice("next", "Yes", "Wren"), /another request/);
  assert.match(outcomeNotice("waiting", "Yes", "Wren"), /still waiting/);
  assert.match(outcomeNotice("spent", "Yes", "Wren"), /already has an answer/);
  assert.match(outcomeNotice("weird", "Yes", "Wren"), /can’t tell what happened/);
  assert.match(answerErrorNotice({ status: 409 }), /Nothing was pressed/);
  assert.match(answerErrorNotice({ status: 403 }), /Not answered \(403\)/);
  assert.match(answerErrorNotice(Error("down")), /Can’t confirm the answer/);
});

test("talkFrom gates request and canSendAnyway on open session, blocked, and stopped", async () => {
  // Read-only (Antigravity) and no-transcript (folder trust) local agents keep their approval request; remote terminalOnly never does.
  assert.equal(talk({ readOnly: true }).request?.id, reqId);
  assert.equal(talk({ readOnly: true }).canSend, false);
  assert.equal(talk({ transcript: false, draftKey: null }).request?.id, reqId);
  assert.equal(talk({ terminalOnly: true }).request, null);
  assert.equal(talk({ stopped: true }).request, null);
  assert.equal(talk({ status: "idle" }).request, null);
  assert.equal(talk({ status: "error", stop: { until: null }, canSendAnyway: true }).canSendAnyway, true);
  assert.equal(talk({ status: "error", stopped: false, canSendAnyway: true }).canSendAnyway, false);
  assert.equal(talk({ status: "error", stop: { until: null }, canSendAnyway: true, readOnly: true }).canSendAnyway, false);
  assert.equal(talk({ status: "blocked", stop: { until: null }, canSendAnyway: true }).canSendAnyway, false);

  // answer() succeeds on read-only and no-transcript local agents, and still refuses remote terminalOnly.
  const { mail, calls } = makeHarness();
  const readOnlyTalk = talk({ readOnly: true });
  mail.seen("t9", readOnlyTalk);
  assert.equal(await mail.answer("t9", readOnlyTalk, reqId, 0), true);
  const noTranscript = talk({ transcript: false, draftKey: null, request: request({ id: nextId }) });
  mail.seen("t10", noTranscript);
  assert.equal(await mail.answer("t10", noTranscript, nextId, 0), true);
  const remoteTalk = talk({ terminalOnly: true });
  assert.equal(await mail.answer("t11", remoteTalk, reqId, 0), false);
  assert.equal(calls.answer.length, 2);

  // An old answer notice clears on the next pause so it never sits beside a new unanswered request.
  const lost = makeHarness({ answer: async () => { throw Error("down"); } });
  lost.mail.seen("t9", readOnlyTalk);
  assert.equal(await lost.mail.answer("t9", readOnlyTalk, reqId, 0), false);
  assert.match(lost.mail.state("t9").notice, /Can’t confirm the answer/);
  lost.mail.seen("t9", talk({ readOnly: true, status: "working", request: null }));
  lost.mail.seen("t9", talk({ readOnly: true, status: "blocked", request: request({ id: nextId }) }));
  assert.equal(lost.mail.state("t9").notice, "");

  // When a no-transcript singer starts a session before the answer reply lands, it is not marked as an earlier session.
  let resolveTrust;
  const starting = makeHarness({ answer: () => new Promise((done) => (resolveTrust = done)) });
  starting.mail.seen("t10", noTranscript);
  const answering = starting.mail.answer("t10", noTranscript, nextId, 0);
  starting.mail.seen("t10", talk({ transcript: true, draftKey: "s2", status: "blocked", request: request({ id: nextId }) }));
  resolveTrust({ outcome: "moved" });
  assert.equal(await answering, true);
  assert.doesNotMatch(starting.mail.state("t10").notice, /Earlier session:/);
  assert.equal(starting.mail.state("t10").settling, nextId);
});

test("answer posts once, settles until fresh poll, preserves draft, and shares busy lock", async () => {
  let resolveAnswer;
  const { mail, drafts, calls } = makeHarness({
    answer: () => new Promise((done) => (resolveAnswer = done)),
  });
  const current = talk();
  mail.seen("t9", current);
  mail.write("t9", "Keep this draft.");

  const first = mail.answer("t9", current, reqId, 0);
  assert.equal(mail.state("t9").busy, true);
  assert.equal(await mail.answer("t9", current, reqId, 1), false, "second tap refused while busy");
  assert.equal(await mail.send("t9", current, false), false, "send refused while answering");
  assert.equal(calls.answer.length, 1);
  assert.deepEqual(calls.answer[0], { key: "k1", id: "id-1", answer: { request: reqId, choice: 0 } });

  resolveAnswer({ outcome: "moved" });
  assert.equal(await first, true);
  assert.equal(mail.state("t9").settling, reqId);
  assert.equal(drafts.get("s1"), "Keep this draft.");
  assert.match(mail.state("t9").notice, /moved on/);

  // Same unanswered request keeps settling set; answered or new request or non-blocked clears it.
  mail.seen("t9", current);
  assert.equal(mail.state("t9").settling, reqId);
  mail.seen("t9", talk({ request: request({ answered: true, choices: [] }) }));
  assert.equal(mail.state("t9").settling, null);

  mail.seen("t9", talk({ request: request({ id: nextId }) }));
  assert.equal(mail.state("t9").settling, null);

  // An action notice from answer() survives a status check, while a stale notice like "Removed." clears when blocked arrives.
  assert.equal(mail.state("t9").notice, "Answered “Yes”. Wren has moved on.");
  mail.write("t9", "Still here.");
  await mail.takeBack("t9", { id: "q1", text: "old", photos: 0, sending: false, why: "" }, false);
  assert.equal(mail.state("t9").notice, "Removed.");
  mail.seen("t9", talk({ status: "idle", request: null }));
  mail.seen("t9", talk({ status: "blocked", request: null }));
  assert.equal(mail.state("t9").notice, "");
});

test("answer rejects stale requestId, answered request, and errors keep draft without retry", async () => {
  const { mail, drafts, calls } = makeHarness({
    answer: async () => {
      throw Object.assign(Error("changed"), { status: 409 });
    },
  });
  const current = talk();
  mail.seen("t9", current);
  mail.write("t9", "Draft stays.");
  assert.equal(await mail.answer("t9", current, nextId, 0), false);
  assert.equal(await mail.answer("t9", talk({ request: request({ answered: true, choices: [] }) }), reqId, 0), false);
  assert.equal(calls.answer.length, 0);

  assert.equal(await mail.answer("t9", current, reqId, 0), false);
  assert.equal(calls.answer.length, 1);
  assert.equal(drafts.get("s1"), "Draft stays.");
  assert.match(mail.state("t9").notice, /Nothing was pressed/);
});

test("Send anyway sends anyway:true without queueing, clears draft on ok, keeps draft on error", async () => {
  let fail = false;
  const { mail, drafts, calls } = makeHarness({
    send: async () => {
      if (fail) throw Error("lost");
      return { landed: "started" };
    },
  });
  const stoppedTalk = talk({
    status: "error",
    request: null,
    stopped: true,
    stop: { until: Date.now() + 60000 },
    canSend: false,
    canQueue: false,
    canSendAnyway: true,
  });
  mail.seen("t9", stoppedTalk);
  mail.write("t9", "Try after reset?");
  assert.equal(await mail.send("t9", stoppedTalk, false), false, "plain send blocked during stop");
  fail = true;
  assert.equal(await mail.send("t9", stoppedTalk, true), false);
  assert.equal(calls.send.length, 1);
  assert.equal(calls.send[0].anyway, true);
  assert.equal(calls.send[0].queue, undefined);
  assert.equal(drafts.get("s1"), "Try after reset?");
  assert.match(mail.state("t9").notice, /Send not confirmed/);

  fail = false;
  assert.equal(await mail.send("t9", stoppedTalk, true), true);
  assert.equal(drafts.get("s1"), "");
  assert.equal(calls.send.length, 2);
});

test("failed ordinary send, failed queued send, and session change with draft survive a pause", async () => {
  let failSend = true;
  const { mail, drafts } = makeHarness({
    send: async () => {
      if (failSend) throw Error("lost");
      return { landed: "started" };
    },
  });
  const idle = talk({ status: "idle", request: null, canSend: true, canQueue: false });
  const paused = talk({ status: "blocked", request: null, canSend: false, canQueue: false });
  mail.seen("t9", idle);
  mail.write("t9", "Ordinary draft.");

  assert.equal(await mail.send("t9", idle, false), false);
  assert.match(mail.state("t9").notice, /Send not confirmed/);
  mail.seen("t9", paused);
  assert.match(mail.state("t9").notice, /Send not confirmed/, "lost ordinary send warning survives pause");
  mail.seen("t9", idle);
  assert.match(mail.state("t9").notice, /Send not confirmed/, "warning remains when singer returns to idle");

  // Failed queued send also survives pause.
  const queueing = talk({ status: "working", request: null, canSend: false, canQueue: true });
  mail.seen("t9", queueing);
  assert.equal(await mail.send("t9", queueing, false), false);
  assert.match(mail.state("t9").notice, /Not confirmed/);
  mail.seen("t9", paused);
  assert.match(mail.state("t9").notice, /Not confirmed/, "lost queued send warning survives pause");

  // A successful send ("Sent.") still clears on pause.
  failSend = false;
  mail.seen("t9", idle);
  assert.equal(await mail.send("t9", idle, false), true);
  assert.match(mail.state("t9").notice, /Sent/);
  mail.seen("t9", paused);
  assert.equal(mail.state("t9").notice, "", "Sent. still clears on pause");

  // Session change with a draft keeps its warning across a pause.
  mail.write("t9", "Left behind.");
  mail.seen("t9", talk({ draftKey: "s2", status: "idle", request: null }));
  assert.match(mail.state("t9").notice, /not carried over/);
  mail.seen("t9", talk({ draftKey: "s2", status: "blocked", request: null }));
  assert.match(mail.state("t9").notice, /not carried over/, "session-change draft warning survives pause");
  assert.equal(drafts.get("s1"), "Left behind.");
});
