import { readFile, writeFile, mkdir } from "node:fs/promises";
import { portrait, defaultInks } from "../../shared/choir/portraits.js";
import { cast } from "../../shared/choir/cast.js";
import { themes } from "../../shared/choir/themes.js";
import { recline } from "./rig.js";
import { notice } from "../../native/noticing/notice.js";

const players = ["June", "Kit", "Agnes"].map((name, index) => {
  const person = cast().find(p => p.name === name);
  const hood = ["codex", "claude", "claude"][index];
  const singer = {...person, hood};
  const rows = portrait(singer).slice(0,42);
  return { name, skin: defaultInks.skin[person.skin], rows,
    notice: notice(singer,defaultInks,portrait),
    recline: {flat: recline(rows,-43,43), propped: recline(rows,-61,40)} };
});
const read = name => readFile(new URL(name, import.meta.url), "utf8");
const vars = Object.entries(themes.Midnight).map(([k,v]) => "--"+k+":"+v).join(";");
const data = JSON.stringify({players, inks:defaultInks});
const source = [await read("poses.js"),await read("draw.js"),await read("play.js")].join("\n");
const html = (await read("page.html"))
  .replace("/*theme*/", () => vars);
const css = await read("style.css");
await mkdir("artifacts",{recursive:true});
await writeFile("artifacts/socks.html",html.replace("/*style*/",()=>css)
  .replace("/*script*/",()=> "const {players, inks} = "+data+";\n"+source));
