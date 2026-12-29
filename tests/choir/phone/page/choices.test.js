import assert from "node:assert/strict";
import { test } from "node:test";
import { add, answer, collect, look, putBack, seen, withdraw } from "../../../../preview/choices/list.js";

const ask = (more = {}) => ({
  id: "address", by: "Bram", question: "What should a recipe's web address be?", options: ["Its name", "A number"],
  suggests: "Its name", why: "People can read it.", carriesOn: "Printing.", waits: "Sharing.", ...more,
});
const listed = (...asks) => asks.reduce((list, one) => add(list, one).list, []);
const ids = (all) => all.map((one) => one.id);

test("A choice joins the list only with a suggestion, what carries on and what waits", () => {
  assert.deepEqual(ids(look(listed(ask())).open), ["address"]);
  for (const part of ["question", "suggests", "why", "carriesOn", "waits"])
    assert.match(add([], ask({ [part]: "" })).problem, /needs/, part);
  assert.match(add([], ask({ options: ["Its name"] })).problem, /two/);
  assert.match(add([], ask({ suggests: "Something else" })).problem, /options/);
});

test("Two singers asking the same thing make one choice, in the first one's words", () => {
  const { list, joined } = add(listed(ask()), ask({ by: "Ilse", question: "Name or number?" }));
  assert.equal(joined, true);
  assert.deepEqual(look(list).open.map((one) => [one.question, one.askers]), [[ask().question, ["Bram", "Ilse"]]]);
  const chosen = answer(list, "address", { choice: "A number" }, 1).list;
  assert.deepEqual([collect(chosen, "Bram"), collect(chosen, "Ilse")].map(({ answers }) => answers[0].choice), ["A number", "A number"]);
});

test("Silence and not now never reach a singer as a choice", () => {
  const list = listed(ask());
  assert.deepEqual(collect(list, "Bram").answers, []);
  const later = answer(list, "address", { later: true }, 1).list;
  assert.deepEqual(ids(look(later).away), ["address"]);
  assert.deepEqual(collect(later, "Bram").answers, []);
  assert.deepEqual(ids(look(putBack(later, "address").list).open), ["address"]);
});

test("Her own words go back as they are, and count as no option", () => {
  const { list } = answer(listed(ask()), "address", { words: "  Neither. Use the season.\n" }, 1);
  assert.deepEqual(collect(list, "Bram").answers, [{ id: "address", question: ask().question, words: "Neither. Use the season." }]);
  assert.ok(answer(listed(ask()), "address", { words: "  " }, 1).problem);
  assert.ok(answer(listed(ask()), "address", { choice: "Made up" }, 1).problem);
});

test("She can change an answer until a singer has it", () => {
  const list = answer(listed(ask()), "address", { choice: "Its name" }, 1).list;
  assert.deepEqual(ids(look(putBack(list, "address").list).open), ["address"]);
  const taken = collect(list, "Bram").list;
  assert.match(putBack(taken, "address").problem, /already/);
  assert.deepEqual(collect(taken, "Bram").answers, [], "an answer is given once");
});

test("A question that changed can't take an answer to the old one", () => {
  const list = add(listed(ask()), ask({ waits: "Sharing and printing." })).list;
  assert.match(answer(list, "address", { choice: "Its name" }, 1).problem, /changed/);
  assert.equal(answer(list, "address", { choice: "Its name" }, 2).problem, undefined);
});

test("A singer can take a choice back only when it is gone or she already said, never for waiting", () => {
  const said = withdraw(listed(ask()), "address", "Bram", { said: "In March: always the name." }).list;
  assert.deepEqual([look(said).open, look(said).gone.map((one) => one.back)], [[], [{ said: "In March: always the name." }]]);
  assert.deepEqual(look(withdraw(listed(ask()), "address", "Bram", { gone: "There are no web pages now." }).list).open, []);
  assert.ok(answer(said, "address", { choice: "Its name" }, 1).problem);
  assert.deepEqual(look(seen(said)).gone, []);
  for (const reason of ["No answer yet, so I chose.", {}, { gone: " " }, { said: "" }, { chose: "Its name" }, undefined])
    assert.ok(withdraw(listed(ask()), "address", "Bram", reason).problem, JSON.stringify(reason));
  assert.ok(withdraw(listed(ask()), "address", "Ilse", { gone: "Not mine." }).problem, "only a singer who asked");
  const hers = answer(listed(ask()), "address", { choice: "A number" }, 1).list;
  assert.ok(withdraw(hers, "address", "Bram", { gone: "Never mind." }).problem);
  const lasting = listed(ask({ lasts: "It is printed on cards." }));
  assert.match(withdraw(lasting, "address", "Bram", { said: "In March." }).problem, /lasts/);
  assert.equal(withdraw(lasting, "address", "Bram", { gone: "No cards now." }).problem, undefined);
});

test("Asking again never undoes not now", () => {
  const later = answer(listed(ask()), "address", { later: true }, 1).list;
  assert.deepEqual(add(later, ask()).list, later, "the same words change nothing");
  const { away, open } = look(add(later, ask({ why: "It is shorter." })).list);
  assert.deepEqual([open, away.map((one) => one.changed)], [[], [true]]);
  assert.deepEqual(look(add(later, ask({ by: "Ilse", waits: "The menu." })).list).open, []);
  assert.equal(answer(add(listed(ask()), ask()).list, "address", { choice: "Its name" }, 1).problem, undefined);
});

test("A second singer's stakes are shown, and a different question is kept apart", () => {
  const { list } = add(listed(ask()), ask({ by: "Ilse", waits: "The menu.", lasts: "Printed on every card." }));
  assert.deepEqual(look(list).open[0].also, [{ by: "Ilse", waits: "The menu.", lasts: "Printed on every card." }]);
  assert.match(answer(list, "address", { choice: "Its name" }, 1).problem, /changed/);
  assert.match(add(listed(ask()), ask({ by: "Ilse", options: ["Its name", "None"] })).problem, /own name/);
});

test("A singer who asks after the answer still finds it, unless it adds a lasting effect", () => {
  const { list } = collect(answer(listed(ask()), "address", { choice: "Its name" }, 1).list, "Bram");
  assert.equal(collect(add(list, ask({ by: "Ilse" })).list, "Ilse").answers[0].choice, "Its name");
  assert.match(add(list, ask({ by: "Ilse", lasts: "Printed." })).problem, /before/);
});
