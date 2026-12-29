import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./window.js";

// Coming back to a reply taller than the window, among every kind of row.
const long = (lines) => ({ role: "agent", text: Array.from({ length: lines }, (_, i) => `Step ${i + 1} of the made-up recipe.`).join("\n") });
const note = (words) => ({ role: "note", from: "w1 pantry", text: words });
const talk = Array.from({ length: 6 }, (_, i) => [{ role: "you", text: `Question ${i}?` }, { role: "agent", text: `Answer ${i}.` }]).flat();
const rows = [
  ...talk,
  { role: "steps", steps: [{ name: "check the pantry" }, { name: "check the oven" }] },
  note("The flour is in."),
  note("So are the eggs."),
  long(90),
];
const page = (items) => ({ path: "/wren", truncated: true, items });

let at;
afterEach(() => at?.close());
async function start() {
  at = await open({ t1: page(rows), t2: { path: "/rook", items: talk } });
  await at.look("t1");
  return at;
}
/** The place the composer asks to reveal, as it asks. */
function asked() {
  const requests = [];
  const { scroll } = at.state(), reveal = scroll.scroll_to_item;
  scroll.scroll_to_item = (i) => (requests.push(i), reveal(i));
  return requests;
}
/** Every position the page passes through over a few seconds of looks and redraws. */
async function positions(ms = 3000) {
  const seen = new Set();
  for (let t = 0; t < ms; t += 200) {
    at.draw();
    await at.pass(200);
    seen.add(at.frame().y);
  }
  return [...seen];
}
const away = async (items) => {
  await at.look("t2");
  at.world.pages.t1 = page(items);
  await at.look("t1");
};
const atRest = async () => {
  assert.equal((await positions()).length, 1, "the page holds still");
  assert.deepEqual([at.atEnd(), at.has("latest")], [true, false]);
};

test("On the Mac, the end it aims at is the marker after the last row, not the long reply", async () => {
  await start();
  assert.ok(at.frame().rows.at(-2).height > at.room(), "the reply is taller than the window");
  at.press("steps-12");
  const stopped = { role: "stop", at: Date.UTC(2026, 0, 5, 18), when: null, until: null };
  const requests = asked();
  await away([...rows, note("Supper at six."), long(120), stopped]);
  const drawn = at.frame().rows;
  assert.equal(requests.at(-1), drawn.length - 1);
  assert.equal(drawn.at(-1).height, 1);
  // The banner is one row above the messages, and every message is one row.
  assert.equal(drawn.length, rows.length + 3 + 2);
  await atRest();
});

for (const [how, remount] of [["where it was", null], ["at the top", "top"], ["partly laid out", "short"]]) {
  test(`On the Mac, a long reply that arrives while she is away is followed, drawn ${how}`, async () => {
    await start();
    at.world.remount = remount;
    await away([...rows, long(120)]);
    await atRest();
    assert.equal(at.shows("Step 120"), true);
  });
}

test("On the Mac, reading partway into a long reply finds the same line on coming back", async () => {
  await start();
  await at.wheel(-700);
  const place = at.top(), y = at.frame().y;
  assert.ok(place[1] < -at.room() / 2, "well inside the reply");
  await away([...rows, note("Supper at six."), long(120)]);
  assert.deepEqual(await positions(), [y]);
  assert.deepEqual(at.top(), place);
  assert.equal(at.has("latest"), true);
  at.press("latest");
  await at.pass(1000);
  await atRest();
  assert.equal(at.shows("Step 120"), true);
});

test("On the Mac, a draft that grows and shrinks under a long reply doesn't set the page rocking", async () => {
  await start();
  const room = at.room();
  at.state().queue.waiting.push({ id: "q1", text: "Then the pudding", images: [] });
  await atRest();
  assert.ok(at.room() < room);
  at.state().queue.waiting.length = 0;
  await atRest();
  assert.equal(at.room(), room);
});
