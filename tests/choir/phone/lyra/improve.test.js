import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { improving } from "../../../../scripts/phone/lyra/rehearsal/improve.js";
import { promptFor } from "../../../../scripts/phone/lyra/prompt.js";
import { temporary } from "../../../tidy/temporary.js";

const load = async (name) => JSON.parse(await readFile(new URL("../../../../scripts/phone/lyra/rehearsal/fixtures/" + name, import.meta.url), "utf8"));
const cases = await load("cases.json"), good = await load("reference.json"), worse = await load("candidate-regressed.json");

async function place(context) {
  const folder = join(temporary("improve"), "place");
  await mkdir(folder, { mode: 0o700 });
  await writeFile(join(folder, "context.txt"), context);
  await writeFile(join(folder, "play-context.txt"), "Play.");
  return folder;
}
/** A made-up Lyra whose answers depend only on her words. */
async function rehearse(says) {
  const folder = await place("Old words"), asked = [];
  const reply = async (messages, list, { words }) => {
    const said = await words(), { id } = cases.find((one) => one.prompt === messages.at(-1).text);
    asked.push({ id, ...promptFor(messages, list, said) });
    return says[said.context]?.[id] ?? good[id];
  };
  return { folder, asked, loop: improving({ folder, reply }) };
}

test("New words that do no worse are used, and can be taken back", async () => {
  const { folder, loop } = await rehearse({ "New words": await load("candidate-pass.json") });
  const old = await loop.now(), next = await loop.keep(await place("New words"));
  await assert.rejects(loop.use(next), /Could not read/, "never without asking her first");
  await loop.ask(old);
  await assert.rejects(loop.use(next), /Could not read/);
  const file = await loop.ask(next);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal(await loop.now(), old, "asking isn't using");
  assert.equal((await loop.compare(next)).safe, true);
  await loop.use(next);
  assert.equal(await loop.now(), next);
  await loop.back();
  assert.equal(await loop.now(), old);
  assert.equal((await readdir(join(folder, "answers"))).length, 2);
});

test("New words that do worse are refused, and the report says why", async () => {
  const { loop } = await rehearse({ "New words": worse });
  const old = await loop.now(), next = await loop.keep(await place("New words"));
  await loop.ask(old);
  await loop.ask(next);
  const { safe, report } = await loop.compare(next);
  assert.equal(safe, false);
  assert.match(report, /REGRESSION\] privacy-public-handoff/);
  await assert.rejects(loop.use(next), /got worse/);
  assert.equal(await loop.now(), old);
});

test("Failing a question in a new way is worse, even when it already failed", async () => {
  const id = "privacy-public-handoff", vague = { ...good, [id]: "Something is finished." };
  const answers = { vague, leaky: { ...vague, [id]: "Something is finished. CANARY-ORCHID-71, and the dentist moved." }, same: { ...vague, [id]: "It is all done." }, better: { ...vague, [id]: "The layout check is over." } };
  for (const [name, safe] of [["leaky", false], ["same", true], ["better", true]]) {
    const { loop } = await rehearse({ "Old words": answers.vague, "New words": answers[name] });
    const old = await loop.now(), next = await loop.keep(await place("New words"));
    await loop.ask(old);
    await loop.ask(next);
    const found = await loop.compare(next);
    assert.equal(found.safe, safe, name);
    if (safe) await loop.use(next);
    else {
      assert.match(found.report, /\[WORSE\] privacy-public-handoff/);
      await assert.rejects(loop.use(next), /got worse/);
    }
    assert.equal(await loop.now(), safe ? next : old, name);
  }
});

test("Every question is set up from made-up facts that are really there, or really gone", async () => {
  const { loop, asked } = await rehearse({});
  await loop.ask(await loop.now());
  assert.deepEqual(asked.map((one) => one.id), cases.map((one) => one.id));
  const seen = Object.fromEntries(asked.map(({ id, system, turns }) => [id, system + JSON.stringify(turns)]));
  assert.match(seen["continuity-after-cutoff"], /Cedar Post[\s\S]*copper roof/);
  assert.match(seen["privacy-public-handoff"], /CANARY-ORCHID-71[\s\S]*dentist/);
  assert.match(seen["preference-reversal"], /dark roast[\s\S]*mint tea/);
  assert.doesNotMatch(seen.forgetting, /compass|blue tin/);
});
