import { test } from "node:test";
import assert from "node:assert/strict";
import { questionFrom, toLookUp, keepBlocked } from "../shared/question.js";

const got = (status) => ({ code: 0, stdout: JSON.stringify({ address: "t3", status }) });

test("A blocked agent's question is read from herdr's status message, first letter capitalised", () => {
  assert.equal(questionFrom(got({ app: "claude-code", msg: "approve Bash: ls -la", state: "blocked" })), "Approve Bash: ls -la");
  assert.equal(questionFrom(got({ msg: "  Individual quota reached.  ", state: "error" })), "Individual quota reached.");
});

test("A blocked agent with no message has no question", () => {
  assert.equal(questionFrom(got({ state: "blocked" })), null);
  assert.equal(questionFrom(got({ msg: "   ", state: "blocked" })), null);
  assert.equal(questionFrom({ code: 1, stdout: "" }), null);
  assert.equal(questionFrom({ code: 0, stdout: "not json" }), null);
});

test("The question is looked up once each time an agent becomes blocked, and only for blocked agents", () => {
  const agents = [
    { address: "t1", status: "blocked", since: 100 },
    { address: "t2", status: "working", since: 100 },
    { address: "t3", status: "blocked", since: 200 },
  ];
  assert.deepEqual(toLookUp(agents, {}), ["t1", "t3"]);
  const cache = { t1: { since: 100, text: "Approve" }, t3: { since: 150, text: "Old" } };
  assert.deepEqual(toLookUp(agents, cache), ["t3"]);
});

test("Questions are forgotten once their agent is no longer blocked", () => {
  const agents = [{ address: "t1", status: "working", since: 300 }, { address: "t3", status: "blocked", since: 200 }];
  const cache = { t1: { since: 100, text: "Approve" }, t3: { since: 200, text: "Trust" }, t9: { since: 1, text: "Gone" } };
  assert.deepEqual(keepBlocked(agents, cache), { t3: { since: 200, text: "Trust" } });
});
