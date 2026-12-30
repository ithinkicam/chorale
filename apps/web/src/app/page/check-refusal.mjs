// What a refusal does to everything read in private, with the room, the projects and a margin all being read at once. No page
// here does that yet. Nothing is asked of a server: each answer is made up.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

let vite, queryClient, Refused, QueryObserver, MutationObserver;
before(async () => {
  const root = fileURLToPath(new URL("../../..", import.meta.url));
  vite = await createServer({ root, configFile: false, appType: "custom", logLevel: "error", resolve: { alias: { "@": root + "src" } }, server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } });
  ({ queryClient } = await vite.ssrLoadModule("/src/query-client.ts"));
  ({ Refused } = await vite.ssrLoadModule("/src/app/live-adapter.ts"));
  ({ QueryObserver, MutationObserver } = await import("@tanstack/react-query"));
});
after(() => vite?.close());

const soon = (ms = 150) => new Promise((done) => setTimeout(done, ms));
/** Reads the room, both shelves and the singers, each answered by `say(name)`. */
function reading(say) {
  const client = queryClient(), asked = {}, stops = [];
  const read = (...queryKey) => {
    const name = queryKey.join(" ");
    asked[name] = 0;
    const observer = new QueryObserver(client, { queryKey, retry: false, staleTime: 0, gcTime: 0, queryFn: async () => (asked[name]++, say(name, asked[name])) });
    stops.push(observer.subscribe(() => {}));
    return observer;
  };
  const all = { room: read("room"), ours: read("projects", "chorale"), others: read("projects", "elsewhere"), margin: read("margin", "pretend-kettle"), other: read("margin", "pretend-quilt"), singers: read("talk", "singers") };
  return { client, asked, all, held: () => [all.room, all.ours, all.others, all.margin].map((one) => one.getCurrentResult().data), stop: () => (stops.forEach((stop) => stop()), client.clear()) };
}

test("a refusal with the room, the projects and a margin all open is asked about once, not round and round", async () => {
  let allow = true;
  const { client, asked, held, stop } = reading(async (name) => {
    await soon(5);
    if (!allow) throw new Refused(403);
    return name;
  });
  await soon();
  assert.deepEqual(held(), ["room", "projects chorale", "projects elsewhere", "margin pretend-kettle"]);
  const before = { ...asked };
  allow = false;
  await client.invalidateQueries({ queryKey: ["room"] });
  await soon(300);
  stop();
  assert.deepEqual(held(), [undefined, undefined, undefined, undefined]);
  for (const name in asked) assert.ok(asked[name] - before[name] <= 2, `${name} was asked ${asked[name] - before[name]} times`);
});

test("one that never allowed anything stops asking too", async () => {
  const { asked, stop } = reading(async () => {
    await soon(5);
    throw new Refused(403);
  });
  await soon(400);
  stop();
  for (const name in asked) assert.ok(asked[name] <= 4, `${name} was asked ${asked[name]} times`);
});

test("a change refused by itself takes everything away, and what is still allowed comes back", async () => {
  const { client, held, stop } = reading(async (name, times) => (await soon(times > 1 ? 60 : 5), name));
  await soon();
  await new MutationObserver(client, { mutationFn: async () => { throw new Refused(403); } }).mutate().catch(() => {});
  assert.deepEqual(held(), [undefined, undefined, undefined, undefined]);
  await soon(200);
  assert.deepEqual(held(), ["room", "projects chorale", "projects elsewhere", "margin pretend-kettle"]);
  stop();
});

test("something still on its way when another is refused is asked for again, and its old answer is dropped", async () => {
  const { client, held, stop } = reading(async (name, times) => {
    await soon(times > 1 || name === "talk singers" ? 20 : 120);
    if (name === "talk singers") throw new Refused(403);
    return `${name} ${times}`;
  });
  await soon(110);
  assert.deepEqual(held(), ["room 2", "projects chorale 2", "projects elsewhere 2", "margin pretend-kettle 2"]);
  await soon(150);
  assert.deepEqual(held(), ["room 2", "projects chorale 2", "projects elsewhere 2", "margin pretend-kettle 2"]);
  client.clear();
  stop();
});

test("margins refused by themselves are asked about once, though the projects still answer", async () => {
  let allow = true;
  const { client, asked, held, stop } = reading(async (name) => {
    await soon(5);
    if (!allow && name.startsWith("margin")) throw new Refused(403);
    return name;
  });
  await soon();
  const before = { ...asked };
  allow = false;
  await client.invalidateQueries({ queryKey: ["margin"] });
  await soon(300);
  stop();
  assert.deepEqual(held(), ["room", "projects chorale", "projects elsewhere", undefined]);
  for (const name in asked) assert.ok(asked[name] - before[name] <= 3, `${name} was asked ${asked[name] - before[name]} times`);
});

test("a second refusal before the projects have answered still gives the margin back", async () => {
  const { client, held, stop } = reading(async (name, times) => (await soon(times > 1 ? 60 : 5), name));
  await soon();
  const refuse = () => new MutationObserver(client, { mutationFn: async () => { throw new Refused(403); } }).mutate().catch(() => {});
  await refuse();
  await soon(20);
  await refuse();
  await soon(300);
  assert.deepEqual(held(), ["room", "projects chorale", "projects elsewhere", "margin pretend-kettle"]);
  stop();
});

test("a margin isn't asked for while the projects can't be read", async () => {
  let down = false;
  const { client, asked, stop } = reading(async (name) => {
    await soon(5);
    if (down) throw new Refused(502);
    return name;
  });
  await soon();
  down = true;
  const before = asked["margin pretend-kettle"];
  await new MutationObserver(client, { mutationFn: async () => { throw new Refused(403); } }).mutate().catch(() => {});
  await soon(200);
  assert.equal(asked["margin pretend-kettle"], before);
  stop();
});

test("a margin still being read when access is refused isn't left reading when the projects then can't answer", async () => {
  let down = false;
  const { client, all, stop } = reading(async (name, times) => {
    if (down) throw new Refused(502);
    await soon(name.startsWith("margin") && times > 1 ? 5000 : 5);
    return name;
  });
  await soon();
  void client.invalidateQueries({ queryKey: ["margin", "pretend-kettle"] });
  await soon(20);
  assert.equal(all.margin.getCurrentResult().fetchStatus, "fetching");
  down = true;
  await new MutationObserver(client, { mutationFn: async () => { throw new Refused(403); } }).mutate().catch(() => {});
  await soon(100);
  const { data, fetchStatus } = all.margin.getCurrentResult();
  assert.deepEqual([data, fetchStatus], [undefined, "idle"]);
  stop();
});

test("gone home is put away with an error on another refusal, never re-asked or left reading", async () => {
  const { client, asked, stop } = reading(async (name, times) => {
    await soon(name === "away" && times > 1 ? 5000 : 5);
    return name;
  });
  const away = new QueryObserver(client, { queryKey: ["away"], retry: false, staleTime: 0, gcTime: 0, queryFn: async () => (asked.away = (asked.away ?? 0) + 1, await soon(asked.away > 1 ? 5000 : 5), "away") });
  const off = away.subscribe(() => {});
  await soon();
  assert.equal(away.getCurrentResult().data, "away");
  assert.equal(asked.away, 1);
  // First refusal clears loaded data without re-asking.
  await new MutationObserver(client, { mutationFn: async () => { throw new Refused(403); } }).mutate().catch(() => {});
  await soon(50);
  assert.equal(away.getCurrentResult().data, undefined);
  assert.equal(away.getCurrentResult().fetchStatus, "idle");
  assert.equal(away.getCurrentResult().error?.status, 403);
  assert.equal(asked.away, 1);
  // Second refusal cancels an in-flight look without re-asking or sticking on fetching.
  void away.refetch();
  await soon(20);
  assert.equal(away.getCurrentResult().fetchStatus, "fetching");
  assert.equal(asked.away, 2);
  await new MutationObserver(client, { mutationFn: async () => { throw new Refused(403); } }).mutate().catch(() => {});
  await soon(80);
  assert.equal(away.getCurrentResult().data, undefined);
  assert.equal(away.getCurrentResult().fetchStatus, "idle");
  assert.equal(away.getCurrentResult().error?.status, 403);
  assert.equal(asked.away, 2);
  off();
  stop();
});

test("an open profile goes with a refusal met elsewhere, says so, and adds no asking of its own", async () => {
  const { client, held, stop } = reading(async (name) => (await soon(5), name));
  let looks = 0;
  const profile = new QueryObserver(client, { queryKey: ["talk-profile", "t9"], retry: false, gcTime: 0, queryFn: async () => (looks++, await soon(looks > 1 ? 100 : 5), "command " + looks) });
  const leave = profile.subscribe(() => {});
  await soon();
  assert.equal(profile.getCurrentResult().data, "command 1");
  void profile.refetch();
  await new MutationObserver(client, { mutationFn: async () => { throw new Refused(403); } }).mutate().catch(() => {});
  assert.deepEqual([profile.getCurrentResult().data, profile.getCurrentResult().error?.status], [undefined, 403]);
  await soon(200);
  assert.deepEqual([profile.getCurrentResult().data, looks], [undefined, 2], "the answer on its way never lands");
  assert.deepEqual(held(), ["room", "projects chorale", "projects elsewhere", "margin pretend-kettle"]);
  await profile.refetch();
  assert.equal(profile.getCurrentResult().data, "command 3");
  leave();
  stop();
});
