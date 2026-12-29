import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildIndex } from "./index.js";
import { temporary } from "../../tests/tidy/temporary.js";

const cli = fileURLToPath(new URL("../build.js", import.meta.url));
const home = fileURLToPath(new URL("..", import.meta.url));
const NOTE = "# Shelf\n\n## Stopped\n\nThe herb drawer is next.\n\n## Changed\n\nEnvelopes replaced jars.\n";

function write(path, body) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof body === "string" ? body : JSON.stringify(body));
}

/** A folder of made-up projects, each a record and a note, and a selection naming them. */
function world(changes = {}, note = NOTE) {
  const root = temporary("chorale-return");
  const record = { version: 1, id: "shelf", title: "Shelf", returnLabel: "Open it", stopped: "note.md#stopped", changed: "note.md#changed", ...changes };
  write(join(root, "shelf/return.json"), record);
  write(join(root, "shelf/note.md"), note);
  write(join(root, "selection.json"), { version: 1, records: ["shelf/return.json"] });
  return { root, selection: join(root, "selection.json"), note: join(root, "shelf/note.md"), out: join(root, "projects.json") };
}
/** Runs the build into the world's own folder. */
const run = ({ root, selection }, ...args) => spawnSync(process.execPath, [cli, selection, "--out", root, ...args], { encoding: "utf8" });

test("The made-up demo projects build outside any repository, from several notes each", () => {
  const root = temporary("chorale-return");
  cpSync(join(home, "fixtures"), root, { recursive: true });
  write(join(root, "selection.json"), { version: 1, records: ["seed-shelf/return.json", "concert-programme/return.json"] });
  const { version, projects } = buildIndex(join(root, "selection.json"));
  assert.equal(version, 1);
  assert.deepEqual(projects.map((one) => one.id), ["example-seed-shelf", "example-concert-programme"]);
  for (const one of projects) {
    assert.deepEqual(Object.keys(one), ["id", "title", "stopped", "changed", "returnLabel", "source", "ideas", "updated", "passages"]);
    assert.match(one.updated, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(one.source, /not in git, saved .*; .*not in git/);
    assert.ok(!one.source.includes(root));
  }
});

test("The shelf's own selection is all real notes, each with a way back to its words", () => {
  const { records } = JSON.parse(readFileSync(join(home, "selection.json"), "utf8"));
  assert.ok(records.every((path) => path.startsWith("projects/")), "nothing made up is on the real shelf");
  const { projects } = buildIndex(join(home, "selection.json"));
  assert.equal(projects.length, records.length);
  for (const path of records) {
    const { changed, state } = JSON.parse(readFileSync(join(home, path), "utf8"));
    assert.ok(changed.note, path + " says what changed in its own words, not a commit's");
    assert.ok(state, path + " says what state it is in");
  }
  for (const project of projects) {
    const { id, passages, changed } = project;
    assert.ok(passages.length && changed, id);
    assert.doesNotMatch(JSON.stringify(project), /\/Users\/|\/Volumes\/|ts\.net|@\w+\.\w/, id);
    for (const { path, blocks } of passages) {
      const note = readFileSync(join(home, "..", path), "utf8");
      const [first] = blocks[0].text?.split(" ") ?? blocks[0].items[0].split(" ");
      assert.ok(note.includes(first), path);
    }
  }
});

test("The way back brings the whole linked part, and what is stopped when no other is named", () => {
  const note = "# Shelf\n\n## Stopped\n\nThe **herb** drawer.\n\n- One\n- Two\n\nMore.\n\n## Changed\n\nJars.\n";
  const [one] = buildIndex(world({}, note).selection).projects;
  assert.deepEqual(one.passages, [{ note: "Shelf", heading: "Stopped", path: "note.md", blocks: [{ text: "The herb drawer." }, { items: ["One", "Two"] }, { text: "More." }] }]);
  const [two] = buildIndex(world({ back: ["note.md#changed"] }, note).selection).projects;
  assert.deepEqual(two.passages.map(({ heading }) => heading), ["Changed"]);
  assert.throws(() => buildIndex(world({ back: ["note.md#gone"] }, note).selection), /no heading is #gone/);
});

test("A state is carried as the singers wrote it, and is left out when there is none", () => {
  for (const state of ["under way", "waiting", "resting", "done", "let go"])
    assert.equal(buildIndex(world({ state }).selection).projects[0].state, state);
  assert.equal("state" in buildIndex(world().selection).projects[0], false);
});

test("An id stays when the title and words change", () => {
  const made = world({}, NOTE.replace("herb", "flower"));
  write(join(made.root, "shelf/return.json"), { version: 1, id: "shelf", title: "Renamed", returnLabel: "Open it", stopped: "note.md#stopped", changed: "note.md#changed" });
  const [one] = buildIndex(made.selection).projects;
  assert.deepEqual([one.id, one.title, one.stopped, one.ideas], ["shelf", "Renamed", "The flower drawer is next.", []]);
});

test("A committed note is dated by its commit, and an edit since then is said", () => {
  const made = world({ root: "checkout" }, NOTE);
  const git = (...args) => execFileSync("git", ["-C", made.root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], {
    env: { PATH: process.env.PATH, HOME: made.root, GIT_COMMITTER_DATE: "2020-02-03T12:00:00" },
  });
  write(join(made.root, "shelf/return.json"), { version: 1, id: "shelf", title: "Shelf", returnLabel: "Open it", root: "checkout", stopped: "shelf/note.md#stopped", changed: "shelf/note.md#changed" });
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "Label the note");
  const [committed] = buildIndex(made.selection).projects;
  assert.equal(committed.updated, "2020-02-03");
  assert.match(committed.source, /committed 2020-02-03 at [0-9a-f]+/);
  write(join(made.root, "shelf/return.json"), { version: 1, id: "shelf", title: "Shelf", returnLabel: "Open it", root: "checkout", stopped: "shelf/note.md#stopped", changed: { commits: ["shelf/note.md"] } });
  const [told] = buildIndex(made.selection).projects;
  assert.equal(told.changed, "Label the note.");
  assert.equal(told.updated, "2020-02-03");
  assert.match(told.source, /Changed: commits [0-9a-f]+ to shelf\/note\.md/);
  // A later edit to the note leaves the project's own date alone.
  const record = { version: 1, id: "shelf", title: "Shelf", returnLabel: "Open it", root: "checkout", stopped: "shelf/note.md#stopped" };
  writeFileSync(made.note, NOTE + "\nLater.\n");
  write(join(made.root, "shelf/return.json"), { ...record, changed: { note: "shelf/note.md#changed", commits: ["selection.json"] } });
  const [both] = buildIndex(made.selection).projects;
  assert.equal(both.changed, "Envelopes replaced jars.", "the written sentence shows, and no commit's words");
  assert.equal(both.updated, "2020-02-03", "the date comes from the commits");
  assert.match(both.source, /Changed: shelf\/note\.md#changed, dated by commit [0-9a-f]+ to selection\.json/);
  write(join(made.root, "shelf/return.json"), { ...record, changed: { note: "shelf/note.md#changed" } });
  const [undated] = buildIndex(made.selection).projects;
  assert.deepEqual([undated.changed, undated.updated], ["Envelopes replaced jars.", ""], "a project with only its notes claims no date");
  writeFileSync(made.note, NOTE);
  write(join(made.root, "shelf/return.json"), { version: 1, id: "shelf", title: "Shelf", returnLabel: "Open it", root: "checkout", stopped: "shelf/note.md#stopped", changed: { commits: ["shelf/gone.md"] } });
  assert.throws(() => buildIndex(made.selection), /no commit touches shelf\/gone\.md/);
  write(join(made.root, "shelf/return.json"), { version: 1, id: "shelf", title: "Shelf", returnLabel: "Open it", root: "checkout", stopped: "shelf/note.md#stopped", changed: "shelf/note.md#changed" });
  writeFileSync(made.note, NOTE + "\nMore.\n");
  utimesSync(made.note, new Date(2021, 4, 6, 12), new Date(2021, 4, 6, 12));
  const [edited] = buildIndex(made.selection).projects;
  assert.equal(edited.updated, "2021-05-06");
  assert.match(edited.source, /with uncommitted edits/);
});

test("When only committed words will do, an edited or uncommitted file is refused by name", () => {
  const made = world();
  const git = (...args) => execFileSync("git", ["-C", made.root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { env: { PATH: process.env.PATH, HOME: made.root } });
  const strict = () => buildIndex(made.selection, { committed: true });
  const record = join(made.root, "shelf/return.json");
  assert.throws(strict, /selection\.json: .*isn't committed/, "not in git at all");
  git("init", "-q");
  git("add", ".");
  assert.throws(strict, /selection\.json: .*isn't committed/, "staged is not committed");
  git("commit", "-qm", "Label the shelf");
  assert.equal(strict().projects.length, 1);
  for (const [file, named] of [[made.selection, /selection\.json: .*edited since/], [record, /^Error: shelf\/return\.json: .*edited since/], [made.note, /shelf\/return\.json: link note\.md#stopped: .*edited since/]]) {
    const was = readFileSync(file, "utf8");
    writeFileSync(file, was + "\n");
    assert.throws(strict, named);
    assert.equal(buildIndex(made.selection).projects.length, 1, "the preview stays easy");
    git("add", ".");
    assert.throws(strict, named, "staged is not committed");
    git("reset", "-q");
    // An edit git was told to overlook is still an edit.
    git("update-index", "--assume-unchanged", file);
    assert.throws(strict, named);
    git("update-index", "--no-assume-unchanged", file);
    writeFileSync(file, was);
  }
  git("rm", "-q", "--cached", "shelf/note.md");
  write(join(made.root, ".gitignore"), "note.md\n");
  git("add", ".gitignore");
  git("commit", "-qm", "Stop keeping the note");
  assert.throws(strict, /link note\.md#stopped: .*isn't committed/, "once committed, now ignored");
});

test("A link out of the project, or to a hidden or unexpected file, is refused", () => {
  const made = world();
  write(join(made.root, "private.md"), NOTE);
  write(join(made.root, "shelf/.secret/note.md"), NOTE);
  write(join(made.root, "shelf/note.txt"), NOTE);
  symlinkSync(join(made.root, "private.md"), join(made.root, "shelf/alias.md"));
  symlinkSync(join(made.root, "shelf/.secret/note.md"), join(made.root, "shelf/quiet.md"));
  for (const path of ["../private.md", join(made.root, "private.md"), ".secret/note.md", "note.txt", "alias.md", "quiet.md"]) {
    write(join(made.root, "shelf/return.json"), { version: 1, id: "shelf", title: "Shelf", returnLabel: "Open it", stopped: `${path}#stopped`, changed: "note.md#changed" });
    assert.throws(() => buildIndex(made.selection), /not a plain path|outside|not a Markdown/, path);
  }
});

test("A record missing what the shelf needs is refused", () => {
  for (const [changes, words] of [
    [{ id: undefined }, /needs an "id"/],
    [{ id: "No Good" }, /needs an "id"/],
    [{ title: "" }, /words for "title"/],
    [{ state: "nearly" }, /needs "state" to be one of under way, waiting, resting, done, let go/],
    [{ stopped: undefined }, /"stopped" and "changed"/],
    [{ extra: 1 }, /nothing reads: extra/],
    [{ root: ".." }, /only set "root"/],
    [{ ideas: "note.md" }, /list of links/],
    [{ back: [] }, /"back" to be a list/],
    [{ changed: { commits: "note.md" } }, /"commits" to be a list/],
    [{ changed: {} }, /a "note" link, "commits" or both/],
    [{ changed: { note: "note.md#changed", since: 1 } }, /a "note" link, "commits" or both/],
    [{ changed: { note: "note.md#gone" } }, /no heading is #gone/],
    [{ changed: { commits: ["../note.md"] } }, /plain paths/],
  ])
    assert.throws(() => buildIndex(world(changes).selection), words);
});

test("Two records cannot share an id", () => {
  const made = world();
  cpSync(join(made.root, "shelf"), join(made.root, "copy"), { recursive: true });
  write(made.selection, { version: 1, records: ["shelf/return.json", "copy/return.json"] });
  assert.throws(() => buildIndex(made.selection), /repeats the id shelf/);
});

test("A missing or moved source leaves the earlier index exactly as it was", () => {
  const made = world();
  assert.equal(run(made).status, 0);
  const before = readFileSync(made.out, "utf8");
  for (const [spoil, words] of [
    [() => writeFileSync(made.note, NOTE.replace("## Changed", "## Renamed")), /shelf\/return.json: link note.md#changed: no heading/],
    [() => writeFileSync(made.note, NOTE.replace("Envelopes replaced jars.", "")), /nothing written/],
    [() => rmSync(made.note), /is missing/],
  ]) {
    spoil();
    const { status, stderr } = run(made);
    assert.equal(status, 1);
    assert.match(stderr, words);
    assert.equal(readFileSync(made.out, "utf8"), before);
  }
  assert.ok(!readdirSync(made.root).some((name) => name.endsWith(".part")));
});

test("Check tells a current index from a stale one and writes nothing", () => {
  const made = world();
  assert.equal(run(made, "--check").status, 1);
  assert.ok(!existsSync(made.out));
  assert.equal(run(made).status, 0);
  assert.equal(run(made, "--check").status, 0);
  const before = readFileSync(made.out, "utf8");
  writeFileSync(made.note, NOTE.replace("herb", "flower"));
  assert.match(run(made, "--check").stderr, /out of date/);
  assert.equal(readFileSync(made.out, "utf8"), before);
});

test("A file that is not an index is never written over", () => {
  const made = world();
  writeFileSync(made.out, NOTE);
  const { status, stderr } = run(made);
  assert.equal(status, 1);
  assert.match(stderr, /left alone/);
  assert.equal(readFileSync(made.out, "utf8"), NOTE);
});
