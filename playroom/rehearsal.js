const byId = (id) => document.getElementById(id);
const choir = byId("choir");
const hoodNames = ["Codex", "Claude", "Antigravity", "OpenCode"];
for (const [id, items] of Object.entries({
  hood: hoodNames,
  pose: ["Idle", "Working", "Waiting", "Done"],
  dye: Object.keys(dyes),
  theme: Object.keys(themes),
})) {
  for (const item of items) byId(id).add(new Option(item, item));
}
let seed = Number(location.hash.slice(1)) >>> 0;
const choirFrom = (seed) => cast(seed).map(inOwnHat);
let people = choirFrom(seed);
let selected = 0;

function paint(canvas, person) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, 48, 48);
  const grid = portrait(person, { robe: dyes[byId("dye").value] });
  grid.forEach((row, y) =>
    row.forEach((color, x) => {
      if (color) {
        ctx.fillStyle = color;
        ctx.fillRect(x, y, 1, 1);
      }
    }),
  );
  canvas.setAttribute(
    "aria-label",
    person.name === "Cami"
      ? "Cami in " + person.outfit
      : person.name + " in a " + person.hood + " hood, " + person.pose,
  );
}

function refresh() {
  const current = people[selected];
  byId("seed").textContent = seed ? "Choir " + (seed + 1) : "The first choir";
  byId("name").textContent = current.name;
  byId("hood").selectedIndex = hoods.indexOf(current.hood);
  byId("pose").value = current.pose[0].toUpperCase() + current.pose.slice(1);
  paint(byId("hero"), current);
  paint(byId("director"), director(byId("outfit").value));
  people.forEach((p, i) => {
    const tile = choir.children[i];
    tile.setAttribute("aria-pressed", String(i === selected));
    tile.querySelector("span").textContent = p.name;
    const label = tile.querySelector("small");
    label.textContent = p.pose[0].toUpperCase() + p.pose.slice(1);
    label.className = p.pose;
    paint(tile.querySelector("canvas"), p);
  });
}

people.forEach((_, i) => {
  const button = document.createElement("button");
  button.innerHTML =
    '<canvas width="48" height="48" aria-hidden="true"></canvas><span></span><small></small>';
  button.onclick = () => {
    selected = i;
    refresh();
    if (matchMedia("(max-width:850px)").matches) byId("hood").focus();
  };
  choir.append(button);
});
function changeCast(next) {
  seed = next >>> 0;
  location.hash = String(seed);
  people = choirFrom(seed);
  selected = 0;
  refresh();
}
byId("roll").onclick = () => changeCast(seed + 1);
byId("reset").onclick = () => changeCast(0);
window.onhashchange = () => {
  const next = Number(location.hash.slice(1)) >>> 0;
  if (next !== seed) changeCast(next);
};
byId("size").onclick = (event) =>
  event.currentTarget.setAttribute(
    "aria-pressed",
    String(choir.classList.toggle("compact")),
  );
byId("hood").onchange = (e) => {
  people[selected].hood = hoods[e.target.selectedIndex];
  refresh();
};
byId("pose").onchange = (e) => {
  people[selected].pose = e.target.value.toLowerCase();
  refresh();
};
byId("dye").onchange = byId("outfit").onchange = refresh;
function applyTheme() {
  for (const [role, color] of Object.entries(themes[byId("theme").value]))
    document.documentElement.style.setProperty("--" + role, color);
}
byId("theme").onchange = applyTheme;
applyTheme();
refresh();
byId("back").onclick = () => {
  choir.children[selected].focus();
  choir.children[selected].scrollIntoView({ block: "center" });
};
