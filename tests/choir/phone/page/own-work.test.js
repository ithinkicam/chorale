// Opening a note that no project offers, because its singer wrote it and linked it. Everyone and everything is made up.
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { test } from "node:test";
import { agentSource } from "../../../../scripts/phone-source.js";
import { grantGate } from "../../../../scripts/phone/grant.js";
import { linksApi } from "../../../../scripts/phone/answers/links/api.js";
import { linkCollector } from "../../../../scripts/phone/answers/links/collect.js";
import { inPrivateFolder } from "../../../../shared/choir/room/left.js";
import { heredocs } from "../../../../shared/choir/room/records/links/heredoc.js";
import { noteAt } from "../../../../shared/choir/room/records/links/proof.js";
import { linkStore } from "../../../../shared/choir/room/records/links/store.js";
import { writesOf } from "../../../../shared/choir/room/records/links/writes.js";
import { temporary } from "../../../tidy/temporary.js";

const host = "mac.example", words = "# Nest plan\n\nLine it with wool, then moss, then \"feathers\".\n";
const headers = { host, "tailscale-user-login": "owner", "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": [{ access: true }] }) };
const said = (content) => JSON.stringify({ type: "assistant", uuid: "00000001-1111-4111-8111-111111111111", timestamp: "2026-12-28T12:00:01.000Z", message: { content } });
let calls = 0;
const call = (name, input) => ({ type: "tool_use", id: "call-" + calls++, name, input });
const answer = ({ id }, more) => JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok", ...more }] } });
const heredoc = (path, text = words) => call("Bash", { command: `cat > "${path}" <<'E'\n${text}E` });

/** Wren, who has a real transcript, with the collector and the page's addresses over it. `calls` is given the note's path. */
async function wren(t, calls, { link = (path) => path, text = words, name = "plan.md", app = "claude-code", rows, answered = {}, read = async () => "null" } = {}) {
  const work = realpathSync(mkdtempSync(join(temporary("own-"), "a-"))), path = join(work, name), transcript = join(work, "a.jsonl"), root = join(temporary("links-"), "records");
  writeFileSync(path, text);
  const world = { hidden: false, work, path, root };
  const store = linkStore({ root, closed: async (_, where) => world.hidden || inPrivateFolder(where) });
  world.write = (...parts) => writeFileSync(transcript, (rows?.(path) ?? parts.flatMap((part) => (part.type === "tool_use" && answered ? [said([part]), answer(part, answered)] : [said([part])]))).join("\n") + "\n");
  world.write(...calls(path, work), { type: "text", text: `It's in [the plan](<${link(path, work)}>).` });
  const run = async () => ({ code: 0, stdout: "full\n" + readFileSync(transcript, "utf8") });
  const source = agentSource({ address: "t1", name: "Wren", app, how: app === "claude-code" ? "claude" : "open", created: 1, pid: 2, session: "s", path: transcript, cwd: work, run });
  let turn = 0;
  world.stop = async () => {
    turn++;
    await linkCollector({
      resting: async () => [{ address: "t1", name: "Wren", app, status: "idle", turn }],
      open: async () => ({ keeping: () => ({ session: "s", folders: [work] }), wrote: source.wrote, writes: source.writes }),
      store, ours: [host], isPrivate: async () => false, isClosed: inPrivateFolder, warn: (line) => assert.fail(line),
    })();
  };
  await world.stop();
  const api = linksApi({ host, login: "owner", granted: grantGate("1", { host, login: "owner" }), store, isPrivate: inPrivateFolder, read, draw: async () => null });
  const server = createServer(api).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  world.id = (await store.find()).find(({ words }) => words === "the plan")?.id;
  world.ask = (id = world.id) => new Promise((resolve, reject) =>
    request({ port: server.address().port, host: "127.0.0.1", path: "/chorale/api/links/text?id=" + id, headers }, (res) => {
      let body = "";
      res.on("data", (part) => (body += part)).on("end", () => resolve(body ? JSON.parse(body).text : res.statusCode));
    }).on("error", reject).end());
  return Object.assign(world, { store });
}

test("A note opens when its singer wrote exactly that file", async (t) => {
  for (const calls of [
    (path) => [call("Write", { file_path: path, content: words })],
    (path) => [heredoc(path)],
    (_, work) => [call("Bash", { command: `mkdir -p x && cd "${work}" && cat > plan.md <<'E'\n${words}E\necho 'done'` })],
    (_, work) => [call("Bash", { command: `W=${work}\ngit log # it's fine\ncat <<"END" > "$W/plan.md"\n${words}END` })],
    (path) => [call("Bash", { command: `cat > other.md <<'E'\nAn "odd' one\nE\ncat > ${path} <<E\n${words}E` })],
  ]) assert.equal(await (await wren(t, calls)).ask(), words);
  // Trouble in the project reader is no trouble for a singer's own work.
  const broken = { read: async () => assert.fail("broken") };
  assert.equal(await (await wren(t, (path) => [heredoc(path)], broken)).ask(), words);
  assert.equal(await (await wren(t, () => [], broken)).ask(), 503);
});

test("Quoting a note, reading it or failing to write it isn't writing it", async (t) => {
  const inside = (path) => `cat > ${path} <<'E'\n${words}E`;
  for (const [name, calls, more] of [
    ["only linked", () => []],
    ["read", (path) => [call("Read", { file_path: path })]],
    ["an edit", (path) => [call("Edit", { file_path: path, old_string: words, new_string: "Gone" })]],
    ["several edits", (path) => [call("MultiEdit", { file_path: path, edits: [{ old_string: words, new_string: "Gone" }] })]],
    ["a helper", (path) => [call("Agent", { prompt: `Look at ${path}:\n${words}` })]],
    ["another note", (path, work) => [call("Write", { file_path: join(work, "summary.md"), content: `From ${path}:\n${words}` })]],
    ["another note with this one's words", (_, work) => [call("Write", { file_path: join(work, "other-plan.md"), content: words })]],
    ["the same name elsewhere", () => [call("Write", { file_path: "/elsewhere/plan.md", content: words })]],
    ["part of it", (path) => [heredoc(path, words.slice(0, -14))]],
    ["more than it", (path) => [heredoc(path, words + "And more.\n")]],
    ["a message", (path) => [call("Bash", { command: `hc send t2 "Look at ${path}:\n${words.replaceAll('"', "'")}"` })]],
    ["a command in a message", (path) => [call("Bash", { command: `hc send t2 'Try this:\n${inside(path).replaceAll("'", "")}\n'` })]],
    ["a command in a script", (path) => [call("Bash", { command: `cat > run.sh <<'X'\n${inside(path)}\nX` })]],
    ["added to the end", (path) => [call("Bash", { command: inside(path).replace(">", ">>") })]],
    ["compared", (path) => [call("Bash", { command: inside(path).replace("cat >", "diff") })]],
    ["refused", (path) => [call("Write", { file_path: path, content: words })], { answered: { is_error: true } }],
    ["never answered", (path) => [heredoc(path)], { answered: null }],
    ["Codex", (path) => [heredoc(path)], { app: "codex" }],
  ]) {
    const one = await wren(t, calls, more);
    // Codex's transcript is another shape, so nothing is even linked.
    assert.equal(one.id ? await one.ask() : 404, 404, name);
  }
  const codex = await wren(t, (path) => [heredoc(path)]);
  const { length } = await writesOf({ path: join(codex.work, "a.jsonl"), app: "claude-code" }, ["plan.md"]);
  assert.deepEqual([length, await writesOf({ path: join(codex.work, "a.jsonl"), app: "codex" }, ["plan.md"])], [1, []]);
  const link = (path) => said([{ type: "text", text: `[the plan](${path})` }]);
  for (const fake of [
    (made) => [JSON.stringify({ type: "user", message: { content: [made] } }), answer(made)],
    (made) => [said([{ ...made, type: "text" }]), answer(made)],
    (made) => [said([made]).replace("{", '{"isSidechain":true,'), answer(made)],
    (made) => [said([made]), answer(made).replace('"user"', '"assistant"')],
  ]) assert.equal(await (await wren(t, () => [], { rows: (path) => [...fake(heredoc(path)), link(path)] })).ask(), 404);
});

test("Only a command that's certain to have written a file counts", () => {
  const E = "cat > a.md <<'E'\nwool\nE", wool = [{ path: "a.md", text: "wool\n" }];
  for (const command of [E, "cd x && " + E, "echo \"a\nb\"\n" + E, "echo 'a'; " + E, "# don't\n" + E, E + "\necho $(date)", "echo ${HOME}\n" + E, E.replaceAll("'E'", '"E"')]) assert.deepEqual(heredocs(command), wool, command);
  for (const command of [
    'echo "\n' + E + '\n"', "echo '\ncat > a.md <<E\nwool\nE\n'", 'git commit -m "$(' + E + '\n)"', "echo `" + E + "\n`", "echo \\\n" + E, "echo $'\\''\n" + E,
    "echo " + E, "x | " + E, "cat > a.md <<'E'\nwool", "cat > a.md <<E\nwool $x\nE", "cat > a.md <<-'E'\nwool\nE", "cat b.md > a.md <<'E'\nwool\nE", "cat > a.md <<'E' <<'F'\nwool\nE\nwool\nF", "cat > a.md <<< wool",
    "echo $(date)\n" + E, "echo `date`\n" + E, "echo $'x'\n" + E, "echo ${x:-'\"'}\n" + E, "cat <<'F'\n" + E,
    "hc send t9 <<'F'; cat > a.md <<'E'\nA message\nF\nwool\nE", "(true)#it's\necho '\n" + E.replaceAll("'", "") + "\n'", "echo a\u00a0#it's\n" + E,
  ]) assert.deepEqual(heredocs(command), [], command);
});

test("A note that was replaced or edited doesn't open, until its singer writes it again", async (t) => {
  const one = await wren(t, (path) => [heredoc(path)]), other = words.replace("wool", "WOOL");
  writeFileSync(one.path, other);
  assert.equal(await one.ask(), 409);
  // Another stop proves nothing new, since the singer never wrote these words.
  await one.stop();
  assert.equal(await one.ask(), 409);
  writeFileSync(join(one.work, "swap"), other);
  renameSync(join(one.work, "swap"), one.path);
  assert.equal(await one.ask(), 409);
  one.write(heredoc(one.path), heredoc(one.path, other), { type: "text", text: `[the plan](${one.path})` });
  await one.stop();
  assert.equal(await one.ask(), other);
  rmSync(one.path);
  assert.equal(await one.ask(), 404);
});

test("A link in a note's place doesn't lead anywhere else, even to the same words", async (t) => {
  const make = () => wren(t, (path) => [heredoc(path)]);
  const file = await make(), elsewhere = join(temporary("other-"), "same.md");
  writeFileSync(elsewhere, words);
  rmSync(file.path);
  symlinkSync(elsewhere, file.path);
  assert.equal(await file.ask(), 409);

  const hidden = await make(), medical = join(hidden.work, "medical");
  mkdirSync(medical);
  writeFileSync(join(medical, "plan.md"), words);
  rmSync(hidden.path);
  symlinkSync(join(medical, "plan.md"), hidden.path);
  assert.equal(await hidden.ask(), 404);

  const folder = await wren(t, (path, work) => (mkdirSync(join(work, "in")), writeFileSync(join(work, "in/plan.md"), words), [heredoc(join(work, "in/plan.md"))]), { link: (_, work) => join(work, "in/plan.md") });
  assert.equal(await folder.ask(), words);
  renameSync(join(folder.work, "in"), join(folder.work, "out"));
  symlinkSync(join(folder.work, "out"), join(folder.work, "in"));
  assert.equal(await folder.ask(), 409);

  const hard = await make(), secret = join(hard.work, "diary.md");
  writeFileSync(secret, words.replace("wool", "tears"));
  rmSync(hard.path);
  linkSync(secret, hard.path);
  assert.equal(await hard.ask(), 409);
});

test("Where a note really is has to be open too, and a page they only cited is never their work", async (t) => {
  const one = await wren(t, (path) => [heredoc(path)]);
  assert.equal((await noteAt(one.path, async () => false)).text, words);
  assert.equal(await noteAt(one.path, async (real) => real === one.path), null);
  assert.equal(await noteAt(one.work, async () => false), null);
  const cited = join(one.work, "cited.md");
  await one.store.add({ session: "s", folder: one.work, singer: "Wren", at: 1 }, [{ target: cited, words: "cited", made: false }]);
  await one.store.prove("s", cited, { real: cited, hash: "a".repeat(64) });
  const { id } = (await one.store.find({ words: "cited", all: true }))[0];
  assert.equal((await one.store.get(id)).proof, null);
});

test("A note goes with its privacy, and with its link", async (t) => {
  const one = await wren(t, (path) => [heredoc(path)]);
  one.hidden = true;
  assert.equal(await one.ask(), 404);
  one.hidden = false;
  assert.equal(await one.ask(), words);
  const proofs = () => {
    const db = new DatabaseSync(join(one.root, "chorale.sqlite"), { readOnly: true });
    try {
      return db.prepare("SELECT count(*) AS n FROM link_proofs").get().n;
    } finally {
      db.close();
    }
  };
  assert.equal(proofs(), 1);
  await one.store.forget(one.id);
  assert.deepEqual([await one.ask(), proofs()], [404, 0]);
  await one.stop();
  assert.deepEqual([await one.ask(), proofs()], [404, 0], "written again, it stays forgotten");
  await one.store.prove("s", one.path, { real: one.path, hash: "a".repeat(64) });
  assert.equal(proofs(), 0);
  const two = await wren(t, (path) => [heredoc(path)]);
  await two.store.forgetAll();
  assert.equal(await two.ask(), 404);
});

test("A forgotten note stays forgotten by every path, proven or not", async (t) => {
  for (const [calls, which] of [[(path) => [heredoc(path)], 0], [() => [], 0], [() => [], 1]]) {
    const one = await wren(t, calls), other = join(temporary("way-"), "in");
    symlinkSync(one.work, other);
    const again = join(other, "plan.md"), relink = () => one.write(...calls(one.path), { type: "text", text: `[the plan](${again}) and [the plan](${one.path})` });
    relink();
    await one.stop();
    const both = await one.store.find();
    assert.equal(both.length, 2);
    await one.store.forget(both.find(({ target }) => target === [one.path, again][which]).id);
    assert.deepEqual(await one.store.find(), []);
    await one.stop();
    assert.deepEqual(await one.store.find(), []);
  }
  // Linked only by the other way, then forgotten with everything else.
  const all = await wren(t, () => [], { link: (_, work) => (symlinkSync(work, work + "-way"), join(work + "-way", "plan.md")) });
  assert.equal((await all.store.find())[0].target, join(all.work + "-way", "plan.md"));
  await all.store.forgetAll();
  all.write({ type: "text", text: `[the plan](${all.path})` });
  await all.stop();
  assert.deepEqual(await all.store.find(), []);
});

test("Nothing is proven once collecting is off, or for a file forgotten under another name", async (t) => {
  const one = await wren(t, () => []), proof = { real: one.path, hash: "a".repeat(64) };
  await one.store.collect(false);
  await one.store.prove("s", one.path, proof);
  assert.equal((await one.store.get(one.id)).proof, null);
  await one.store.collect(true);
  const elsewhere = join(one.work, "elsewhere.md");
  await one.store.add({ session: "s", folder: one.work, singer: "Wren", at: 1 }, [{ target: elsewhere, words: "elsewhere", made: true }]);
  await one.store.forget((await one.store.find({ words: "elsewhere" }))[0].id);
  await one.store.prove("s", one.path, { ...proof, real: elsewhere });
  assert.equal((await one.store.get(one.id)).proof, null);
  await one.store.prove("s", one.path, proof);
  assert.deepEqual((await one.store.get(one.id)).proof, proof);
});

test("Only an ID opens a note, and only Markdown or text", async (t) => {
  const one = await wren(t, (path) => [heredoc(path)]);
  for (const id of [encodeURIComponent(one.path), "", one.id + "&path=" + encodeURIComponent(one.path)]) assert.ok([400, 404].includes(await one.ask(id)), id);
  const page = await wren(t, (path) => [heredoc(path, words)], { name: "plan.html" });
  assert.deepEqual([await page.ask(), (await page.store.get(page.id)).proof], [404, null]);
});

test("A note that holds a key, isn't text or is too large never opens", async (t) => {
  const key = words + "ghp_" + "a1".repeat(18) + "\n";
  for (const text of [key, words + "password: hunter22\n", words + "\0\n", words + "long enough\n".repeat(50000)]) assert.equal(await (await wren(t, (path) => [heredoc(path, text)], { text })).ask(), 404);
  // Long words would make the patterns for keys slow, and an empty note says nothing.
  for (const text of [words + "a".repeat(1001) + "\n", "\n"]) assert.equal(await (await wren(t, (path) => [heredoc(path, text)], { text })).ask(), 404);
  const turned = await wren(t, (path) => [heredoc(path, words + "\u202eabc\n")], { text: words + "\u202eabc\n" });
  assert.equal(await turned.ask(), words + "abc\n");
});
