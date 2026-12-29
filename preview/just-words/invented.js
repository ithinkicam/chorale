// Stands in for the Mac. Every singer and message is made up, and nothing leaves the page.
const invented = (() => {
  const me = (text, extra) => ({ by: "Cami", text, ...extra });
  const wren = (text, extra) => ({ by: "Wren", text, ...extra });
  const kettle = "a".repeat(32);
  const world = {
    down: false,
    sent: [],
    pictures: { [kettle]: madeUpPicture },
    agents: [
      { address: "t2", name: "Wren", app: "claude-code", status: "idle", where: "~ / supper plan" },
      { address: "t3", name: "Rowan", app: "codex", status: "working", where: "~ / hymn list" },
      { address: "t4", name: "Sage", app: "antigravity", status: "done", where: "~ / tea rota" },
    ],
    turns: [
      wren("This is a made-up conversation for trying the switch. Nothing you type here is sent anywhere."),
      me("Good. What are we pretending to do?"),
      wren("Planning a supper for the altos. I have a soup, a loaf and a doubtful pudding."),
      me("Why is the pudding doubtful?"),
      wren("It has been described to me three times, and it was a different pudding each time."),
      { by: "Rowan", note: true, text: "Rowan here. The altos have voted for biscuits." },
      wren("Rowan says biscuits. That settles the pudding.\n\nWhat is left:\n\n1. Ask who is bringing bowls.\n2. Find the big kettle.\n3. Choose a time that isn’t during practice."),
      me("Is this the big kettle?", { images: [kettle] }),
      wren("That is a kettle. I can’t promise it is big. Here is the one I had in mind.", { images: [kettle] }),
      me("They look the same to me."),
      wren("Then we have found it. I’ll cross that off."),
      me("Could we do it after evening practice?"),
      wren("Yes. That gives the soup an hour, and it gives the altos an hour to change their minds about the biscuits."),
    ],
    notes: [
      ["Rowan", "Codex", "Biscuits have been approved by a show of hands.", "delighted"],
      ["Sage", "Antigravity", "The tea rota now has two people called Rowan on it. One is a mistake.", "deadpan"],
    ].map(([name, app, text, expression], i) => ({
      id: String(Date.UTC(2026, 11, 23) + i) + "-" + String(i).padStart(12, "0"),
      at: Date.now() - (9 - i) * 60000,
      text, expression, to: null, project: null, links: [],
      author: { name, app, verified: true, face: "api/faces/" + name.toLowerCase() + ".svg", key: name },
    })),
  };
  for (const a of world.agents) a.face = "api/faces/" + a.name.toLowerCase() + ".svg";
  const first = world.agents[0];

  const reply = (text) => {
    first.status = "working";
    delete first.request;
    setTimeout(() => {
      world.turns.push(wren(text));
      first.status = "idle";
    }, 5000);
  };
  world.ask = (text = "Wren wants to put “Supper after evening practice” on the made-up calendar.") => {
    first.status = "blocked";
    first.request = {
      id: crypto.randomUUID().replaceAll("-", ""),
      heading: "Wren is asking for permission",
      text,
      cut: false,
      choices: ["Yes", "Yes, and don’t ask again", "No"],
    };
  };
  world.others = () => {
    const rowan = world.agents[1];
    rowan.status = rowan.status === "blocked" ? "working" : "blocked";
  };
  world.usage = () => {
    if (first.stop) delete first.stop;
    else first.stop = { until: null };
  };

  const json = (value) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
  const nothing = (status) => new Response("", { status });
  function conversation(agent, { method, body } = {}) {
    if (method === "POST") {
      const { text, images = [], answer } = JSON.parse(body);
      if (answer) {
        reply("Thank you. You chose “" + first.request.choices[answer.choice] + "”.");
        return json({ ok: true, outcome: "moved" });
      }
      const ids = images.map((data) => {
        const id = crypto.randomUUID().replaceAll("-", "");
        world.pictures[id] = data;
        return id;
      });
      world.sent.push(text);
      world.turns.push(me(text, ids.length ? { images: ids } : {}));
      reply("Received, in the sense that this page kept it to itself.");
      return json({ ok: true });
    }
    return json({
      ...agent,
      turns: agent === first ? world.turns : [{ by: agent.name, text: "I’m only here so there is someone else in the list." }],
      key: "made-up",
      draftKey: "made-up-" + agent.address,
      photos: true,
      canSend: true,
      transcript: true,
      profile: { command: null, session: null, earlier: [], terms: { gender: "neuter", pronouns: "they/them" } },
    });
  }
  window.fetch = async (url, options) => {
    if (world.down) return nothing(503);
    const path = String(url).split("?")[0];
    if (path === "api/room") return json({ notes: world.notes, more: false });
    if (path === "api/agents") return json({ agents: world.agents });
    const agent = world.agents.find((a) => path === "api/agents/" + a.address);
    return agent ? conversation(agent, options) : nothing(404);
  };
  const source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
  Object.defineProperty(HTMLImageElement.prototype, "src", {
    ...source,
    set(value) {
      const face = /^api\/faces\/(\w+)\.svg$/.exec(value)?.[1];
      const picture = /\/images\/([a-f0-9]{32})$/.exec(value)?.[1];
      source.set.call(this, (face && madeUpFaces[face]) || (picture && world.pictures[picture]) || value);
    },
  });

  if (!new URLSearchParams(location.search).get("view"))
    history.replaceState(null, "", "?view=live&agent=t2");

  const options = document.querySelector("#options");
  const part = document.createElement("section");
  part.id = "tryThis";
  part.innerHTML = "<h2>Try this in the preview</h2>";
  for (const [label, act] of [
    ["Wren asks for permission", () => world.ask()],
    ["Rowan needs you, or stops needing you", world.others],
    ["Wren runs out of usage, or comes back", world.usage],
    ["One to one: Wren beside every message, or once", () => quietScreen.beside()],
  ]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.onclick = () => {
      act();
      options.close();
      if (current.address) poll(current);
      quietScreen.look();
    };
    part.append(button);
  }
  options.append(part);
  return world;
})();
