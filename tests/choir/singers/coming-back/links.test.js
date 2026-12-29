import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { hashMarkedPrivate, inPrivateFolder, left } from "../../../../shared/choir/room/left.js";
import { linksIn } from "../../../../shared/choir/room/records/links/find.js";
import { bookmarkStore } from "../../../../shared/choir/room/bookmarks/store.js";
import { linkStore } from "../../../../shared/choir/room/records/links/store.js";
import { temporary } from "../../../tidy/temporary.js";

const place = () => join(temporary("links-"), "records");
const at = 1000;
const wren = { session: "wren-session", folder: "/work/nest", singer: "Wren", project: "Nest", at };
const page = { target: "https://mac.example/nest", words: "The nest plan", made: true };
const cited = { target: "https://birds.example/wool", words: "Wool", made: false };
const open = async () => false;
const words = (found) => found.map((one) => one.words);
const targets = (text, more) => linksIn(text, { folder: "/work", ours: ["mac.example"], ...more }).map(({ target }) => target);

test("Links, pictures and named files are found, and code blocks are left alone", () => {
  const text = [
    "See [the page](https://mac.example/chorale) and https://b.example/y. Again: https://b.example/y",
    "`docs/a.md:12`, `a.md`, `npm test ./x.md` and [notes](~/n.txt#top)",
    "```\nhttps://no.example\n```",
    "| a |\n|---|\n| [cell](../b.md) |",
    "![pic](/tmp/p%20q.png) [r][1]\n\n[1]: https://claude.ai/code/artifact/00000000-1111-4111-8111-111111111111",
  ].join("\n\n");
  assert.deepEqual(
    linksIn(text, { folder: "/work", ours: ["mac.example"] }).map(({ target, words, made }) => [target, words, made]),
    [
      ["https://mac.example/chorale", "the page", true],
      ["https://b.example/y", "", false],
      ["/work/docs/a.md", "", true],
      [homedir() + "/n.txt", "notes", true],
      ["/b.md", "cell", true],
      ["/tmp/p q.png", "pic", true],
      ["https://claude.ai/code/artifact/00000000-1111-4111-8111-111111111111", "r", true],
    ],
  );
});

test("Nothing secret, signed or unsafe is kept", () => {
  const long = "aB3dE5gH7jK9mN1pQ3sT5v", hex = "0a1b2c3d4e5f60718293a4b5c6d7e8f9", to = encodeURIComponent("https://y.example/f?sig=abc");
  const signed = ["X-Amz-Signature", "sig", "access_token", "code", "pwd", "pin", "otp", "ticket", "invite", "rlkey", "accesskey", "auth", "%2573ig"].map((name) => `https://x.example/f?${name}=abc`);
  const refused = [
    ...signed, "https://x.example/#token=abc", `https://x.example/f?to=${to}`, `https://x.example/f?to=${encodeURIComponent(to)}`,
    `https://x.example/f?q=${long}`, `https://hooks.example/T0/${long}`, `https://x.example/${long}==`, `https://x.example/a.${long}~b`, `https://x.example/%61${long}`, `https://x.example/a;jsessionid=${long}`,
    `https://cal.example/ical/private-${hex}/basic.ics`, `https://${hex}.tunnel.example/`, `https://x.example/${"0a".repeat(20)}`, "https://x.example/invite/00000000-1111-4111-8111-111111111111", "https://x.example/" + "qwertyuiopasdfghjklz".repeat(2),
    "https://me:pass@x.example/", "https://x.example/ghp_" + "a1".repeat(12), "http://x.example/", "javascript:alert(1)", "data:text/html,hi", ".env", "/work/id_rsa", "/work/run.sh",
    "https://mac.example/chorale?path=/vault/medical/labs.md", "https://mac.example/#/Therapy%2Fnotes", "https://mac.example/?path=/vault/%6dedical/labs.md&x=%zz", `https://x.example/go/${to}`,
    "/work/a%0Ab.md", "/work/a%00.md", "/work/%E2%80%AEa.md",
  ];
  for (const target of refused) assert.deepEqual(targets(`[it](${target})`), [], target);
  // No rule catches every one, so this is how many get by.
  const missed = (make) => Array.from({ length: 2000 }, make).filter((token) => targets(`[it](https://x.example/${token})`).length).length;
  assert.ok(missed(() => randomBytes(16).toString("base64url")) < 300);
  for (const make of [() => randomBytes(24).toString("base64url"), () => randomBytes(16).toString("hex")]) assert.ok(missed(make) < 40);
  assert.equal(linksIn(`[password = hunter2222](https://b.example/) [${long}](https://c.example/)`).map(({ words }) => words).join(""), "", "the links stay and those words don't");
});

test("Ordinary addresses are kept", () => {
  const ordinary = [
    "https://en.wiki.example/wiki/2026_Formula_One_World_Championship", "https://x.example/2026-12-28-Release-Notes-for-Chorale", "https://x.example/how-to-make-a-nest-in-2026-with-wool",
    "https://github.com/a/b/commit/" + "0a".repeat(20), "https://github.com/a/b/pull/3/commits/" + "0a".repeat(20), "https://github.com/a/b/blob/" + "0a".repeat(20) + "/README.md", "https://x.example/docs/ISO-8601-and-RFC3339-with-UTF8-notes", "https://x.example/api/HTMLDialogElement",
    "https://x.example/posts?author=wren&authuser=0&page=2", "https://x.example/caches?when=expires-soon", "https://health.example/medical/sleep",
  ];
  for (const target of ordinary) assert.deepEqual(targets(`[it](${target})`), [target]);
});

test("A message made to be slow to read isn't", () => {
  // In a program of its own, because nothing else could stop it.
  const code = `import { linksIn } from ${JSON.stringify(new URL("../../../../shared/choir/room/records/links/find.js", import.meta.url).href)};
    for (const words of ["a.".repeat(200000), "a1-".repeat(100000)]) console.log(linksIn("[" + words + "](https://b.example/)").length);`;
  const { stdout, signal } = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", timeout: 5000 });
  assert.deepEqual([stdout, signal], ["1\n1\n", null]);
});

test("Things made here come first, and cited pages only when asked for", async () => {
  const store = linkStore({ root: place(), closed: open });
  assert.deepEqual([await store.find(), await store.get("a".repeat(64)), await store.collecting()], [[], null, true]);
  await store.add(wren, [page, cited]);
  await store.add({ ...wren, session: "robin", singer: "Robin", project: undefined, at: 2000 }, [{ ...page, target: "/work/café.md", words: "Café notes" }]);
  await store.add({ ...wren, at: 3000 }, [{ ...page, words: "Changed" }]);
  assert.deepEqual(words(await store.find()), ["The nest plan", "Café notes"]);
  assert.deepEqual(words(await store.find({ all: true })), ["The nest plan", "Café notes", "Wool"]);
  for (const asked of [{ words: "cafe ROBIN" }, { singer: "Robin" }]) assert.deepEqual(words(await store.find(asked)), ["Café notes"]);
  assert.deepEqual(words(await store.find({ project: "Nest", all: true })), ["The nest plan", "Wool"]);
  const [{ id, ...one }] = await store.find();
  assert.deepEqual(one, { singer: "Wren", project: "Nest", kind: "reference", made: true, target: page.target, words: "The nest plan", first: 1000, last: 3000 });
  assert.equal((await store.get(id)).target, page.target);
});

test("Marking a conversation private hides its links at once, everywhere", async () => {
  const root = place(), env = { HOME: temporary("home-"), CHORALE_ROOM: temporary("room-"), CLAUDE_CODE_SESSION_ID: wren.session };
  const closed = async (hash, folder) => (await hashMarkedPrivate(env, hash)) || inPrivateFolder(folder);
  const store = linkStore({ root, closed });
  await store.add(wren, [page]);
  const [{ id }] = await store.find();
  let err = "";
  assert.equal(await left(["--private"], { env, cwd: "/work", now: () => at, out() {}, err: (text) => (err += text) }), 0, err);
  assert.deepEqual([await store.find({ all: true }), await store.find({ words: "nest" }), await store.get(id)], [[], [], null]);
  await store.add(wren, [cited]);
  await store.add({ ...wren, session: "other", folder: "/work/Therapy/notes" }, [page]);
  const all = await linkStore({ root, closed: open }).find({ all: true });
  assert.deepEqual(words(all), ["The nest plan"], "nothing new was kept");
});

test("A file in a private folder is never shown, whoever links to it", async () => {
  const root = place(), store = linkStore({ root, closed: async (_, folder) => inPrivateFolder(folder) });
  const hidden = { target: "/vault/medical/labs.md", words: "Labs", made: true };
  await store.add(wren, [hidden, page]);
  assert.deepEqual(words(await linkStore({ root, closed: open }).find()), ["The nest plan"], "not even kept");
  await linkStore({ root, closed: open }).add(wren, [hidden]);
  assert.deepEqual([words(await store.find()), await store.find({ words: "labs" })], [["The nest plan"], []]);
});

test("A file that only leads to a private folder is never shown", async () => {
  const work = temporary("work-"), private_ = join(work, "medical"), closed = async (_, folder) => inPrivateFolder(folder);
  mkdirSync(private_);
  writeFileSync(join(private_, "labs.md"), "Labs");
  symlinkSync(join(private_, "labs.md"), join(work, "results.md"));
  symlinkSync("medical", join(work, "alias"));
  symlinkSync("medical/not-yet.md", join(work, "dangling.md"));
  const root = place(), store = linkStore({ root, closed });
  for (const path of ["results.md", "alias/labs.md", "alias/gone/labs.md", "dangling.md"]) await store.add(wren, [{ target: join(work, path), words: path, made: true }]);
  await store.add(wren, [{ target: join(work, "gone.md"), words: "gone.md", made: true }]);
  assert.deepEqual(words(await store.find()), ["gone.md"]);
  symlinkSync("loop.md", join(work, "loop.md"));
  await assert.rejects(inPrivateFolder(join(work, "loop.md")), "what can't be followed isn't called safe");
  await linkStore({ root, closed: open }).add(wren, [{ target: join(work, "loop.md"), words: "loop.md", made: true }]);
  assert.deepEqual(words(await store.find()), ["gone.md"], "and hides only itself");
  await store.forget((await store.find())[0].id);
  assert.deepEqual(await store.find(), []);
});

test("A records file from before links answers as if it had none", async () => {
  const root = place(), store = linkStore({ root, closed: open });
  await bookmarkStore(root).keep("wren", { source: "a/0", start: 0, end: 4, text: "wool" });
  const db = new DatabaseSync(join(root, "chorale.sqlite"));
  db.exec("DROP TABLE links; DROP TABLE forgotten_links; DROP TABLE settings; PRAGMA user_version = 1");
  db.close();
  assert.deepEqual([await store.find(), await store.get("a".repeat(64)), await store.collecting()], [[], null, true]);
  await store.add(wren, [page]);
  assert.deepEqual([(await store.find()).length, (await bookmarkStore(root).read("wren")).own.length], [1, 1]);
});

test("Going back to an older Chorale and forward again keeps the links", async () => {
  const root = place(), store = linkStore({ root, closed: open });
  await store.add(wren, [page]);
  // What the notes say to do before an older one can read its bookmarks.
  const db = new DatabaseSync(join(root, "chorale.sqlite"));
  db.exec("PRAGMA user_version = 1");
  db.close();
  await bookmarkStore(root).keep("wren", { source: "a/0", start: 0, end: 4, text: "wool" });
  assert.deepEqual([words(await store.find()), (await bookmarkStore(root).read("wren")).own.length], [["The nest plan"], 1]);
});

test("A link that has just become private can still be forgotten", async () => {
  let hidden = false;
  const store = linkStore({ root: place(), closed: async () => hidden });
  await store.add(wren, [page]);
  const [{ id }] = await store.find();
  hidden = true;
  await store.forget(id);
  hidden = false;
  assert.deepEqual(await store.find(), []);
});

test("When privacy can't be checked, nothing is shown or kept", async () => {
  const root = place(), closed = async () => { throw Error("Can't look"); };
  await linkStore({ root, closed: open }).add(wren, [page]);
  const store = linkStore({ root, closed });
  for (const act of [() => store.find(), () => store.get("a".repeat(64)), () => store.add(wren, [cited])]) await assert.rejects(act(), /Can't look/);
  assert.throws(() => linkStore({ root }), /Who may see/);
});

test("Turned off, it collects nothing new and still shows what it had", async () => {
  const root = place(), store = linkStore({ root, closed: open });
  await store.add(wren, [page]);
  await store.collect(false);
  await store.add(wren, [cited]);
  assert.deepEqual([await linkStore({ root, closed: open }).collecting(), words(await store.find({ all: true }))], [false, ["The nest plan"]]);
  await store.collect(true);
  await store.add(wren, [cited]);
  assert.equal((await store.find({ all: true })).length, 2);
});

test("Forgetting never touches the file, leaves no words behind, and lasts", async () => {
  const root = place(), store = linkStore({ root, closed: open }), path = join(temporary("project-"), "plan.md");
  writeFileSync(path, "The plan");
  const plan = { target: path, words: "The plan", made: true };
  await store.add(wren, [plan, page]);
  await store.add({ ...wren, session: "robin", singer: "Robin" }, [plan]);
  await store.forget((await store.find({ words: "plan.md" }))[0].id);
  assert.equal(readFileSync(path, "utf8"), "The plan");
  await store.add(wren, [plan]);
  assert.deepEqual(words(await store.find()), ["The nest plan"], "gone from both singers, and not back");
  await store.add(wren, [{ ...plan, target: path.replace("plan.md", "Plan.md") }, { ...page, target: page.target + "/#top" }]);
  await store.forget((await store.find({ words: "nest" })).at(-1).id);
  await store.add(wren, [page, { ...page, target: page.target + "/" }]);
  assert.deepEqual(await store.find(), [], "nor under another spelling");
  await store.add(wren, [cited]);
  await store.forgetAll();
  await store.add(wren, [page, cited]);
  assert.deepEqual(await store.find({ all: true }), []);
  const file = readdirSync(root).map((name) => readFileSync(join(root, name), "latin1")).join("");
  assert.doesNotMatch(file, /plan|(?:mac|birds)\.example/i);
  assert.ok(existsSync(path));
});

test("One owner never sees, counts, stops or forgets another's links", async () => {
  const root = place(), cami = linkStore({ root, closed: open }), robin = linkStore({ root, owner: "robin", closed: open });
  await cami.add(wren, [page]);
  const [{ id }] = await cami.find();
  assert.deepEqual([await robin.find({ all: true }), await robin.get(id)], [[], null]);
  await robin.forget(id);
  await robin.collect(false);
  await robin.forgetAll();
  assert.deepEqual([(await cami.find()).length, await cami.collecting()], [1, true]);
  await cami.forgetAll();
  await robin.collect(true);
  await robin.add(wren, [page]);
  assert.equal((await robin.find()).length, 1, "what one forgot, another may keep");
});
