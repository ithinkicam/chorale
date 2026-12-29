import { cast } from "../../shared/choir/cast.js";
import { portrait } from "../../shared/choir/portraits.js";
import { wearing } from "../../playroom/drawn/keepsakes.js";
import { figure } from "../../playroom/drawn/figure.js";

import { here } from "../../playroom/singers.js";
import { guide } from "../projects/guide.js";

const people = cast();
const person = (name, look) => ({ ...people.find((one) => one.name === name), ...look });
const singer = (name, look) => portrait(person(name, look));
// The Playroom shows the same faces beside the same ideas.
const drawn = {
  "getting-your-bearings": () => singer("Mina", { hood: "codex", pose: "waiting" }),
  "chorale-coming-back": () => figure({ outfit: "Yellow hoodie", pose: "Both hands in front", thing: "A mug" }),
  "chorale-green-room": () => singer("Bea", { hood: "claude", pose: "working" }),
  "singers-gifts": () => wearing(person("Theo", { hood: "claude" }), "A scarf"),
  "list-line": () => singer("Mina", { hood: "codex", pose: "waiting", robe: "Green" }),
  "new-reply": () => singer("Nell", { hood: "opencode", pose: "done" }),
};

/** Rows of colors, or nothing for a project that has no drawing yet. */
export function picture(id) {
  const lead = Object.hasOwn(guide,id) && guide[id].lead;
  const real = here.find(p => p.name === lead);
  return real ? portrait(real) : Object.hasOwn(drawn, id) ? drawn[id]() : null;
}
