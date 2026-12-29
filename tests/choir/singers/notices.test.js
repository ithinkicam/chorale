import { test } from "node:test";
import assert from "node:assert/strict";
import { nameNotice as nameFrom, noticeAgent, noticeBoard } from "../../../native/notice/notices.js";
import { roster } from "../../../shared/choir/roster.js";

const nameNotice = (given, agents, people) =>
  nameFrom(given, roster(agents, people).rows);

const face = { skin: 1, hair: 2, style: 3, glasses: false, beard: false, moustache: false };
const seated = (name, more = {}) => ({
  people: { p1: { name, face, app: "claude-code", sessions: [], first: 0, last: 0 } },
  seats: { t1: { person: "p1", session: null, pid: 1, ...more } },
  past: [],
});
const agent = (address = "t1", app = "claude-code", name = "Claude Code") => ({
  address,
  app,
  status: "working",
  program: { key: app, name },
});
const notice = (terminal = "t1", more = {}) => ({
  title: "Claude Code finished",
  body: "Home / 2",
  level: "info",
  action: { name: "agent.focus", args: { terminal } },
  overlay: "o1",
  ...more,
});

test("A finished notice names the singer and keeps the program and place", () => {
  const named = nameNotice(notice(), [agent("t2"), agent()], seated("Rowan"));
  assert.deepEqual([named.who, named.what], ["Rowan", "finished"]);
  assert.equal(named.body, "Claude Code · Home / 2");
  assert.deepEqual(named.action, { name: "agent.focus", args: { terminal: "t1" } });
  const asking = notice("t1", { title: "Claude Code needs you", level: "error" });
  const { who, what } = nameNotice(asking, [agent()], seated("Rowan"));
  assert.deepEqual([who, what], ["Rowan", "needs you"]);
  const long = "Bartholomew".repeat(3);
  assert.equal(nameNotice(notice(), [agent()], seated(long)).who, long);
});

test("A notice names the singer when Herdr calls the terminal by a name of its own", () => {
  const said = (title, people = seated("Rowan")) => {
    const { who, what, body } = nameNotice(notice("t1", { title, body: "~ / 4" }), [agent()], people);
    return [who, what, body];
  };
  assert.deepEqual(said("choir-events finished"), ["Rowan", "finished", "Claude Code · ~ / 4"]);
  assert.deepEqual(said("choir-events needs you"), ["Rowan", "needs you", "Claude Code · ~ / 4"]);
  // The name may hold the same words, or the program's.
  assert.deepEqual(said("Claude Code helper finished"), ["Rowan", "finished", "Claude Code · ~ / 4"]);
  assert.deepEqual(said("half finished finished"), ["Rowan", "finished", "Claude Code · ~ / 4"]);
  // Nobody sits there, or it isn't an agent's news.
  assert.deepEqual(said("choir-events finished", {}), ["choir-events", "finished", "~ / 4"]);
  for (const title of ["choir-events", "finished", "choir-events unfinished", "choir-events finished early"])
    assert.deepEqual(said(title), [title, "", "~ / 4"], title);
});

test("A notice keeps Herdr's words when nobody is known to sit there", () => {
  const same = (given, agents, people) => {
    const { who, what, body } = nameNotice(given, agents, people);
    assert.equal([who, what].filter(Boolean).join(" "), given.title);
    assert.equal(body, given.body);
  };
  same(notice(), [agent()], undefined);
  same(notice(), [agent()], {});
  same(notice(), [], seated("Rowan"));
  same(notice("t9"), [agent(), agent("t9")], seated("Rowan"));
  same(notice(), [agent()], seated("Rowan", { unsure: true }));
  same(notice(), [agent("t1", "codex", "Codex")], seated("Rowan"));
  same(notice("t1", { title: "Something else" }), [agent()], seated("Rowan"));
});

test("A notice keeps the name of who was singing when it arrived", () => {
  const board = noticeBoard({ now: () => 0 });
  board.look();
  const people = seated("Rowan");
  board.post(nameNotice(notice(), [agent()], people));
  people.people.p1.name = "Wren";
  assert.equal(board.showing().shown[0].who, "Rowan");
});

test("Only a notice that leads to an agent is moved", () => {
  assert.equal(noticeAgent(notice()), "t1");
  for (const other of [{}, null, { action: { name: "app.settings" } }, { action: { name: "agent.focus" } }])
    assert.equal(noticeAgent(other), null);
});

test("A notice is refused unless the copy that draws them looked lately", () => {
  let time = 0;
  const board = noticeBoard({ now: () => time });
  assert.equal(board.post(notice()), false);
  assert.equal(board.look(), false);
  time = 1500;
  assert.equal(board.post(notice()), true);
  time = 1501;
  assert.equal(board.post(notice("t2")), false);
  assert.deepEqual(board.showing().shown.map(noticeAgent), ["t1"]);
});

test("An agent has one notice at a time, and each goes when its time is up", () => {
  let time = 0;
  const board = noticeBoard({ now: () => time });
  board.look();
  board.post(notice());
  assert.equal(board.look(), true);
  assert.equal(board.look(), false);
  time = 3000;
  board.look();
  board.post(notice("t2"));
  board.post(notice("t1", { title: "Claude Code needs you", level: "error" }));
  assert.deepEqual(board.showing().shown.map((n) => [noticeAgent(n), n.title]), [
    ["t1", "Claude Code needs you"],
    ["t2", "Claude Code finished"],
  ]);
  board.look();
  time = 10999;
  assert.equal(board.look(), false);
  assert.equal(board.showing().shown.length, 2);
  time = 11000;
  assert.equal(board.look(), true);
  assert.equal(board.showing().shown.length, 0);
});

test("A crowd of notices shows who needs Cami first and counts the rest", () => {
  const board = noticeBoard({ now: () => 0 });
  board.look();
  board.post(notice("t1", { level: "error" }));
  for (const t of ["t2", "t3", "t4", "t5"]) board.post(notice(t));
  const { shown, more } = board.showing();
  assert.deepEqual(shown.map(noticeAgent), ["t1", "t5", "t4"]);
  assert.equal(more, 2);
  board.drop(shown[0].id);
  assert.deepEqual(board.showing().shown.map(noticeAgent), ["t5", "t4", "t3"]);
});
