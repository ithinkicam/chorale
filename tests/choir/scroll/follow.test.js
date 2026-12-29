import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hold,
  observe,
  resume,
  returned,
  updateHistory,
} from "../../../native/composer/follow.js";

function fixture() {
  const frame = { y: 0, height: 0, content: 0, requests: [] };
  const state = {
    expanded: new Set(),
    scroll: {
      viewport_size: () => ({ height: frame.height }),
      content_size: () => ({ height: frame.content }),
      offset: () => ({ y: frame.y }),
      scroll_to_item: (i) => frame.requests.push(i),
    },
  };
  updateHistory(state, { items: [{}], path: "one", truncated: true });
  frame.requests.length = 0;
  return { state, frame };
}
test("Follow waits for layout and reveals the end of a tall message after reflow", () => {
  const { state, frame } = fixture();
  assert.equal(observe(state), false);
  Object.assign(frame, { height: 400, content: 1700 });
  observe(state);
  frame.y = 1300;
  assert.equal(observe(state), false);
  frame.content += 250;
  observe(state);
  assert.deepEqual(frame.requests, [2, 2]);
});
test("Reading older messages holds the visible window as new entries arrive", () => {
  const { state, frame } = fixture();
  Object.assign(frame, { height: 400, content: 1700, y: 1300 });
  observe(state);
  const original = state.history;
  frame.y = 600;
  updateHistory(state, { path: "one", items: [{}, {}], truncated: true });
  assert.equal(state.reading, original);
  assert.equal(observe(state), false);
  assert.deepEqual(frame.requests, []);
  frame.y = 1300;
  observe(state);
  assert.equal(state.reading, null);
  frame.content = 2000;
  observe(state);
  assert.deepEqual(frame.requests, [3, 3]);
});
test("Latest resumes immediately and changing transcripts drops a held page", () => {
  const { state, frame } = fixture();
  Object.assign(frame, { height: 400, content: 900, y: 500 });
  observe(state);
  frame.y = 50;
  observe(state);
  resume(state);
  observe(state);
  assert.deepEqual(frame.requests, [2, 2]);
  frame.y = 500;
  observe(state);
  frame.y = 0;
  observe(state);
  state.expanded.add(1);
  updateHistory(state, { path: "two", items: [{}], truncated: false });
  assert.equal(state.reading, null);
  assert.equal(state.expanded.size, 0);
  observe(state);
  assert.deepEqual(frame.requests, [2, 2, 1, 1]);
});
test("An upward gesture pauses before the next layout reports the scroll", () => {
  const { state, frame } = fixture();
  const first = state.history;
  assert.equal(hold(state, -40), false);
  assert.equal(hold(state, 40), true);
  updateHistory(state, { path: "one", items: [{}, {}], truncated: true });
  assert.equal(state.reading, first);
  Object.assign(frame, { height: 400, content: 900, y: 500 });
  observe(state);
  assert.equal(state.reading, first);
  frame.y = 200;
  observe(state);
  assert.equal(state.reading, first);
  frame.y = 500;
  observe(state);
  assert.equal(state.reading, null);
});

const composer = (text = "for the old one") => ({
  box: { text, value() { return this.text; } },
  images: [],
});
const load = () => import("../../../native/composer/follow.js");
const changed = "New conversation · check draft";
const unclear = "Conversation unclear · check draft";

test("The first Send after the conversation changes is held, the next goes through", async () => {
  const { seen, holdSend } = await load();
  const state = composer();
  seen(state, { path: "a" });
  assert.equal(holdSend(state, { path: "a" }), "");
  assert.equal(holdSend(state, { path: "b" }), changed);
  assert.equal(holdSend(state, { path: "b" }), "");
});

test("A poll that lands just before Send still holds it", async () => {
  const { seen, holdSend } = await load();
  const state = composer();
  seen(state, { path: "a" });
  seen(state, { path: "b" });
  assert.equal(state.hold, changed);
  state.box.text += " and more";
  seen(state, { path: "b" });
  assert.equal(holdSend(state, { path: "b" }), changed);
  assert.equal(state.box.text, "for the old one and more");
  assert.equal(holdSend(state, { path: "b" }), "");
});

test("An image is part of the draft, and an empty draft needs no hold", async () => {
  const { seen, holdSend } = await load();
  const state = composer(" ");
  seen(state, { path: "a" });
  seen(state, { path: "b" });
  state.box.text = "written for b";
  assert.equal(holdSend(state, { path: "b" }), "");
  state.box.text = "";
  state.images = ["/tmp/a.png"];
  assert.equal(holdSend(state, { path: "c" }), changed);
});

test("A failed lookup for a known conversation refuses once", async () => {
  const { seen, holdSend } = await load();
  const state = composer();
  seen(state, { path: "a" });
  seen(state, null);
  assert.equal(holdSend(state, null), unclear);
  // A poll in between must not arm it again.
  seen(state, { path: "a" });
  assert.equal(holdSend(state, null), "");
  assert.equal(holdSend(state, null), unclear);
  assert.equal(holdSend(state, { path: "a" }), "");
  assert.equal(holdSend(state, { path: null }), unclear);
});

test("A change found once the lookup works again is still held", async () => {
  const { seen, holdSend } = await load();
  const state = composer();
  seen(state, { path: "a" });
  assert.equal(holdSend(state, null), unclear);
  assert.equal(holdSend(state, { path: "b" }), changed);
  assert.equal(holdSend(state, { path: "b" }), "");
});

test("An agent with no known conversation sends as before", async () => {
  const { seen, holdSend } = await load();
  const state = composer();
  seen(state, null);
  assert.equal(holdSend(state, null), "");
  assert.equal(holdSend(state, { path: "a" }), "");
});

const reader = () => {
  const { state, frame } = fixture();
  Object.assign(frame, { height: 400, content: 1700, y: 1300 });
  observe(state);
  return { state, frame };
};

test("A lookup that fails for a moment doesn't cost the reader their place", () => {
  const { state, frame } = reader();
  const page = state.history;
  hold(state, 40);
  frame.y = 600;
  observe(state);
  state.expanded.add(0);
  updateHistory(state, null);
  assert.equal(state.reading, page);
  observe(state);
  const next = { path: "one", items: [{}, {}], truncated: true };
  updateHistory(state, next);
  assert.equal(state.reading, page);
  assert.equal(state.history, next);
  assert.equal(state.expanded.size, 1);
  assert.deepEqual(frame.requests, []);
});

test("A different conversation after a failed lookup is shown at its end", () => {
  const { state, frame } = reader();
  hold(state, 40);
  frame.y = 600;
  updateHistory(state, null);
  updateHistory(state, { path: "two", items: [{}], truncated: false });
  assert.equal(state.reading, null);
  assert.deepEqual(frame.requests, [1]);
});

test("Latest works while the conversation can't be looked up", () => {
  const { state, frame } = reader();
  hold(state, 40);
  frame.y = 600;
  updateHistory(state, null);
  frame.y = 1300;
  observe(state);
  observe(state);
  assert.equal(state.reading, null);
});

test("Shorter content pulls the page up without that counting as a scroll", () => {
  const { state, frame } = reader();
  updateHistory(state, { path: "one", items: [{}, {}], truncated: true });
  // A long message left the window, and the end of the new one isn't shown yet.
  Object.assign(frame, { content: 1200, y: 700 });
  observe(state);
  assert.equal(state.reading, null);
  assert.deepEqual(frame.requests, [3, 3]);
  frame.y = 800;
  observe(state);
  // The draft growing takes room from the page, too.
  Object.assign(frame, { height: 300, y: 790 });
  observe(state);
  assert.equal(state.reading, null);
  frame.y = 900;
  observe(state);
  frame.y = 850;
  observe(state);
  assert.equal(state.reading, state.history);
});

const ticks = (state, n = 1) => {
  for (let i = 0; i < n; i++) observe(state);
};

test("Coming back follows the end, however late or often the page jumps", () => {
  const { state, frame } = reader();
  returned(state);
  // The first look still sees the position from before the page was drawn.
  ticks(state);
  frame.y = 0;
  ticks(state);
  assert.equal(state.reading, null);
  Object.assign(frame, { content: 300, y: 0 });
  ticks(state, 2);
  Object.assign(frame, { content: 1700, y: 0 });
  ticks(state);
  frame.y = 1300;
  ticks(state);
  frame.y = 400;
  ticks(state);
  assert.equal(state.reading, null);
  frame.y = 1300;
  ticks(state, 4);
  // Settled, so moving up by the scrollbar is hers again.
  frame.y = 900;
  ticks(state);
  assert.equal(state.reading, state.history);
});

test("A handle that loses its size and position isn't a scroll", () => {
  const { state, frame } = reader();
  Object.assign(frame, { height: 0, content: 0, y: 0 });
  ticks(state, 3);
  Object.assign(frame, { height: 400, content: 1700, y: 0 });
  ticks(state);
  assert.equal(state.reading, null);
  assert.equal(frame.requests.at(-1), 2);
});

test("A held page stays held while it is laid out again, short or reflowed", () => {
  const { state, frame } = reader();
  hold(state, 40);
  frame.y = 600;
  ticks(state, 2);
  const page = state.reading;
  frame.requests.length = 0;
  returned(state);
  ticks(state);
  Object.assign(frame, { content: 300, y: 0 });
  ticks(state);
  assert.equal(state.reading, page);
  Object.assign(frame, { height: 500, content: 2100, y: 740 });
  ticks(state, 5);
  assert.equal(state.reading, page);
  assert.deepEqual(frame.requests, []);
  frame.y = 1600;
  ticks(state);
  assert.equal(state.reading, null);
});

test("A wheel right after coming back holds, and an end that is never reached lets go in time", () => {
  const { state, frame } = reader();
  returned(state);
  hold(state, 40);
  ticks(state);
  frame.y = 1100;
  ticks(state, 5);
  assert.equal(state.reading, state.history);
  resume(state);
  returned(state);
  frame.y = 1200;
  ticks(state, 40);
  frame.y = 700;
  ticks(state);
  assert.equal(state.reading, state.history);
});

test("Room that opened up while she was away doesn't end her hold", () => {
  const { state, frame } = reader();
  hold(state, 40);
  frame.y = 1200;
  ticks(state, 2);
  const page = state.reading;
  updateHistory(state, { path: "one", items: [{}, {}], truncated: true });
  returned(state);
  ticks(state);
  Object.assign(frame, { height: 600, y: 1100 });
  ticks(state, 8);
  assert.equal(state.reading, page);
  assert.equal(hold(state, -40), true);
  assert.equal(state.reading, null);
});
