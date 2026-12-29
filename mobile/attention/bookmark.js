// A singer's words belong only to the open conversation. No badges or local copy.
function conversationBookmark(button, sheet) {
  let previous, conversation, portrait, cancel;
  const content = sheet.querySelector("div");
  const heading = sheet.querySelector("h2");
  button.onclick = () => {
    sheet.showModal();
    cancel?.();
    cancel = noteReader(heading, portrait);
    heading.focus();
    sheet.scrollTop = 0;
  };
  sheet.onclose = () => cancel?.();
  sheet.querySelector("button").onclick = () => sheet.close();
  function add(tag, words) {
    const row = document.createElement(tag);
    row.textContent = words;
    content.append(row);
  }
  return (note, name, key, face) => {
    portrait = resting(face);
    const valid = note && typeof note.line === "string" && note.line.trim() && Number.isFinite(note.at);
    const current = valid ? JSON.stringify([key, name, note]) : "";
    if (previous === current) return;
    if (!valid || conversation !== key) sheet.close();
    previous = current;
    conversation = key;
    button.hidden = !valid;
    content.replaceChildren();
    if (!valid) return;
    const date = new Date(note.at).toLocaleString(undefined, {dateStyle:"medium",timeStyle:"short"});
    const said = noteWords(note, name, date);
    if (heading.textContent !== said.heading) heading.textContent = said.heading;
    for (const [tag, words] of said.rows) add(tag, words);
  };
}

// Only opening the bookmark invites the singer in. Leave the book open at rest.
function noteReader(heading, face) {
  if (!face || !matchMedia("(min-width: 360px)").matches) return;
  const canvas = document.createElement("canvas");
  canvas.width = 50;
  canvas.height = 42;
  canvas.setAttribute("aria-hidden","true");
  heading.prepend(canvas);
  const image = new Image();
  image.src = face;
  let timer;
  image.decode().then(() => {
    if (!canvas.isConnected) return;
    const rows = pixelsOf(image);
    const pages = rows && scenes(rows);
    if (!pages) return canvas.remove();
    const context = canvas.getContext("2d");
    function play() {
      if (!canvas.isConnected) return;
      const frame = lively.matches && !document.hidden ? pages.shift() : pages.at(-1);
      paintReading(context, frame);
      if (pages.length && frame !== pages.at(-1)) timer = setTimeout(play, frame.hold);
    }
    play();
  }, () => canvas.remove());
  return () => {
    clearTimeout(timer);
    canvas.remove();
  };
}
