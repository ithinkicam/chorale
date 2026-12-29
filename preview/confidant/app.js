const $ = (id) => document.getElementById(id);
const make = (tag, text, className) => {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (className) el.className = className;
  return el;
};

const paint = (canvas, rows) => {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  rows.forEach((row, y) =>
    row.forEach((color, x) => {
      if (!color) return;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, 1, 1);
    }),
  );
};

const modes = [
  { id: "singer", label: "Singer" },
  { id: "confidant", label: "Confidant" },
  { id: "words", label: "Words" },
];

let mode = "confidant";
let chosenSketch = confidants[0].id;

function renderModes() {
  $("modes").replaceChildren(
    ...modes.map((item) => {
      const btn = make("button", item.label);
      btn.type = "button";
      btn.dataset.mode = item.id;
      btn.setAttribute("aria-pressed", String(item.id === mode));
      btn.onclick = () => {
        mode = item.id;
        update();
      };
      return btn;
    }),
  );
}

function renderSketches() {
  $("sketches").replaceChildren(
    ...confidants.map((sketch) => {
      const btn = make("button", "", "sketch");
      btn.type = "button";
      btn.dataset.sketch = sketch.id;
      btn.setAttribute(
        "aria-pressed",
        String(mode === "confidant" && chosenSketch === sketch.id),
      );
      btn.onclick = () => {
        chosenSketch = sketch.id;
        mode = "confidant";
        update();
      };

      const meta = make("div", "", "sketch-meta");
      meta.append(make("strong", sketch.label), make("span", sketch.note));

      const art = make("div", "", "sketch-art");
      const large = make("canvas", "", "large");
      const small = make("canvas", "", "small");
      large.width = large.height = small.width = small.height = 48;
      large.setAttribute("aria-hidden", "true");
      small.setAttribute("aria-hidden", "true");
      const pixels = sketch.draw();
      paint(large, pixels);
      paint(small, pixels);
      art.append(large, small);

      btn.append(meta, art);
      return btn;
    }),
  );
}

function renderStage() {
  const stage = $("stage");
  const face = $("stage-face");
  if (mode === "words") {
    stage.classList.add("words-only");
    face.removeAttribute("aria-label");
    $("stage-title").textContent = "Only words";
    $("stage-caption").textContent = "No portrait beside the exchange.";
    return;
  }
  stage.classList.remove("words-only");
  if (mode === "singer") {
    paint(face, familiarFigure.draw());
    face.setAttribute("aria-label", "Marlow in an orange hood with a quiet expression");
    $("stage-title").textContent = familiarFigure.label;
    $("stage-caption").textContent = familiarFigure.caption;
    return;
  }
  const sketch = confidants.find((item) => item.id === chosenSketch) || confidants[0];
  paint(face, sketch.draw());
  face.setAttribute("aria-label", `${sketch.label} confidant sketch`);
  $("stage-title").textContent = sketch.label;
  $("stage-caption").textContent = sketch.caption;
}

function update() {
  for (const btn of $("modes").children) {
    btn.setAttribute("aria-pressed", String(btn.dataset.mode === mode));
  }
  for (const btn of $("sketches").children) {
    btn.setAttribute(
      "aria-pressed",
      String(mode === "confidant" && btn.dataset.sketch === chosenSketch),
    );
  }
  renderStage();
}

$("exchange").replaceChildren(
  ...exchange.map((turn) => {
    const kind = turn.who === "You" ? "you" : "reply";
    const card = make("article", "", `turn ${kind}`);
    card.append(make("strong", turn.who), make("p", turn.text));
    return card;
  }),
);
$("honesty-short").textContent = honesty.short;
$("honesty-facts").replaceChildren(
  ...honesty.facts.map((fact) => make("li", fact)),
);

renderModes();
renderSketches();
renderStage();
