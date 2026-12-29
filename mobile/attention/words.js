// One local display preference per conversation, never per terminal or singer.
function wordsSwitch(c, bar, place, refresh) {
  const button = bar.querySelector("#wordsOnly");
  const setting = document.querySelector("#plainConversation");
  let identity;
  const storageKey = () => "chorale-words:" + identity;
  function show(on) {
    c.wordsOnly = on;
    bar.classList.toggle("words-only", on);
    button.hidden = !on;
    setting.checked = on;
  }
  function toggle() {
    const left = document.activeElement === button;
    place.hold(() => show(!c.wordsOnly));
    if (left && button.hidden) bar.querySelector(".aa").focus({preventScroll:true});
    try {
      if (c.wordsOnly) {
        const old = Object.keys(localStorage).filter(k=>k.startsWith("chorale-words:") && k!==storageKey());
        old.sort((a,b)=>(Number(localStorage.getItem(b))||0)-(Number(localStorage.getItem(a))||0));
        for (const key of old.slice(99)) localStorage.removeItem(key);
        localStorage.setItem(storageKey(), String(Date.now()));
      }
      else localStorage.removeItem(storageKey());
    } catch {}
    checkGlance();
    refresh();
  }
  // Touching the shortcut while dictating must not move focus out of the draft.
  const options = document.querySelector("#options");
  bar.querySelector(".aa").onpointerdown = event => {
    options.onclose = null;
    const draft = document.querySelector(".compose textarea:focus");
    if (!draft) return;
    event.preventDefault();
    const [start,end,direction] = [draft.selectionStart,draft.selectionEnd,draft.selectionDirection];
    const recipient = slot(c);
    const restore = () => {
      if (!draft.isConnected || recipient !== slot(c)) return;
      draft.focus({preventScroll:true});
      draft.setSelectionRange(start,end,direction);
    };
    options.onclose = () => {
      options.onclose = null;
      restore();
    };
  };
  button.onpointerdown = event => {
    if (document.activeElement?.matches(".compose textarea")) event.preventDefault();
  };
  button.onclick = toggle;
  setting.onchange = toggle;
  return () => {
    // The other key belongs to the server, not to a conversation.
    const id = c.rehearsal ? "lyra-rehearsal" : c.local ? "lyra" : c.draftKey;
    if (identity === id) return;
    identity = id;
    button.disabled = setting.disabled = !id;
    let on = false;
    try { on = !!id && !!localStorage.getItem(storageKey()); } catch {}
    show(on);
  };
}
