function requestFrom(value) {
  const { id, heading, text, cut, choices, answered } = value ?? {};
  return typeof id === "string" &&
    /^[a-f0-9]{32}$/.test(id) &&
    typeof heading === "string" &&
    typeof text === "string" &&
    Array.isArray(choices) &&
    choices.every((label) => typeof label === "string" && label)
    ? { id, heading, text, cut: cut !== false, choices, answered: answered === true }
    : null;
}
async function answerLive(c, choice) {
  const { key, request } = c;
  const label = request?.choices[choice];
  if (!label || c.answering || c.pending) return;
  c.answering = true;
  c.notice = "Answering…";
  repaint(c);
  try {
    const res = await fetch(endpoint(c), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Chorale": "1" },
      body: JSON.stringify({
        key,
        id: crypto.randomUUID(),
        answer: { request: request.id, choice },
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw res.status;
    const { outcome } = await res.json();
    c.notice =
      {
        moved: "Answered “" + label + "”. " + who(c) + " has moved on.",
        next: "Answered “" + label + "”. " + who(c) + " has another request.",
        waiting:
          "Pressed “" + label + "”, but " + who(c) +
          " is still waiting. Check Terminal.",
        spent:
          "This request already has an answer, so nothing more was pressed. If " +
          who(c) + " is still waiting, check Terminal.",
      }[outcome] ||
      "Pressed “" + label + "”, but can’t tell what happened. Check Terminal.";
    // The old request is spent. The next poll shows whatever is there now.
    if (outcome !== "waiting" && c.request?.id === request.id) {
      c.request = null;
      c.settling = true;
    }
  } catch (error) {
    c.notice =
      error === 409
        ? "Nothing was pressed. The request changed, or another answer was on its way."
        : error >= 400 && error < 500
          ? "Not answered (" + error + ")."
          : "Can’t confirm the answer. Check the request before answering again.";
  } finally {
    c.acts++;
    c.answering = false;
    repaint(c);
    if (current === c) {
      rest($("#notice"));
      poll(c);
    }
  }
}
// "Yes, and…" can switch off later requests, not just answer this one.
const lasting = (label) =>
  !/^no\b/i.test(label) &&
  /\b(?:and|always|don.t ask|auto|trust|session|persist|bypass)\b/i.test(label);
// A request can replace another under a finger already on its way down.
const settleTime = 1000;
function requestCard(container, choose) {
  let shown = null,
    ready = false,
    busy = false,
    told,
    card;
  const enable = () => {
    for (const button of card.querySelectorAll("button"))
      button.disabled = busy || !ready;
  };
  return function update(request, name, pending, lost) {
    busy = pending;
    if (!request) {
      card?.remove();
      shown = card = null;
      // Losing the Mac for a moment doesn't make the same request news again.
      if (!lost) told = null;
      return;
    }
    const face = request.id + request.answered;
    if (shown !== face) {
      shown = face;
      ready = false;
      card?.remove();
      card = document.createElement("section");
      card.className = "request";
      const add = (tag, text, kind) => {
        const el = document.createElement(tag);
        el.textContent = text;
        if (kind) el.className = kind;
        card.append(el);
        return el;
      };
      card.setAttribute("aria-label", "Request from " + name);
      add("h2", request.heading);
      if (request.text) add("p", request.text, "asked");
      if (!request.choices.length)
        add(
          "p",
          request.answered
            ? "Already answered. If it’s still here, check Terminal."
            : "Answer this one in Terminal.",
          "hint",
        );
      else if (request.cut)
        add(
          "p",
          "Part of this request may be off the screen. Check Terminal if it looks cut short.",
          "hint",
        );
      request.choices.forEach((label, i) => {
        const button = add("button", label);
        button.onclick = () => choose(i);
        if (!lasting(label)) return;
        button.className = "lasting";
        const note = document.createElement("small");
        note.textContent = "Lasts beyond this request";
        button.append(note);
      });
      container.append(card);
      // The words may be private, and someone may be nearby.
      if (!request.answered && told !== request.id) tell(name + (request.choices.length ? " has a request open." : " is waiting."));
      told = request.id;
      const mine = card;
      setTimeout(() => {
        if (card !== mine) return;
        ready = true;
        enable();
      }, settleTime);
    }
    enable();
  };
}
