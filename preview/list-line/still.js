// The list that keeps its order while she is on it. "Jumps" uses today's order.
const statusClass = (s) => "status " + ({ "Needs you": "wait", Working: "work", Done: "done" }[s] || "");
const byNeed = (agents) => [...agents].sort((a, b) => isBlocked(b) - isBlocked(a));

/**
 * Whether a finger is on this, or it is still scrolling. `free` runs a moment
 * after both end, once a tap has landed.
 */
function handsOn(el, free) {
  let down = false, timer = 0;
  const hands = { touched: false, busy: () => down || timer > 0, let: () => ((down = false), wait()) };
  function wait() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = 0;
      if (!down && el.isConnected) free();
    }, 300);
  }
  const press = () => (down = hands.touched = true);
  const lift = (e) => e.touches.length || hands.let();
  el.addEventListener("touchstart", press, { passive: true });
  el.addEventListener("touchend", lift);
  el.addEventListener("touchcancel", lift);
  el.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse") return;
    press();
    for (const end of ["pointerup", "pointercancel"]) window.addEventListener(end, hands.let, { once: true });
  });
  el.addEventListener("scroll", wait, { passive: true });
  return hands;
}

function stillList(main, kept, paint) {
  let order = [], fresh = false, settled = false;
  const place = (agent) => (agent.pinned ? "pinned" : agent.address);
  const hands = handsOn(main, paint);
  /** Changes only a row's word, and never its height, which would move the rows below. */
  function say(agent) {
    const row = kept.get((agent.remote ? "div" : "a") + agent.address), el = row?.querySelector(".status"), word = agentWord(agent);
    if (!el || el.textContent === word) return;
    const { className, textContent } = el, high = () => row.getBoundingClientRect().height, tall = high();
    row.drawn = null;
    Object.assign(el, { className: statusClass(word), textContent: word });
    const where = row.querySelector("small");
    where.hidden = high() > tall;
    if (high() < tall + 2) return void (row.style.height = tall + "px");
    where.hidden = false;
    Object.assign(el, { className, textContent });
  }
  return {
    heard: () => (fresh ||= !agentList.offline),
    settle: () => (settled ||= fresh),
    holds(agents) {
      if (listIdea.jumps || !hands.busy()) return false;
      agents.forEach(say);
      return true;
    },
    inOrder(agents) {
      if (listIdea.jumps) return byNeed(agents);
      const here = new Map(agents.map((agent) => [place(agent), agent]));
      if (settled || (hands.touched && order.length)) order = [...new Set([...order.filter((id) => here.has(id)), ...here.keys()])];
      else order = byNeed(agents).map(place);
      settled ||= fresh;
      return order.map((id) => here.get(id));
    },
    back() {
      fresh = settled = hands.touched = false;
      hands.let();
    },
  };
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && current === agentList && !listIdea.jumps) agentList.back?.();
});
