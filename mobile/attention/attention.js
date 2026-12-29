function attentionPanel(container) {
  container.setAttribute("role", "status");
  let panel = null;
  return function update(status, name, card) {
    // A request with its own card says more than this general note.
    if (status !== "blocked" || card) {
      panel?.remove();
      panel = null;
      return;
    }
    if (panel) {
      const summary = panel.querySelector("summary");
      if (summary.textContent !== name + " is waiting")
        summary.textContent = name + " is waiting";
      return;
    }
    panel = document.createElement("details");
    panel.className = "attention";
    const summary = document.createElement("summary");
    summary.textContent = name + " is waiting";
    const guidance = document.createElement("p");
    guidance.textContent =
      "This page can’t tell what for. Look in Terminal. Your words stay in the box.";
    panel.append(summary, guidance);
    container.append(panel);
  };
}

// Words for a screen reader about something she can see happen. They go soon
// after, so nobody comes across them later as if they were news.
let unsaid;
function tell(words) {
  const said = $("#said");
  said.textContent = "";
  // The same words twice are still two pieces of news.
  setTimeout(() => (said.textContent = words), 60);
  clearTimeout(unsaid);
  unsaid = setTimeout(() => (said.textContent = ""), 6000);
}
// Safari goes on naming a button for a moment after it is hidden.
const dropped = () => {
  const { activeElement: el } = document;
  return !el || el === document.body || !el.getClientRects().length;
};
/** Leaves focus somewhere sensible when what had it has gone. */
function rest(el) {
  if (!el || !dropped()) return;
  if (el.tabIndex < 0) el.tabIndex = -1;
  el.focus({ preventScroll: true });
}
/** Puts these in the parent, in order, without disturbing any already there. */
function arrange(parent, nodes) {
  const { activeElement: had } = document;
  const inside = parent.contains(had);
  for (const el of [...parent.children]) if (!nodes.includes(el)) el.remove();
  nodes.forEach((el, i) => {
    if (parent.children[i] !== el) parent.insertBefore(el, parent.children[i] ?? null);
  });
  if (inside) rest(had.isConnected ? had : $("h1"));
}
