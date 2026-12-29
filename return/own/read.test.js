import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readOwn } from "./read.js";
import { write, world } from "./made-up.js";

const cli = fileURLToPath(new URL("read.js", import.meta.url));
const change = (made, changes, at = 0) => {
  const next = structuredClone(made.selection);
  Object.assign(next.projects[at], changes);
  made.select(next);
};

test("Chosen projects can share a wiki and reach into another home", () => {
  const made = world(), { projects, problems } = readOwn(made.folder);
  assert.deepEqual(problems, []);
  const [garden, quilt] = projects;
  assert.deepEqual([garden.id, garden.state, garden.title], ["pretend-garden", "under way", "The pretend garden"]);
  assert.equal(garden.stopped, "The beans are up, and the trellis is half built. See the shop.");
  assert.equal(garden.changed, "You moved the trellis to the sunny wall.");
  assert.equal(garden.updated, "2020-02-03");
  assert.deepEqual(garden.passages[0].blocks, [{ text: "Look at the bean bed first." }, { items: ["Then the trellis", "Then the kettle"] }]);
  assert.deepEqual(quilt.ideas, ["A pocket for a button", "Stars on the back"]);
});

test("Each says which home, note, heading and revision its words came from", () => {
  const [garden, quilt] = readOwn(world().folder).projects;
  assert.match(garden.source, /Stopped: wiki:home\/garden\.md#where-this-stands/);
  assert.match(garden.source, /wiki:home\/garden\.md committed 2020-02-03 at [0-9a-f]+/);
  assert.match(quilt.source, /Ideas: studio:ideas\.md#quilt/);
  assert.match(quilt.source, /studio:ideas\.md not in git, saved /);
  assert.equal(garden.passages[0].path, "wiki:home/garden.md");
});

test("Only the chosen parts leave, and never where a home is", () => {
  const made = world(), { projects } = readOwn(made.folder), all = JSON.stringify(projects);
  assert.doesNotMatch(all, /SECRET|shop\.example/);
  assert.ok(!all.includes(made.root));
  for (const one of projects)
    assert.deepEqual(Object.keys(one).sort(), ["changed", "id", "ideas", "mark", "passages", "returnLabel", "source", "state", "stopped", "title", "updated"]);
  // The browser keeps this to tell when something is new, in place of the words.
  assert.match(projects[0].mark, /^[0-9a-f]{16}$/);
  write(join(made.wiki, "home/garden.md"), readFileSync(join(made.wiki, "home/garden.md"), "utf8").replace("sunny", "shady"));
  assert.notEqual(readOwn(made.folder).projects[0].mark, projects[0].mark);
});

test("With nothing chosen there is nothing to show, and looking makes nothing", () => {
  const { root } = world();
  assert.deepEqual(readOwn(join(root, "nowhere")), { projects: [], problems: [] });
  mkdirSync(join(root, "empty"), { mode: 0o700 });
  assert.deepEqual(readOwn(join(root, "empty")), { projects: [], problems: [] });
});

test("One project that can't be read leaves the others, and says why only on this Mac", () => {
  for (const [changes, why] of [
    [{ stopped: "wiki:home/gone.md#x" }, /pretend-garden: link wiki:home\/gone\.md#x: is missing/],
    [{ stopped: "wiki:../studio/ideas.md#quilt" }, /plain path inside/],
    [{ stopped: "/etc/hosts.md#x" }, /name of a home/],
    [{ stopped: "home/garden.md#money" }, /name of a home/],
    [{ stopped: "attic:garden.md#x" }, /name of a home/],
    [{ stopped: "constructor:garden.md#x" }, /name of a home/],
    [{ stopped: "wiki:.git/config.md#x" }, /plain path/],
    [{ stopped: "wiki:home/garden.md" }, /name a heading/],
    [{ back: ["wiki:home/garden.md"] }, /name a heading/],
    [{ stopped: "wiki:home/garden.md##money" }, /name a heading/],
    [{ stopped: "wiki:home/garden.md##" }, /name a heading/],
    [{ stopped: "wiki:home/garden.md#" }, /name a heading/],
    [{ stopped: "wiki:home/garden.md#where-this-stands#money" }, /name a heading/],
    [{ back: ["wiki:home/garden.md##"] }, /name a heading/],
    [{ ideas: ["wiki:home/garden.md##"] }, /name a heading/],
    [{ changed: { note: "wiki:home/garden.md##" } }, /name a heading/],
    [{ changed: { commits: ["wiki:home/garden.md"] } }, /needs a "note"/],
    [{ changed: { note: "wiki:home/garden.md#what-changed-last", commits: ["wiki:home", "studio:ideas.md"] } }, /one home/],
    [{ root: "checkout" }, /nothing reads: root/],
    [{ id: "pretend-quilt" }, /repeats the id/],
    [{ id: "chorale-green-room" }, /repeats the id/],
  ]) {
    const made = world();
    change(made, changes);
    const { projects, problems } = readOwn(made.folder);
    assert.equal(projects.length, 1, JSON.stringify(changes));
    assert.equal(problems.length, 1);
    assert.match(problems[0], why);
  }
});

/** The first project alone, from a note whose chosen part is followed by `next`. */
function after(next) {
  const made = world();
  write(join(made.wiki, "home/one.md"), "# Title\n\n## Open\n\nChosen words.\n\n" + next);
  const link = "wiki:home/one.md#open";
  made.select({ ...made.selection, projects: [{ id: "one", title: "One", returnLabel: "Look", stopped: link, changed: { note: link }, ideas: [link], back: [link] }] });
  return readOwn(made.folder);
}

test("A part never runs on under a heading that was not chosen", () => {
  for (const next of [
    "Money\n-----\n\nSECRET", "Money\n=\n\nSECRET", "Two lines\nof Money\n  ---\n\nSECRET", "Money\r\n-----\r\n\r\nSECRET",
    " ## Money\n\nSECRET", "   ## Money\n\nSECRET", "##Money\n\nSECRET", "##\n\nSECRET", "- ## Money\n\n  SECRET", "> ## Money\n>\n> SECRET", "> Money\n> ---\n>\n> SECRET",
    "<h2>Money</h2>\n\nSECRET", "<H2 class='a'>Money</H2>\n\nSECRET", "<div><h3\n>Money</h3></div>\n\nSECRET",
    // Code the parser would close in the wrong place hides the heading after it.
    "````\n```\n````\n\n## Money\n\n```\ncode\n```\n\nSECRET", "```one``` line\n\n## Money\n\n```\n\nSECRET", "```\n```js\n```\n\n## Money\n\n```\n\nSECRET",
    "```\n<!-- code\n```\n\n## Money\n\nWords. -->\n\nSECRET", "```\nnever closed\n\n## Money\n\nSECRET",
  ]) {
    const { projects, problems } = after(next);
    assert.deepEqual(projects, [], next);
    assert.match(problems[0], /^one: link wiki:home\/one\.md#open: has (a heading|code)/, next);
    assert.doesNotMatch(problems[0], /Money|SECRET/);
  }
});

test("Ordinary notes still show, and stop at the next heading", () => {
  for (const next of [
    "## Money\n\nSECRET", "---\n\n## Money\n\nSECRET", "## Money\n---\nSECRET", "```sh\n# a comment\n## another\n```\n\n## Money\n\nSECRET",
    "~~~\n```\n~~~\n\n## Money\n\nSECRET", "<!-- a note to self -->\n\n## Money\n\nSECRET", "- One\n- Two\n\n***\n\n## Money\n\nSECRET",
  ]) {
    const { projects, problems } = after(next);
    assert.deepEqual(problems, [], next);
    assert.match(JSON.stringify(projects), /Chosen words/);
    assert.doesNotMatch(JSON.stringify(projects), /SECRET|comment|self/, next);
  }
});

test("Tables are left out, with or without lines at their edges", () => {
  for (const table of ["| a | b |\n|---|---|\n| SECRET | 2 |", "a | b\n--- | ---\nSECRET | 2\nSECRET", "SECRET | b\n:-- | --:\n1 | 2", "> a | b\n> --- | ---\n> SECRET | 2"]) {
    const { projects, problems } = after(table + "\n\nLater words.\n\n## Money\n\nSECRET");
    assert.deepEqual(problems, [], table);
    assert.doesNotMatch(JSON.stringify(projects), /SECRET/, table);
    assert.match(JSON.stringify(projects), /Later words/);
  }
  assert.doesNotMatch(JSON.stringify(after("a | b\n--- | ---\n1 | 2\n## Money\nSECRET").projects), /SECRET/, "a heading right under a table still ends the part");
});

test("A link in a home that leads out of it is refused", () => {
  const made = world();
  symlinkSync(join(made.studio, "ideas.md"), join(made.wiki, "home/alias.md"));
  change(made, { stopped: "wiki:home/alias.md#quilt" });
  assert.match(readOwn(made.folder).problems[0], /leads outside/);
});

test("A selection others can open, a link in its place, or a mistake in it stops everything", () => {
  const stops = (spoil, why) => {
    const made = world();
    spoil(made);
    assert.throws(() => readOwn(made.folder), why);
  };
  stops(({ file }) => chmodSync(file, 0o640), /isn't private/);
  stops(({ folder }) => chmodSync(folder, 0o755), /isn't private/);
  stops(({ root, file }) => (renameSync(file, join(root, "real.json")), symlinkSync(join(root, "real.json"), file)), /isn't private/);
  stops(({ root, folder }) => (renameSync(folder, join(root, "real")), symlinkSync(join(root, "real"), folder)), /isn't private/);
  stops(({ select }) => select("{"), /not valid JSON/);
  stops(({ select, selection }) => select({ ...selection, version: 2 }), /version 1/);
  stops(({ select, selection }) => select({ ...selection, homes: { wiki: "wiki" } }), /whole path/);
  stops(({ select, selection }) => select({ ...selection, homes: { "Bad name": "/tmp" } }), /whole path/);
  stops(({ select, selection }) => select({ ...selection, projects: {} }), /"projects" list/);
  stops(({ select, selection }) => select({ ...selection, extra: 1 }), /nothing reads: extra/);
});

test("On this Mac, a check names what will show and what won't, without the words", () => {
  const made = world();
  rmSync(join(made.wiki, "shared/quilt.md"));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", env: { ...process.env, CHORALE_SHELF: made.folder } });
  const { stdout, stderr, status } = run();
  assert.equal(status, 1);
  assert.match(stdout, /^Will show: pretend-garden$/m);
  assert.match(stderr, /pretend-quilt: link wiki:shared\/quilt\.md#stopped: is missing/);
  assert.doesNotMatch(stdout, /beans/);
  const sent = JSON.parse(run("--json").stdout);
  assert.deepEqual(Object.keys(sent), ["projects", "unread"]);
  assert.equal(sent.unread, 1);
  assert.equal(sent.projects.length, 1);
});
