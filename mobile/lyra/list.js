// The list Cami keeps for Lyra. It goes with every message, so it lasts after the
// messages themselves are too old for her to see.
const lyraNoteLimit = 320;
const lyraNoteDraft = "lyra-list";
async function askLyraList(change) {
  const res = await fetch("api/lyra/memory", {
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
    ...(change && {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Chorale": "1" },
      body: JSON.stringify(change),
    }),
  });
  if (!res.ok) throw res.status;
  const { remembered } = await res.json();
  if (!Array.isArray(remembered) || !remembered.every((one) => typeof one?.id === "string" && typeof one.text === "string")) throw 0;
  return remembered;
}
const lyraListTrouble = (error) =>
  error === 409
    ? "Her list is full. Forget something to make room."
    : error === 413
      ? "That’s too long. Try it in fewer words."
      : "That didn’t get through, so it may not have changed.";

function lyraList() {
  const part = document.createElement("section"), things = document.createElement("ul"), box = document.createElement("textarea");
  const label = document.createElement("label"), said = text("p", "", "hint");
  let list = null, busy = false, undo = null, long = false;
  const button = (words, act) => {
    const el = text("button", words);
    el.type = "button";
    el.onclick = act;
    return el;
  };
  const add = button("Remember this", () => change({ remember: box.value }));
  const back = button("Put it back", () => change({ remember: undo }));
  const again = button("Try again", () => change());
  const grow = () => {
    box.style.height = "auto";
    box.style.height = box.scrollHeight + box.offsetHeight - box.clientHeight + "px";
  };
  part.className = "lyraList";
  part.setAttribute("aria-label", "What she remembers");
  things.className = "memories";
  said.setAttribute("role", "status");
  said.tabIndex = -1;
  box.rows = 2;
  box.dir = "auto";
  box.value = saved.get(lyraNoteDraft);
  box.oninput = () => {
    saved.set(lyraNoteDraft, box.value);
    grow();
    show();
  };
  label.append(text("span", "Something for her to remember"), box);

  function row({ id, text: words }) {
    const el = text("li", words), forget = button("Forget", () => change({ forget: id }, words));
    forget.setAttribute("aria-label", "Forget: " + words);
    el.append(forget);
    return el;
  }
  function show() {
    const was = long;
    long = lyraBytes(box.value.trim()) > lyraNoteLimit;
    add.disabled = busy || !list || !box.value.trim() || long;
    for (const el of [back, again, ...things.querySelectorAll("button")]) el.disabled = busy;
    back.hidden = undo === null;
    again.hidden = !!list || busy;
    if (long) said.textContent = "That’s too long to keep. Try it in fewer words.";
    else if (was) said.textContent = "";
  }
  async function change(what, forgotten) {
    if (busy) return;
    busy = true;
    if (what) said.textContent = "";
    show();
    try {
      list = await askLyraList(what);
      things.replaceChildren(...(list.length ? list.map(row) : [text("li", "Nothing yet.")]));
      if (!what) said.textContent = "";
      else if (what.forget) {
        undo = forgotten;
        said.textContent = "Forgotten. It may still be in your recent messages.";
      } else {
        said.textContent = "She’ll have that from now on.";
        if (what.remember === undo) undo = null;
        if (what.remember === box.value) {
          box.value = "";
          saved.set(lyraNoteDraft, "");
          grow();
        }
      }
    } catch (error) {
      said.textContent = what ? lyraListTrouble(error) : "Her list can’t be read just now.";
    }
    busy = false;
    show();
    // The button that was pressed can have gone, which would leave a keyboard nowhere.
    if (what && document.activeElement === document.body && part.isConnected) (what.forget && undo !== null ? back : said).focus({ preventScroll: true });
  }
  part.append(
    text("h2", "What she remembers"),
    text("p", "Only you can change this list. She has it with every message, however old.", "hint"),
    things, said, back, again, label, add,
  );
  show();
  change();
  requestAnimationFrame(grow);
  return part;
}
