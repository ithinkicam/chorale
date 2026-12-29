const $ = (id) => document.getElementById(id);
const make = (tag, text, name) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (name) node.className = name;
  return node;
};
const ways = {
  "One line": "The singer leaves one line, and a question if there is one.",
  "Line, next, question": "The same line, then what comes next. A question brings the singer’s suggestion.",
  "Last message": "Nobody leaves anything. You get the end of the singer’s last message, as it was.",
};
let way = "One line", at = 0, open = false;

function pick(parent, names, current, chosen) {
  $(parent).append(...names.map((name) => {
    const button = make("button", name);
    button.type = "button";
    button.onclick = () => chosen(name);
    button.dataset.name = name;
    return button;
  }));
  return () => {
    for (const button of $(parent).children)
      button.setAttribute("aria-pressed", String(button.dataset.name === current()));
  };
}
const marks = [
  pick("ways", Object.keys(ways), () => way, (name) => ((way = name), show())),
  pick("who", singers.map((s) => s.name), () => singers[at].name, (name) => meet(singers.findIndex((s) => s.name === name))),
];

function meet(index) {
  at = index;
  open = false;
  show();
  $("title").focus({ preventScroll: true });
  document.querySelector("article").scrollIntoView({ block: "start" });
}

function quoted(words, name) {
  const quote = make("blockquote", "", name);
  for (const [heading, text] of words) {
    if (heading) quote.append(make("h3", heading));
    quote.append(make("p", text));
  }
  return quote;
}

function left(singer, seen) {
  const { name, lastReply } = singer, { note } = seen;
  if (way === "Last message")
    return [
      make("p", `The end of ${name}’s last message, ${when(lastReply.at, evening)}:`),
      quoted([["", lastReply.text]]),
      make("p", "This isn’t a note. This page can’t say whether anything needs you."),
    ];
  if (!note) return [make("p", seen.question)];
  const full = way !== "One line";
  const parts = [make("p", `${name}’s note, ${when(note.at, evening)}:`)];
  if (seen.later) parts.push(make("p", seen.later));
  parts.push(quoted([
    [full ? "Where it stands" : "", note.line],
    ...(full && note.next ? [["What comes next", note.next]] : []),
  ]));
  if (note.needs)
    parts.push(quoted([
      ["For you to choose", note.needs],
      ...(full ? [[`${name} suggests`, note.suggests]] : []),
    ], "asks"));
  parts.push(make("p", seen.question));
  return parts;
}

function show() {
  const singer = singers[at], seen = back(singer, evening);
  marks.forEach((mark) => mark());
  $("about").textContent = ways[way];
  $("title").textContent = way === "Last message" ? seen.alert ?? `Back with ${singer.name}` : seen.title;
  $("work").textContent = `${singer.work}. ${seen.status}`;
  $("left").replaceChildren(...left(singer, seen));
  $("read").textContent = open ? "Close the conversation" : "Read on";
  $("read").setAttribute("aria-expanded", String(open));
  $("talk").hidden = !open;
  $("talk").replaceChildren(...[...singer.talk, [singer.name, singer.lastReply.text]].flatMap(([by, text]) =>
    [make("h3", by), make("p", text)]));
  const pen = $("face").getContext("2d");
  pen.clearRect(0, 0, 48, 48);
  portrait(singer.look).forEach((row, y) => row.forEach((color, x) => {
    if (!color) return;
    pen.fillStyle = color;
    pen.fillRect(x, y, 1, 1);
  }));
}

$("read").onclick = () => {
  open = !open;
  show();
  if (open) $("talk").focus();
};
$("next").onclick = () => meet((at + 1) % singers.length);
show();
