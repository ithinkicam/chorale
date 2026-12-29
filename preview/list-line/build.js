// The real phone page with made-up singers and one idea added. One file, no server.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { faceId, faceSvg } from "../../shared/choir/faces.js";
import "../../scripts/build-phone.js";

const read = (file) => readFile(new URL(file, import.meta.url), "utf8");
const faces = Object.fromEntries(
  ["wren", "rook", "lark", "finch", "moss", "ilse", "sage", "fern"].map((name, i) => {
    const look = { skin: i % 5, hair: (i * 2) % 4, style: i % 3, glasses: i % 4 === 0, beard: false, moustache: false };
    return [name, "data:image/svg+xml;base64," + Buffer.from(faceSvg(faceId(look, ["claude", "codex", "antigravity"][i % 3], "idle", ["#7b5ea7", "#3f7f6d", "#a0563b"][i % 3]))).toString("base64")];
  }),
);
const once = (text, find, put) => {
  if (text.split(find).length !== 2) throw Error("The phone page has changed: " + find);
  return text.replace(find, () => put);
};
let page = await read("../../artifacts/phone/index.html");
const start = "<script>const pageVersion";
page = once(page, "</style></head>", "\n" + (await read("line.css")) + "</style></head>");
page = once(page, start, "<script>const madeUpFaces=" + JSON.stringify(faces) + ";\n" + (await read("singers.js")) + "\n" + (await read("still.js")) + "\n" + (await read("line.js")) + "</script>\n" + start);
const list = `    paintAsks(asking);
    const next = JSON.stringify([agents, agents.map(agentWord), queue, offline, loaded, trouble]);
    if (next === painted) return;
    painted = next;
    const rows = inPlace(agents)
`;
page = once(page, list, `    listIdea.paint(agents, main);
    const next = JSON.stringify([agents, agents.map(agentWord), queue, offline, loaded, trouble]);
    if (next === painted) return void still.settle();
    if (still.holds(agents)) return void (painted = null);
    painted = next;
    const rows = still.inOrder(agents)
`);
const kept = "  // The same rows stay, so a finger, a screen reader and the faces keep their place.\n  const kept = new Map();\n";
page = once(page, kept, kept + "  const still = stillList(main, kept, () => paint());\n");
page = once(page, "        row.drawn = drawn;\n", '        row.drawn = drawn;\n        row.style.height = "";\n');
page = once(page, "      agentList.timer = setTimeout(load, 5000);\n", "      agentList.timer = setTimeout(load, 5000);\n      still.heard();\n");
const last = "  main.scrollTop = agentList.y;\n  load();\n";
page = once(page, last, last.replace("  load();\n", "  agentList.back = () => {\n    still.back();\n    painted = null;\n    load();\n  };\n  load();\n"));
page = once(page, "  else agentsView();\n", "  else {\n    agentsView();\n    listIdea.controls();\n  }\n");
// These point at Cami's real phone server.
page = page.replace(/<link rel="(?:manifest|icon|apple-touch-icon)"[^>]*>\n?/g, "");
page = once(page, "<title>Chorale</title>", "<title>Who needs you, a preview</title>");
const out = new URL("../../artifacts/list-line/", import.meta.url);
await mkdir(out, { recursive: true });
await writeFile(new URL("index.html", out), page);
if (process.argv[1] === fileURLToPath(import.meta.url)) console.log("Open " + fileURLToPath(new URL("index.html", out)));
