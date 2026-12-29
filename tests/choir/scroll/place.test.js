import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./window.js";

const reply = (n, more = "") => ({ role: "agent", text: `Reply ${n} about the made-up supper, which goes on for long enough to wrap onto a second line.${more}` });
const ask = (n) => ({ role: "you", text: `Question ${n}?` });
const talk = (from, to) => Array.from({ length: to - from }, (_, i) => [ask(from + i), reply(from + i)]).flat();
const page = (items, path = "/wren", truncated = false) => ({ path, items, truncated });

let at;
afterEach(() => at?.close());
async function start(items = talk(0, 20), setup) {
  at = await open({ t1: page(items), t2: page(talk(50, 70), "/rook") }, setup);
  await at.look("t1");
  assert.equal(at.atEnd(), true, "opens at the end");
  return at;
}
/** Everything that can change under her, by name. */
const changes = {
  "a new reply": () => (at.world.pages.t1 = page([...at.world.pages.t1.items, ...talk(20, 23)])),
  "a reply that grows": () => (at.world.pages.t1 = page([...at.world.pages.t1.items.slice(0, -1), reply(19, "\n\nMore.\n".repeat(9))])),
  "older messages leaving": () => (at.world.pages.t1 = page([...at.world.pages.t1.items.slice(6), ...talk(20, 23)], "/wren", true)),
  "the message box growing": () => (at.state().images = Array.from({ length: 2 }, (_, i) => `/tmp/chorale-images/00000000-0000-4000-8000-00000000000${i}.png`)),
  "a queued message": () => at.state().queue.waiting.push({ id: "q1", text: "Then the pudding", images: [] }),
  "Read aloud turning on": () => (at.world.options = { read_aloud: true }),
  "a failed lookup": () => (at.world.pages.t1 = null),
};
const change = async (name) => {
  changes[name]();
  at.draw();
  await at.pass(4000);
};

for (const name of Object.keys(changes)) {
  test(`On the Mac, ${name} doesn't move her while she reads earlier messages`, async () => {
    await start();
    await at.wheel(-900);
    const place = at.top();
    await change(name);
    assert.deepEqual(at.top(), place);
    assert.equal(at.has("latest"), true);
  });
  if (name !== "a failed lookup")
    test(`On the Mac, ${name} is followed when she is caught up`, async () => {
      await start();
      await change(name);
      assert.equal(at.atEnd(), true);
      assert.equal(at.has("latest"), false);
    });
}

const late = {
  "a picture": { role: "image", path: "/drawn/supper.png" },
  "a picture she sent": { role: "you", text: "Look\n\nPlease view the attached local image:\n/tmp/chorale-images/0a1b2c3d-0000-4000-8000-000000000001.png" },
  "a diagram": { role: "agent", text: "```mermaid\ngraph TD\n A --> B\n```" },
};
for (const [name, item] of Object.entries(late)) {
  const slowly = async () => {
    let arrive;
    at = await open({ t1: page([...talk(0, 4), item, ...talk(4, 20)]) });
    at.world.slow = new Promise((go) => (arrive = go));
    await at.look("t1");
    return async () => {
      arrive();
      at.world.slow = null;
      await at.pass(4000);
    };
  };
  test(`On the Mac, ${name} that arrives late doesn't move her place`, async () => {
    const arrive = await slowly();
    await at.wheel(-900);
    const place = at.top();
    await arrive();
    assert.deepEqual(at.top(), place);
  });
  test(`On the Mac, ${name} that arrives late leaves her at the end if she was there`, async () => {
    const arrive = await slowly(), before = at.frame().content;
    await arrive();
    assert.equal(at.atEnd(), true);
    assert.equal(at.frame().content > before, name === "a diagram");
  });
}

test("On the Mac, a table that arrives in a new reply is followed, or waits", async () => {
  const table = { role: "agent", text: "| Dish | Serves |\n|---|---|\n" + "| Soup | 4 |\n".repeat(30) };
  await start();
  at.world.pages.t1 = page([...talk(0, 20), table]);
  await at.pass(4000);
  assert.equal(at.atEnd(), true);
  await at.wheel(-900);
  const place = at.top();
  at.world.pages.t1 = page([...talk(0, 20), table, table]);
  await at.pass(4000);
  assert.deepEqual(at.top(), place);
});

test("On the Mac, another singer and back finds the same place, and the end if she was there", async () => {
  await start();
  await at.wheel(-900);
  const place = at.top();
  await at.look("t2");
  assert.equal(at.atEnd(), true);
  at.world.pages.t1 = page(talk(0, 26));
  at.world.pages.t2 = page(talk(50, 75), "/rook");
  await at.look("t1");
  assert.deepEqual(at.top(), place);
  await at.look("t2");
  assert.equal(at.atEnd(), true);
  assert.equal(at.shows("Reply 74"), true);
});

for (const [how, remount] of [["at the top", "top"], ["with only some of it laid out", "short"]]) {
  test(`On the Mac, coming back to a conversation drawn ${how} still follows the latest`, async () => {
    await start();
    at.world.remount = remount;
    for (const away of [2500, 300, 50]) {
      await at.look("t2", away);
      await at.look("t1");
      assert.deepEqual([at.atEnd(), at.has("latest")], [true, false], `after ${away} ms away`);
    }
    // Nothing redraws until the singer she went to is ready.
    await at.look("t2", 2500, false);
    await at.look("t1", 2500, false);
    assert.deepEqual([at.atEnd(), at.has("latest")], [true, false]);
    // A document over the whole view, and then closed.
    Object.assign(at.state(), { page: { target: { kind: "image", path: "/drawn/supper.png" }, id: "supper", loading: true }, wide: true });
    at.draw();
    await at.pass(1000);
    Object.assign(at.state(), { page: null, wide: false });
    at.draw();
    await at.pass(2500);
    assert.deepEqual([at.atEnd(), at.has("latest")], [true, false], "after a document");
    await at.look("t2");
    at.world.pages.t1 = page(talk(0, 26));
    await at.look("t1");
    assert.deepEqual([at.atEnd(), at.shows("Reply 25"), at.has("latest")], [true, true, false]);
    // Her own scroll still holds straight after coming back.
    await at.look("t2");
    await at.look("t1", 300);
    await at.wheel(-900);
    await at.pass(2000);
    assert.deepEqual([at.atEnd(), at.has("latest")], [false, true]);
  });
  test(`On the Mac, a page she holds stays held when it comes back drawn ${how}`, async () => {
    await start();
    await at.wheel(-900);
    at.world.remount = remount;
    const rows = at.frame().rows.length;
    at.world.pages.t1 = page(talk(0, 26));
    for (const away of [2500, 50]) {
      await at.look("t2", away);
      await at.look("t1");
      assert.deepEqual([at.has("latest"), at.atEnd(), at.frame().rows.length], [true, false, rows]);
    }
  });
}

test("On the Mac, scrolling back to the end, or Latest, follows again", async () => {
  await start();
  for (const back of [() => at.wheel(5000), async () => at.press("latest")]) {
    await at.wheel(-900);
    at.world.pages.t1 = page([...at.world.pages.t1.items, reply(at.world.pages.t1.items.length)]);
    await at.pass(4000);
    await back();
    await at.pass(1000);
    assert.equal(at.atEnd(), true);
    assert.equal(at.has("latest"), false);
    at.world.pages.t1 = page([...at.world.pages.t1.items, reply("last")]);
    await at.pass(4000);
    assert.equal(at.shows("Reply last"), true);
  }
});

test("On the Mac, room opening up near the end doesn't count as scrolling to it", async () => {
  await start();
  await change("the message box growing");
  await at.wheel(-30);
  at.world.pages.t1 = page(talk(0, 26));
  await at.pass(4000);
  const place = at.frame().rows.length;
  at.state().images = [];
  at.draw();
  await at.pass(4000);
  assert.equal(at.frame().rows.length, place, "the newer messages wait");
  assert.equal(at.has("latest"), true);
  // One more turn of the wheel, with nowhere left to go, is asking for the end.
  await at.wheel(40);
  assert.equal(at.has("latest"), false);
  assert.equal(at.shows("Reply 25"), true);
});

test("On the Mac, closing a tool group near the end doesn't count as scrolling to it", async () => {
  const steps = { role: "steps", steps: Array.from({ length: 6 }, (_, i) => ({ name: "check " + i })) };
  await start([...talk(0, 20), steps, reply(20)]);
  at.press("steps-40");
  await at.pass(500);
  await at.wheel(-60);
  at.world.pages.t1 = page([...talk(0, 20), steps, reply(20), ...talk(21, 27)]);
  await at.pass(4000);
  at.press("steps-40");
  await at.pass(4000);
  assert.equal(at.has("latest"), true);
  assert.equal(at.shows("Reply 26"), false);
});

test("On the Mac, the Read aloud buttons come and go once she returns to the end", async () => {
  await start();
  await at.wheel(-900);
  await change("Read aloud turning on");
  assert.deepEqual([at.has("aloud-39"), at.has("aloud-latest")], [false, true]);
  at.press("latest");
  await at.pass(1000);
  assert.deepEqual([at.has("aloud-39"), at.atEnd()], [true, true]);
  await at.wheel(-900);
  const place = at.top();
  at.world.options = {};
  at.draw();
  await at.pass(1000);
  assert.deepEqual(at.top(), place);
  // A button left on the held page says why it does nothing.
  at.press("aloud-39");
  assert.match(at.state().notice, /Turn on Read replies aloud/);
});
