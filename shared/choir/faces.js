import { portrait, defaultInks, expressions } from "./portraits.js";
import { portraitSvg } from "./svg.js";

// Hidden, because saving a visible file in a mod's folder reloads the mod.
export const faceFolder = "mods/chorale-roster/.faces";
export const poses = ["idle", "working", "waiting", "done"];

const flags = ["glasses", "beard", "moustache"];
const pattern =
  /^([0-5])([0-5])([0-3])([01])([01])([01])-(codex|claude|antigravity|opencode|lyra)-(idle|working|waiting|done)-([0-9a-f]{6})(?:-([a-z]+))?$/;

export const faceId = (face, hood, pose, robe) =>
  [
    [face.skin, face.hair, face.style, ...flags.map((k) => +face[k])].join(""),
    hood,
    pose,
    robe.slice(1),
  ].join("-");

export const facePath = (id) => `${faceFolder}/${id}.svg`;

export function faceSvg(id) {
  const match = typeof id === "string" && pattern.exec(id);
  if (!match) return null;
  const [, skin, hair, style, glasses, beard, moustache, hood, pose, robe, expression] =
    match;
  if (expression && !expressions.includes(expression)) return null;
  return portraitSvg(
    portrait(
      {
        skin: +skin,
        hair: +hair,
        style: +style,
        glasses: glasses === "1",
        beard: beard === "1",
        moustache: moustache === "1",
        expression,
        hood,
        pose,
      },
      hood === "lyra" ? { shoe: "#c6adfa", pleat: "#a28ad8", robe: "#8064ba" } : { ...defaultInks, robe: "#" + robe },
    ),
  );
}

// A file still being written has no closing tag.
export const complete = (svg) => svg.endsWith("</svg>");
