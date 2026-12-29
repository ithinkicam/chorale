const byId = (id) => document.getElementById(id);
const motion = matchMedia("(prefers-reduced-motion: reduce)");
let choice = { ...usual }, frame = 0, timer;

function paint(canvas, rows) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, 48, 48);
  rows.forEach((row, y) => row.forEach((color, x) => {
    if (!color) return;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, 1, 1);
  }));
}
const draw = () => ["large", "small"].forEach((id) => paint(byId(id), figure(choice, frame)));

function move() {
  clearTimeout(timer);
  const moving = choice.moving && !motion.matches;
  if (!moving) frame = 0;
  draw();
  byId("less").hidden = !motion.matches;
  if (moving && !document.hidden) timer = setTimeout(() => {
    frame = 1 - frame;
    move();
  }, 700);
}
function refresh() {
  byId("large").setAttribute("aria-label", "You: " + words(choice) + ". " + choice.outfit + ".");
  move();
}
function group(title, key, options) {
  const set = document.createElement("fieldset"), legend = document.createElement("legend"), all = document.createElement("div");
  legend.textContent = title;
  all.className = "options";
  for (const [name, value] of options) {
    const label = document.createElement("label"), input = document.createElement("input");
    input.type = "radio";
    input.name = key;
    const tick = () => (input.checked = choice[key] === value);
    tick();
    // After Back, the browser may tick what was chosen before.
    addEventListener("pageshow", tick);
    input.onchange = () => {
      choice = { ...choice, [key]: value };
      refresh();
      byId("said").textContent = key === "moving" ? "" : words(choice) + ".";
    };
    label.append(input, name);
    all.append(label);
  }
  set.append(legend, all);
  document.querySelector("form").append(set);
  return set;
}
const named = (list) => Object.keys(list).map((name) => [name, name]);
group("What you are doing", "pose", named(poses));
group("In your hands", "thing", named(things));
const less = document.createElement("p");
less.id = "less";
less.textContent = "This device asks for less motion, so nothing moves either way.";
group("Movement", "moving", [["Keep still", false], ["Move a little", true]]).append(less);
group("Clothes", "outfit", named(clothes));
for (const [name, { from }] of Object.entries({ ...poses, ...things })) {
  const item = document.createElement("li");
  item.textContent = name + ": " + from;
  byId("sources").append(item);
}
motion.onchange = move;
document.addEventListener("visibilitychange", move);
refresh();
