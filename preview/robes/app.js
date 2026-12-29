const byId = (id) => document.getElementById(id);
const motion = matchMedia("(prefers-reduced-motion: reduce)");
let look = lookFor(new Date()), chosen = 1, pose = "idle", frame = 0, moving = false, timer;

function paint(canvas, rows) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  rows.forEach((row, y) => row.forEach((color, x) => {
    if (!color) return;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, 1, 1);
  }));
}
const act = () => paint(byId("actor"), dressed(singers[chosen], look, { frame, pose }));

function button(parent, label, onclick) {
  const el = document.createElement("button");
  el.append(label);
  el.onclick = onclick;
  byId(parent).append(el);
  return el;
}
const names = Object.keys(looks);
byId("looks").append(...names.map((name) => new Option(name)));
// Only a change is spoken. The page itself already says how it opens.
const say = (words) => (byId("said").textContent = words);
function wear(name) {
  look = name;
  refresh();
  say([look + ".", looks[look].note, looks[look].harder?.[pose]].filter(Boolean).join(" "));
}
const doingNote = () => [poses[pose].says, looks[look].harder?.[pose]].filter(Boolean).join(" ");
const busy = () => (pose === "idle" ? "" : ` ${poses[pose].name.toLowerCase()},`);
byId("poses").append(...Object.entries(poses).map(([key, { name }]) => new Option(name, key)));
byId("poses").onchange = (event) => {
  pose = event.target.value;
  refresh();
  say(`${poses[pose].name}. ${doingNote()}`);
};
const step = (by) => wear(names[(names.indexOf(look) + by + names.length) % names.length]);
byId("looks").onchange = (event) => wear(event.target.value);
byId("earlier").onclick = () => step(-1);
byId("later").onclick = () => step(1);
byId("today").onclick = () => wear(lookFor(new Date()));
function choose(i) {
  chosen = i;
  frame = 0;
  refresh();
  say(`${singers[i].name},${busy()} dressed for ${look}. ${details[singers[i].name].says}`);
}
const tiles = singers.map((person, i) => {
  const tile = button(here.includes(person) ? "here" : "invented", person.name, () => {
    choose(i);
    document.querySelector(".stage").scrollIntoView({ block: "nearest" });
  });
  const art = document.createElement("canvas");
  art.width = 48;
  art.height = 58;
  art.setAttribute("aria-hidden", "true");
  tile.prepend(art);
  return tile;
});

function refresh() {
  const person = singers[chosen];
  byId("looks").value = look;
  tiles.forEach((tile, i) => {
    tile.setAttribute("aria-pressed", i === chosen);
    paint(tile.firstChild, dressed(singers[i], look, { pose }));
  });
  byId("name").textContent = person.name;
  byId("detail").textContent = details[person.name].says;
  byId("note").textContent = looks[look].note;
  byId("when").textContent = looks[look].when;
  byId("doing-note").textContent = doingNote();
  byId("actor").setAttribute("aria-label", `${person.name} ${poses[pose].name.toLowerCase()}, dressed for ${look}`);
  paint(byId("live"), portrait({ ...person, pose }));
  paint(byId("small"), dressed(person, look, { portrait: true, pose }));
  act();
}

function tick() {
  clearTimeout(timer);
  if (!moving || document.hidden) return;
  timer = setTimeout(() => {
    frame = (frame + 1) % swings.length;
    act();
    tick();
  }, 220);
}
function swing(on) {
  moving = on;
  if (!on) frame = 0;
  byId("swing").textContent = on ? "Hold still" : "Swing feet";
  byId("swing").setAttribute("aria-pressed", on);
  act();
  tick();
}
byId("next").onclick = () => choose((chosen + 1) % singers.length);
byId("swing").onclick = () => swing(!moving);
motion.onchange = () => { if (motion.matches) swing(false); };
document.addEventListener("visibilitychange", tick);
refresh();
swing(!motion.matches);
