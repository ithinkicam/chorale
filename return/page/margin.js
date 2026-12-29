// Kept apart from a browser's private pocket. Only opening this panel reads a margin.
const marginDrafts = new Map();
function projectMargin(id) {
  const element = (tag, text) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  };
  const box = element("details");
  box.className = "margin";
  const label = element("label","Leave a note for the next singer");
  const input = element("textarea");
  input.rows = 3;
  input.id = "margin-text";
  label.htmlFor = input.id;
  const status = element("p");
  status.setAttribute("role","status");
  const history = element("div");
  const keep = element("button","Leave a note");
  const reload = element("button","Read again");
  const key = "chorale-margin-draft:"+id;
  let saved;
  try { saved = sessionStorage.getItem(key); } catch {}
  const draft = marginDrafts.get(id) || { text:saved || "", saving:false };
  function keepDraft(text) {
    draft.text = text;
    try {
      if (text) sessionStorage.setItem(key,text);
      else sessionStorage.removeItem(key);
    } catch {}
  }
  marginDrafts.set(id,draft);
  input.value = draft.text;
  function update() {
    keep.disabled = draft.saving || !input.value.trim();
  }
  input.oninput = () => {
    keepDraft(input.value);
    update();
  };
  update();
  draft.refresh = () => {
    input.value = draft.text;
    update();
    if (box.open && box.isConnected) show();
  };
  let read = 0;
  async function show(text) {
    if (draft.saving) { status.textContent = "Saving…"; return; }
    const turn = ++read;
    if (text) draft.saving = true;
    update();
    reload.disabled = true;
    status.textContent = text ? "Saving…" : "Reading…";
    try {
      const res = await fetch(text ? "api/margins" : "api/margins?id="+encodeURIComponent(id), {
        cache:"no-store", signal:AbortSignal.timeout(15000),
        ...(text && {method:"POST",headers:{"Content-Type":"application/json","X-Chorale":"1"},body:JSON.stringify({id,text})}),
      });
      if (res.status === 413) { status.textContent = "That note is too long. Try a shorter one."; return; }
      if (!res.ok) throw Error();
      const { notes } = await res.json();
      if (turn !== read) return;
      if (!Array.isArray(notes)) throw Error();
      if (text && draft.text === text) keepDraft("");
      input.value = draft.text;
      history.replaceChildren(...notes.slice().reverse().map(note => {
        const line = element("p");
        const by = element("strong",note.author);
        if (Number.isFinite(note.at)) by.append(element("small"," · "+new Date(note.at).toLocaleDateString()));
        line.append(by,element("span",note.text));
        openable(line,{project:id});
        return line;
      }));
      status.textContent = text ? "Kept with the project. Nobody was called." : notes.length ? "" : "No notes yet.";
    } catch {
      if (turn === read) status.textContent = text ? "Couldn’t confirm. Read again before retrying." : "Couldn’t read these notes.";
    } finally {
      if (text) {
        draft.saving = false;
        if (!box.isConnected) draft.refresh();
      }
      if (turn === read) { reload.disabled = false; update(); }
    }
  }
  keep.onclick = () => show(input.value);
  reload.onclick = () => show();
  box.ontoggle = () => { if (box.open && !read) show(); };
  const actions = element("div");
  actions.className = "row";
  actions.append(keep,reload);
  box.append(element("summary","In the margin"),element("p","Singers can read these notes when they return. A note doesn’t start work."),history,label,input,actions,status);
  return box;
}
function projectExtras(p) {
  const parts = [];
  for (const [label, keys] of [["Playroom",p.sketches],["Retired sketches",p.archive]]) {
    if (!keys) continue;
    const group = document.createElement("section");
    const heading = document.createElement("h2");
    heading.textContent = label;
    group.append(heading);
    for (const key of keys) {
      const link = document.createElement("a");
      link.href = "previews/"+key;
      link.textContent = sketchTitles[key]+" ↗";
      link.className = "sketch-link";
      group.append(link);
    }
    parts.push(group);
  }
  const read = document.createElement("button");
  read.type = "button";
  read.textContent = "Read the files";
  read.onclick = () => {
    // Safari doesn’t focus a tapped button, so focus could not come back to it.
    read.focus();
    files.list(p.id,p.title);
  };
  parts.unshift(read,projectMargin(p.id),projectTalk(p));
  return parts;
}
