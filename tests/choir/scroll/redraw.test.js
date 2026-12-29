import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./window.js";

test("Scrolling 60 replies reuses prepared Markdown, never another conversation's window", async () => {
  const items = Array.from({length:60}, (_, i) => ({
    role: "agent", text: "**Reply " + i + "** " + "a long line of words ".repeat(80),
  }));
  const pages = { t1: { path:"/a",items } };
  const at = await open(pages);
  try {
    await at.look("t1");
    const first = at.state().replyWindow.entries;
    assert.equal(first.size, 60);
    const last = first.get(items[59].text);
    await at.wheel(-900);
    assert.equal(at.state().replyWindow.entries, first);
    at.press("latest");
    await at.pass(800);
    pages.t1 = {path:"/a", items:[...items.slice(1),{role:"agent",text:"newest"}]};
    await at.pass(4000);
    const next = at.state().replyWindow.entries;
    assert.equal(next.size,60);
    assert.equal(next.get(items[59].text), last);
    assert.ok(!next.has(items[0].text));
    pages.t1 = {path:"/b",items:[items[59]]};
    await at.pass(4000);
    assert.notEqual(at.state().replyWindow.entries.get(items[59].text),last);
  } finally {
    at.close();
  }
});

test("Switching away mid-format never publishes part of the previous conversation", async () => {
  const items = Array.from({ length: 60 }, (_, i) => ({
    role: "agent", text: i + " long reply ".repeat(300),
  }));
  const at = await open({ t1: { path: "/a", items }, t2: { path: "/b", items: [] } });
  try {
    await at.look("t1", 1000);
    const previous = at.state();
    assert.ok(previous.loading);
    await at.look("t2");
    assert.equal(at.state().history.path, "/b");
    assert.ok(!previous.history);
    assert.ok(!previous.prepared);
    await at.look("t1", 6000);
    assert.equal(at.state().replyWindow.entries.size, 60);
  } finally {
    at.close();
  }
});

test("A stalled read expires and its late failure cannot erase newer replies", async () => {
  const pages = { t1: { path: "/a", items: [{ role: "agent", text: "old" }] } };
  const at = await open(pages);
  try {
    await at.look("t1");
    const slow = Promise.withResolvers();
    pages.t1 = slow.promise;
    await at.pass(2000);
    assert.ok(at.state().loading);
    pages.t1 = { path: "/a", items: [{ role: "agent", text: "fresh" }] };
    await at.pass(12000);
    assert.equal(at.state().history.items[0].text, "fresh");
    slow.reject(new Error("late failure"));
    await at.pass(100);
    assert.equal(at.state().history.items[0].text, "fresh");
  } finally {
    at.close();
  }
});

test("Returning to a tab reads immediately and ignores a late success", async () => {
  const page = (text) => ({ path: "/a", items: [{ role: "agent", text }] });
  const pages = { t1: page("old"), t2: page("other") };
  const at = await open(pages);
  try {
    await at.look("t1");
    const slow = Promise.withResolvers();
    pages.t1 = slow.promise;
    await at.pass(2000);
    assert.ok(at.state().loading);
    await at.look("t2", 500);
    pages.t1 = page("fresh");
    await at.look("t1", 500);
    assert.equal(at.state().history.items[0].text, "fresh");
    slow.resolve(page("stale"));
    await at.pass(100);
    assert.equal(at.state().history.items[0].text, "fresh");
  } finally {
    at.close();
  }
});

test("A slow retry gets enough time to finish", async () => {
  const pages = { t1: { path: "/a", items: [] } };
  const at = await open(pages);
  try {
    await at.look("t1");
    let reads = 0;
    const slow = Promise.withResolvers();
    Object.defineProperty(pages, "t1", { get() {
      reads++;
      return slow.promise;
    } });
    await at.pass(23000);
    assert.equal(reads, 2);
    slow.resolve({ path: "/a", items: [{ role: "agent", text: "caught up" }] });
    await at.pass(100);
    assert.equal(at.state().history.items[0].text, "caught up");
  } finally {
    at.close();
  }
});
