// The real phone page, plus the switch, plus invented answers. One file, no server.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { faceId, faceSvg } from "../../shared/choir/faces.js";
import { portraitSvg } from "../../shared/choir/svg.js";
import { resting } from "./resting.js";
import "../../scripts/build-phone.js";

const read = (file) => readFile(new URL(file, import.meta.url), "utf8");
const data = (svg) => "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
const singer = (name, skin, hair, style, glasses, hood, robe) => {
  const look = { skin, hair, style, glasses, beard: false, moustache: false };
  return {
    [name]: data(faceSvg(faceId(look, hood, "idle", robe))),
    [name + "Resting"]: data(portraitSvg(resting({ ...look, hood }, { robe }))),
  };
};
const faces = {
  ...singer("wren", 2, 1, 1, true, "claude", "#7b5ea7"),
  ...singer("rowan", 4, 0, 2, false, "codex", "#3f7f6d"),
  ...singer("sage", 1, 3, 0, false, "antigravity", "#a0563b"),
};
const kettle = data(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120"><rect width="160" height="120" fill="#e8dcc4"/><path d="M45 100h70l-10-55H55zM115 60l25-20M60 45q20-35 40 0" fill="#486581" stroke="#243b53" stroke-width="6"/></svg>',
);
const once = (text, find, put) => {
  if (text.split(find).length !== 2) throw Error("The phone page has changed: " + find);
  return text.replace(find, () => put);
};
let page = await read("../../artifacts/phone/index.html");
const start = "<script>const pageVersion";
page = once(page, "</style></head>", "\n" + (await read("quiet.css")) + "</style></head>");
page = once(
  page,
  start,
  "<script>const madeUpFaces=" + JSON.stringify(faces) + ";const madeUpPicture=" + JSON.stringify(kettle) + ";\n" +
    (await read("invented.js")) + "\n" + (await read("quiet.js")) + "</script>\n" + start,
);
// These point at Cami's real phone server.
page = page.replace(/<link rel="(?:manifest|icon|apple-touch-icon)"[^>]*>\n?/g, "");
page = once(page, "<title>Chorale</title>", "<title>Quieter screens, a preview</title>");
const out = new URL("../../artifacts/just-words/", import.meta.url);
await mkdir(out, { recursive: true });
await writeFile(new URL("index.html", out), page);
if (process.argv[1] === fileURLToPath(import.meta.url))
  console.log("Open " + fileURLToPath(new URL("index.html", out)));
