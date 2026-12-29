import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporary } from "../../tests/tidy/temporary.js";
import { world, write } from "../own/made-up.js";
import { readOwn } from "../own/read.js";
import { note, plainPath } from "./note.js";
import { answer, documents, meant } from "./read.js";

/** An invented private wiki whose garden offers one whole note, and an invented repository with a shelf. */
function places() {
  const made = world(), repo = join(made.root, "repo"), { selection } = made;
  selection.projects[0].read = ["wiki:home/garden.md"];
  made.select(selection);
  const git = (...args) => execFileSync("git", ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { env: { PATH: process.env.PATH, HOME: made.root }, stdio: "ignore" });
  write(join(repo, "return/selection.json"), { version: 1, records: ["projects/bread.json"] });
  write(join(repo, "return/projects/bread.json"), { version: 1, id: "bread", title: "Bread", returnLabel: "Look", root: "checkout", stopped: "docs/bread.md#now", changed: { note: "docs/bread.md#now", commits: ["docs"] }, back: ["docs/oven.txt"], ideas: ["docs/list.json"] });
  write(join(repo, "docs/bread.md"), "# Bread\n\n## Now\n\nIt rises.\n\n```js\nlet a = 1;\n```\n\n<script>alert(1)</script>\n");
  write(join(repo, "docs/oven.txt"), "Hot.\n");
  write(join(repo, "docs/list.json"), "{}");
  write(join(repo, "docs/other.md"), "# SECRET-OTHER\n");
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "Bread");
  return { ...made, repo, git, where: { selection: join(repo, "return/selection.json"), folder: made.folder } };
}
const listed = (id, where) => answer(id, undefined, where);

test("A project on Chorale's shelf offers the whole notes its record links to, and no others", () => {
  const { where } = places(), { documents: all, unread } = listed("bread", where);
  assert.deepEqual([all.map(({ name, place, kind }) => [name, place, kind]), unread], [[["Bread", "docs/bread.md", "markdown"], ["oven.txt", "docs/oven.txt", "text"]], 0]);
  assert.ok(all.every((one) => /^[a-f0-9]{16}$/.test(one.key) && /^\d{4}-\d\d-\d\d$/.test(one.updated) && !("text" in one)));
  const one = answer("bread", all[0].key, where);
  assert.match(one.text, /```js\nlet a = 1;\n```\n\n<script>/, "Its words arrive as written, for the page to show as words");
  assert.equal(answer("bread", "0".repeat(16), where), null);
  assert.equal(listed("nobody", where), null);
});

test("A private note is offered whole only when Cami's own list says so", () => {
  const { where, wiki } = places(), { documents: all } = listed("pretend-garden", where);
  assert.deepEqual(all.map((one) => one.place), ["wiki:home/garden.md"]);
  assert.match(answer("pretend-garden", all[0].key, where).text, /SECRET-MONEY/);
  assert.ok(!JSON.stringify(all).includes(wiki));
  assert.deepEqual(listed("pretend-quilt", where), { documents: [], unread: 0 }, "Linking to a heading offers no whole note");
  assert.equal(answer("pretend-quilt", all[0].key, where), null, "A key works only for its own project");
});

test("The shelf still shows a project that offers a whole note, and refuses a list it can't follow", () => {
  const { folder, selection, select } = places();
  const [garden] = readOwn(folder).projects;
  assert.equal(garden.id, "pretend-garden");
  assert.ok(!("read" in garden));
  for (const read of ["wiki:home/garden.md", ["home/garden.md"], ["wiki:home/garden.md#money"], ["wiki:home/photo.png"], [3]]) {
    selection.projects[0].read = read;
    select(selection);
    assert.match(readOwn(folder).problems[0], /pretend-garden: needs "read"/);
  }
});

test("No path leads out of a home, through a link or into anything hidden", () => {
  const { where, wiki, root, selection, select } = places();
  write(join(root, "outside.md"), "SECRET-OUTSIDE");
  write(join(wiki, ".private/a.md"), "SECRET-HIDDEN");
  symlinkSync(join(root, "outside.md"), join(wiki, "out.md"));
  symlinkSync(join(wiki, "home/diary.md"), join(wiki, "in.md"));
  symlinkSync(join(wiki, "home"), join(wiki, "house"));
  const paths = ["../outside.md", "home/../../outside.md", "home/../home/garden.md", "/etc/notes.md", "./home/garden.md", "out.md", "in.md", "house/diary.md", ".private/a.md", "nowhere.md", "home//garden.md"];
  for (const path of paths) assert.throws(() => note(wiki, path), path);
  selection.projects[0].read = [...paths.map((path) => "wiki:" + path), "nohome:a.md"];
  select(selection);
  assert.deepEqual(listed("pretend-garden", where), { documents: [], unread: paths.length + 1 });
  assert.deepEqual(["a.md", "a/b.txt"].map(plainPath), [true, true]);
  for (const path of ["a.html", "a.svg", "a.js", "a.json", "a", ".md", "a/.md", "a\\b.md", "a\n.md", "", null]) assert.equal(plainPath(path), false, String(path));
});

test("A note with a key in it, or that isn't plain text, is held back", () => {
  const root = temporary("reader-"), put = (text) => writeFileSync(join(root, "a.md"), text);
  const held = ["-----BEGIN OPENSSH " + "PRIVATE KEY-----", "sk-" + "a".repeat(40), "ghp_" + "a".repeat(36), "AKIA" + "A".repeat(16), "xoxb-" + "1".repeat(12), "tskey-" + "auth-abcdefgh", "sk_" + "live_" + "a1".repeat(12)];
  for (const key of held) {
    put("# Fine\n\nThe key is " + key + "\n");
    assert.throws(() => note(root, "a.md"), (error) => /seems to hold a key/.test(error.message) && !error.message.includes(key));
  }
  for (const bytes of [Buffer.from([0x41, 0xff, 0xfe]), "a\0b", "a".repeat(512 * 1024 + 1)]) {
    put(bytes);
    assert.throws(() => note(root, "a.md"));
  }
  mkdirSync(join(root, "folder.md"));
  assert.throws(() => note(root, "folder.md"), /is not a file/);
  put("\ufeffOne\r\ntwo\u202e \u001b[31mthree\tfour. My password is a secret.");
  assert.equal(note(root, "a.md").text, "One\ntwo [31mthree\tfour. My password is a secret.");
});

test("Chorale's own notes are read only as they were last committed", () => {
  const { repo, where, git } = places(), record = join(repo, "return/projects/bread.json");
  write(join(repo, "docs/bread.md"), "# Bread\n\nSECRET-DRAFT\n");
  assert.deepEqual([listed("bread", where).documents.map((one) => one.place), listed("bread", where).unread], [["docs/oven.txt"], 1]);
  write(record, readFileSync(record, "utf8").replace("docs/oven.txt", "docs/other.md"));
  assert.throws(() => listed("bread", where), /edited since its last commit/);
  git("checkout", "--", ".");
  // Any committed file shaped like a record, added to the list and not committed there.
  write(join(repo, "secret/fake.json"), { version: 1, id: "fake", root: "checkout", stopped: "docs/other.md#x" });
  git("add", ".");
  git("commit", "-qm", "Fake");
  write(where.selection, { version: 1, records: ["projects/bread.json", "../secret/fake.json"] });
  assert.throws(() => listed("fake", where), /edited since its last commit/);
  assert.throws(() => meant("docs/other.md", repo, where), /edited since its last commit/);
  git("checkout", "--", ".");
  assert.equal(listed("bread", where).documents.length, 2);
});

test("A link standing in for the list, a record or their folder is refused, even when it leads to something committed", () => {
  const swaps = {
    "return/selection.json": "secret/selection.json",
    "return/projects/bread.json": "secret/bread.json",
    "return/projects": "secret",
  };
  for (const [at, to] of Object.entries(swaps)) {
    const { repo, where, git } = places();
    write(join(repo, "secret/selection.json"), { version: 1, records: ["../secret/bread.json"] });
    write(join(repo, "secret/bread.json"), { version: 1, id: "bread", root: "checkout", stopped: "docs/other.md#x" });
    git("add", ".");
    git("commit", "-qm", "Another");
    renameSync(join(repo, at), join(repo, "was"));
    symlinkSync(join(repo, to), join(repo, at));
    assert.throws(() => listed("bread", where), /goes through a link/, at);
  }
});

test("A project's record from another repository is refused, however it got there", () => {
  for (const linked of [true, false]) {
    const { root, repo, where } = places(), other = linked ? join(root, "other") : join(repo, "return/projects");
    renameSync(join(repo, "return/projects"), join(repo, "was"));
    write(join(other, "bread.json"), { version: 1, id: "bread", root: "checkout", stopped: "hidden.md#x" });
    write(join(other, "hidden.md"), "# Hidden");
    const git = (...args) => execFileSync("git", ["-C", other, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args]);
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", "Other");
    if (linked) symlinkSync(other, join(repo, "return/projects"));
    assert.throws(() => listed("bread", where), /belongs to another checkout/);
    assert.throws(() => meant("hidden.md", other, where), /belongs to another checkout/);
  }
});

test("A path written in a conversation finds only a note that is offered, and says when it is another checkout's", () => {
  const { where, repo, wiki, root, git } = places(), find = (path, from = repo) => meant(path, from, where);
  const bread = { id: "bread", key: listed("bread", where).documents[0].key, name: "Bread", place: "docs/bread.md", same: true };
  const fromHome = path => meant(path, root, {...where,home:root});
  assert.deepEqual(fromHome("docs/bread.md"), {...bread,same:false});
  assert.deepEqual(fromHome("~/repo/docs/bread.md"), bread);
  assert.equal(fromHome("bread.md"),null);
  assert.equal(fromHome("home/garden.md"),null);
  write(join(root,"docs/bread.md"),"Another loaf");
  assert.equal(fromHome("docs/bread.md"),null);
  assert.deepEqual([find("docs/bread.md"), find(join(repo, "docs/bread.md"), "/"), find("../docs/bread.md", join(repo, "return"))], [bread, bread, bread]);
  git("worktree", "add", "-q", join(root, "copy"));
  assert.deepEqual(find("docs/bread.md", join(root, "copy")), { ...bread, same: false });
  assert.equal(find(join(wiki, "home/garden.md")).id, "pretend-garden");
  for (const path of ["docs/other.md", "docs/none.md", "docs/list.json", "README.md", "/etc/passwd", "~/docs/bread.md", join(wiki, "home/diary.md"), join(wiki, "shared/quilt.md")]) assert.equal(find(path), null, path);
  execFileSync("git", ["-C", wiki, "worktree", "add", "-q", join(root, "wiki-copy")], { stdio: "ignore" });
  assert.equal(find(join(root, "wiki-copy/home/garden.md")), null, "A private note is matched only where it really is");
  write(join(root, "other/docs/bread.md"), "# Another project's bread\n");
  assert.equal(find("docs/bread.md", join(root, "other")), null);
  write(join(repo, "docs/bread.md"), "edited");
  assert.equal(find("docs/bread.md"), null, "A note that is held back isn't found");
});

const caps = (value) => JSON.stringify({ "chorale.local/cap/access": value });
const good = { host: "test.example", "tailscale-user-login": "owner", "tailscale-app-capabilities": caps([{ access: true }]) };

/** The real server, with invented private notes and its general gate off. */
async function serve(t) {
  const made = places(), pin = join(made.root, "pin.json");
  write(pin, { host: "test.example", login: "owner" });
  // A pretend terminal program, with one singer working in the wiki.
  const listing = { terminals: [{ address: "t1", state: "live", agent: "claude", status: "working", name: "Wren", where: "wiki" }] };
  write(join(made.root, ".local/bin/herdr-core"), `#!/bin/sh\n[ "$1" = get ] && echo '${JSON.stringify({ address: "t1", cwd: made.wiki })}' || echo '${JSON.stringify(listing)}'\n`, 0o755);
  const child = spawn(process.execPath, [fileURLToPath(new URL("../../scripts/phone-server.js", import.meta.url))], {
    env: { HOME: made.root, CHORALE_PORT: "0", CHORALE_PIN: pin, CHORALE_SHELF: made.folder, CHORALE_LYRA: join(made.root, "lyra"), CHORALE_PROFILE: join(made.root, "cami"), CHORALE_QUEUE: join(made.root, "queue"), CHORALE_MARGINS: join(made.root, "margins") },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  t.after(() => child.kill());
  const [port] = await Promise.race([once(child, "message"), once(child, "exit").then(() => assert.fail("server exited"))]);
  const ask = (path, wrong = {}, method = "GET") =>
    new Promise((resolve, reject) =>
      request({ port, host: "127.0.0.1", path, method, headers: Object.fromEntries(Object.entries({ ...good, ...wrong }).filter(([, value]) => value !== undefined)) }, (res) => {
        let body = "";
        res.on("data", (part) => (body += part));
        res.on("end", () => resolve({ status: res.statusCode, body, type: res.headers["content-type"], sniff: res.headers["x-content-type-options"] }));
      }).on("error", reject).end());
  return { ...made, ask };
}

test("The running server reads a private note to Cami with the grant, as data and never as a page", async (t) => {
  const { ask, wiki, file } = await serve(t);
  const list = await ask("/chorale/api/reader?id=pretend-garden");
  assert.deepEqual([list.status, list.type, list.sniff], [200, "application/json", "nosniff"]);
  const [{ key }] = JSON.parse(list.body).documents;
  const one = await ask(`/api/reader?id=pretend-garden&document=${key}`);
  assert.match(JSON.parse(one.body).text, /^# SECRET-TITLE/);
  assert.equal(one.type, "application/json");
  assert.ok(!one.body.includes(wiki));
  for (const path of ["/api/reader?id=pretend-garden", `/api/reader?id=pretend-garden&document=${key}`, "/api/reader?agent=t1&path=a.md"]) {
    for (const wrong of [{ "tailscale-app-capabilities": undefined }, { "tailscale-app-capabilities": caps([{ access: false }]) }, { "tailscale-user-login": "someone" }, { host: "other.example" }, { origin: "https://other.example" }, { "sec-fetch-site": "cross-site" }]) {
      const refused = await ask(path, wrong);
      assert.deepEqual([refused.status, refused.body], [403, ""], JSON.stringify(wrong));
    }
    for (const method of ["POST", "PUT", "DELETE", "HEAD"]) assert.equal((await ask(path, { origin: "https://test.example", "x-chorale": "1", "content-type": "application/json" }, method)).status, 403);
  }
  chmodSync(file, 0o644);
  assert.deepEqual([(await ask("/api/reader?id=pretend-garden")).status, (await ask("/api/reader?id=pretend-garden")).body], [503, ""]);
});

test("A path a listed singer wrote starts in the folder their terminal gives, and an unknown singer finds nothing", async (t) => {
  const { ask, wiki } = await serve(t), find = (agent, path) => ask("/api/reader?agent=" + agent + "&path=" + encodeURIComponent(path));
  const found = await find("t1", "home/garden.md");
  assert.equal(found.status, 200);
  const { id, place, same, ...rest } = JSON.parse(found.body);
  assert.deepEqual([id, place, same, Object.keys(rest).sort()], ["pretend-garden", "wiki:home/garden.md", true, ["key", "name"]]);
  assert.equal((await find("t1", join(wiki, "home/garden.md"))).status, 200);
  for (const [agent, path] of [["t1", "home/diary.md"], ["t1", "/etc/passwd"], ["t1", "home/none.md"], ["t2", "home/garden.md"], ["other/t1", "home/garden.md"]]) {
    const refused = await find(agent, path);
    assert.deepEqual([refused.status, refused.body], [404, ""], agent + " " + path);
  }
});

test("A request that isn't exactly one of the three kinds is refused, and an unknown one says nothing", async (t) => {
  const { ask } = await serve(t);
  for (const query of ["", "?", "?id=", "?id=../wiki", "?id=pretend-garden&path=/etc/passwd", "?id=pretend-garden&document=../../a", "?id=pretend-garden&document=", "?document=0000000000000000", "?path=a.md", "?agent=t1", "?agent=t1&path=", "?agent=t1&path=a.md&id=bread", "?agent=t1&path=a%00.md", "?agent=t1&path=" + "a".repeat(1001), "?id=--meant"])
    assert.deepEqual([(await ask("/api/reader" + query)).status, (await ask("/api/reader" + query)).body], [400, ""], query);
  for (const query of ["?id=nobody", "?id=pretend-garden&document=0000000000000000"]) assert.deepEqual([(await ask("/api/reader" + query)).status, (await ask("/api/reader" + query)).body], [404, ""], query);
  assert.equal((await ask("/api/reader/pretend-garden")).status, 404);
});
