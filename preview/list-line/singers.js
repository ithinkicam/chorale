// Stands in for the Mac. Every singer is made up, and nothing leaves the page.
const madeUp = (() => {
  const work = ["supper plan", "hymn list", "tea rota", "robes", "seating", "programme", "candles", "biscuits"];
  const agents = ["Wren", "Rook", "Lark", "Finch", "Moss", "Ilse", "Sage", "Fern"].map((name, i) => ({
    address: "t" + (i + 2), name, app: "claude-code", face: "api/faces/" + name.toLowerCase() + ".svg",
    status: i % 3 === 2 ? "done" : "working", where: "~ / " + work[i],
  }));
  const world = { agents, looks: 0 };
  const named = (name) => agents.find((a) => a.name === name);
  world.need = (name) =>
    Object.assign(named(name), {
      status: "blocked",
      request: { id: crypto.randomUUID().replaceAll("-", ""), heading: name + " is asking for permission", text: name + " wants to move a made-up candle.", cut: false, choices: ["Yes", "No"] },
    });
  world.answer = (name) => Object.assign(named(name), { status: "working", request: undefined });
  const json = (value) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
  window.fetch = async (url, { method, body } = {}) => {
    const path = String(url).split("?")[0];
    if (path === "api/agents") {
      world.looks++;
      return json({ agents });
    }
    if (path === "api/room") return json({ notes: [], more: false });
    const agent = agents.find((a) => path === "api/agents/" + a.address);
    if (!agent) return new Response("", { status: 404 });
    if (method === "POST") {
      if (JSON.parse(body).answer) world.answer(agent.name);
      return json({ ok: true, outcome: "moved" });
    }
    return json({ ...agent, turns: [{ by: agent.name, text: "This is a made-up conversation. Nothing you type here is sent." }], key: "made-up", draftKey: "made-up-" + agent.address, canSend: false, transcript: true });
  };
  const source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
  Object.defineProperty(HTMLImageElement.prototype, "src", {
    ...source,
    set(value) {
      source.set.call(this, madeUpFaces[/^api\/faces\/(\w+)\.svg$/.exec(value)?.[1]] || value);
    },
  });
  return world;
})();
