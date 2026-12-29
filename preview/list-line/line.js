// The idea itself, then the switch and button for trying it.
const listIdea = (() => {
  const idea = { jumps: false };
  let known = null, named = null, shown = null;

  /** Who needs her. The first one named stays named until they are answered. */
  function paint(agents, main) {
    const needing = agents.filter(isBlocked), ids = needing.map((a) => a.address);
    const fresh = known ? needing.filter((a) => !known.has(a.address)) : [];
    if (agents.length) known = new Set(ids);
    main.classList.toggle("still", !idea.jumps);
    if (idea.jumps) return;
    let line = $("#needLine");
    if (fresh.length) tell(sentence(fresh.map((a) => a.name)));
    if (!line) {
      line = document.createElement("a");
      line.id = "needLine";
      line.append(document.createElement("b"), " ", document.createElement("span"));
      main.before(line);
      shown = null;
      line.hands = handsOn(line, () => paint(agentList.agents, main));
    }
    if (line.hands.busy()) return;
    if (!ids.includes(named)) named = ids[0] ?? null;
    const first = needing.find((a) => a.address === named), more = needing.length - 1;
    const next = JSON.stringify([first?.name, named, more]);
    if (next === shown) return;
    shown = next;
    const [who, what] = line.children;
    who.textContent = first?.name ?? "Nobody";
    what.textContent = "needs you" + (more > 0 ? ", and " + more + " more" : "");
    line.classList.toggle("waiting", !!first);
    if (first) line.href = "?view=live&agent=" + encodeURIComponent(first.address);
    else line.removeAttribute("href");
  }
  const sentence = (names) =>
    names.length === 1
      ? names[0] + " needs you."
      : names.slice(0, -1).join(", ") + " and " + names.at(-1) + " need you.";

  const turns = ["Fern", "Moss", "Rook"];
  let turn = 0, soon = false;
  function controls() {
    const places = $(".places");
    places.innerHTML =
      '<div class="tryList" role="group" aria-label="Compare"><button type="button">Stays still</button><button type="button">Jumps</button></div><button type="button" id="tryNeed"></button>';
    const [still, jumps] = places.querySelectorAll(".tryList button"), need = $("#tryNeed");
    still.setAttribute("aria-pressed", !idea.jumps);
    jumps.setAttribute("aria-pressed", idea.jumps);
    const choose = (value) => () => {
      idea.jumps = value;
      render();
      places.isConnected || $(`.tryList button:nth-child(${value ? 2 : 1})`).focus();
    };
    still.onclick = choose(false);
    jumps.onclick = choose(true);
    // Only the words change, so focus stays on the button she pressed.
    const label = () => {
      $("#tryNeed").textContent = soon ? "Any moment now…" : turn < turns.length ? "Someone needs you" : "Everyone is answered";
    };
    label();
    need.onclick = () => {
      if (soon) return;
      if (turn === turns.length) {
        madeUp.agents.filter((a) => a.status === "blocked").forEach((a) => madeUp.answer(a.name));
        turn = 0;
        return label();
      }
      soon = true;
      label();
      // Long enough to start reading or scrolling first.
      setTimeout(() => {
        madeUp.need(turns[turn++]);
        soon = false;
        if ($("#tryNeed")) label();
      }, 2500);
    };
  }
  return Object.assign(idea, { paint, controls });
})();
