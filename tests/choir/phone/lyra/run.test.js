import { test } from "node:test";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { lyraReply } from "../../../../scripts/phone/lyra/run.js";

const words = async () => ({ context: "secret persona", play: "secret play" });

test("everything private reaches the local singer on stdin, and nowhere else", async () => {
  let input;
  function execute(file, args, options, done) {
    assert.doesNotMatch(JSON.stringify([file, args, options]), /secret/);
    assert.equal(options.env.HF_HUB_OFFLINE, "1");
    assert.equal(options.env.COLLIDER_NO_PREFIX_CACHE, "1");
    return { stdin: new Writable({ write(bytes, _, cb) {
      input = JSON.parse(bytes);
      cb();
      done(null, " Hello!\n");
    } }) };
  }
  assert.equal(await lyraReply([{ role: "user", text: "secret hello" }], ["secret thing"], { words, execute }), "Hello!");
  assert.deepEqual(input.turns, [{ role: "user", content: "secret hello" }]);
  assert.match(input.system, /^secret persona\n/);
  assert.match(input.system, /secret thing/);
});

test("empty replies and runtime errors never expose private output", async () => {
  for (const fault of [new Error("secret"), null])
    await assert.rejects(lyraReply([{ role: "user", text: "Hello" }], [], { words, execute: (_file, _args, _options, done) => {
      done(fault, fault ? "partial" : " ");
      return {};
    } }), { message: "Local singer unavailable" });
});
