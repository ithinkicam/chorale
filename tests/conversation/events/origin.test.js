import { test } from "node:test";
import assert from "node:assert/strict";
import { parseConversation } from "../../../shared/conversation/conversation.js";
import { nameItems } from "../../../shared/conversation/origin.js";
import { parseCodex } from "../../../shared/choir/codex.js";
import { parseAgyConversation } from "../../../shared/antigravity.js";
import { readNotes } from "../../../shared/choir/notes.js";

const time = (i) => new Date(Date.UTC(2026, 0, 5, 18) + i * 1000).toISOString();
const request = (text) => `<USER_REQUEST>\n${text}\n</USER_REQUEST>`;
const formats = {
  "Claude Code": [parseConversation, (i, you, text) => ({
    type: you ? "user" : "assistant", uuid: "u" + i, timestamp: time(i), ...(you ? { origin: { kind: "human" } } : {}),
    message: { content: [{ type: "text", text }] },
  })],
  Codex: [parseCodex, (i, you, text) => ({ timestamp: time(i), type: "event_msg", payload: { type: you ? "user_message" : "agent_message", message: text } })],
  Antigravity: [parseAgyConversation, (i, you, text) => ({ step_index: i, created_at: time(i), type: you ? "USER_INPUT" : "PLANNER_RESPONSE", content: you ? request(text) : text })],
};

for (const [harness, [parse, entry]] of Object.entries(formats))
  test(`Alike messages from ${harness} each keep one name of their own as the talk goes on`, () => {
    const lines = Array.from({ length: 24 }, (_, i) => JSON.stringify(entry(i, i % 2 === 0, i % 2 ? "Done." : "yes")));
    const read = (from, to) => parse(lines.slice(from, to).join("\n"), { readNotes, name: nameItems }).items;
    const all = read(0, 24);
    assert.equal(all.length, 24);
    assert.equal(new Set(all.map(({ id }) => id)).size, 24);
    assert.deepEqual(read(6, 20), all.slice(6, 20));

    // A reply that goes on in a later record is still the same message.
    const grown = parse([...lines, JSON.stringify(entry(24, false, "And the forks."))].join("\n"), { readNotes, name: nameItems }).items;
    assert.equal(grown.at(-1).text, "Done.\n\nAnd the forks.");
    assert.deepEqual(grown.map(({ id }) => id), all.map(({ id }) => id));

    const [one, two] = parse(JSON.stringify(entry(0, true, '<hc from="t7">Soup.</hc>\nThank you')), { readNotes, name: nameItems }).items;
    assert.notEqual(one.id, two.id);
    assert.equal(parse(lines.join("\n"), { readNotes }).items.some(({ id }) => id), false, "only the phone asks for names");
  });
