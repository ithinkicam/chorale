// Builds the Playroom and each page in it, as part of the phone site.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import "../scripts/build-phone.js";
import { cast, director } from "../shared/choir/cast.js";
import { portrait } from "../shared/choir/portraits.js";
import { portraitSvg } from "../shared/choir/svg.js";
import { dyes } from "../shared/choir/themes.js";
import { nav, playroom } from "../playroom/places.js";
import { guide } from "../return/projects/guide.js";
import { groups } from "../playroom/list.js";
import { inOwnHat } from "../playroom/singers.js";

const owner = new Map();
const retired = new Set();
for (const [id,p] of Object.entries(guide)) {
  for (const key of [...(p.sketches ?? []), ...(p.archive ?? [])]) {
    if (!groups.some(g=>g.items.some(item=>item.name===key))) throw Error("Missing sketch "+key);
    owner.set(key,id);
  }
  for (const key of p.archive ?? []) retired.add(key);
}
const parentLink = key => owner.has(key) ? `<a class="back" href="../?view=projects&project=${owner.get(key)}">Project ↗</a>` : "";
const root = new URL("../artifacts/", import.meta.url);
const dir = new URL("phone/previews/", root);
const phone = await readFile(new URL("phone/index.html", root), "utf8");
const looks = phone.slice(phone.indexOf(":root{"), phone.indexOf("\n", phone.indexOf(":root{")));
const read = (file) => readFile(new URL(file, import.meta.url), "utf8");
const styles = looks + "\n" + (await read("../playroom/style.css")) + (await read("../mobile/bar.css"));
// Her text size, as the phone page keeps it. It is read here only if it is one of the phone's own.
const sizes = "[17,20,23,26,30]";
const size =
  `<script>let size="";try{const s=Number(localStorage.getItem("choraleSize"));if(${sizes}.includes(s)){size=String(s);document.documentElement.style.fontSize=s+"px"}}catch{}</script>`;
const shell = (title, body) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${title} · Chorale</title><style>${styles}</style>${size}${body}</html>`;
// A frame's name has to be there before the frame is, or Chrome's preview never hears it.
const framed =
  '<script>{const frame=document.querySelector("template").content.firstChild;frame.name=size;document.body.append(frame)}</script>';
// iOS doesn't tell a frame about the keyboard, so the page around it makes room.
const room =
  "<script>const fit=()=>{document.body.style.height=visualViewport.height+'px';scrollTo(0,0)};visualViewport.addEventListener('resize',fit);fit()</script>";
// The list scrolls inside its page, and a browser keeps only a whole page's place.
// So the place is kept with this step of her history when she follows a link, or an alert takes her elsewhere.
const place =
  '<script>{const list=document.querySelector("main"),back=()=>{const at=history.state?.place;if(at>=0)list.scrollTop=at},keep=()=>history.replaceState({place:list.scrollTop},"");document.addEventListener("click",e=>e.target.closest("a")&&keep(),true);addEventListener("pagehide",keep);back();addEventListener("load",()=>requestAnimationFrame(back))}</script>';
// The server sandboxes previews, and reading storage there is an error. This
// stands in for it and forgets everything when the page goes. Asking for the
// service worker is an error there too, so a preview is told there is none.
// Her text size comes in as the frame's name, the one thing a preview is told.
// Its styles use it as --size, and a copy of the phone page finds it as a setting.
const memory = `<script>{const size=${sizes}.map(String).find(s=>s===window.name),kept=new Map(size?[["choraleSize",size]]:[]);if(size)document.documentElement.style.setProperty("--size",size+"px");const store={getItem:k=>kept.get(k)??null,setItem:(k,v)=>void kept.set(k,String(v)),removeItem:k=>void kept.delete(k)};Object.defineProperty(window,"localStorage",{value:store});Object.defineProperty(navigator,"serviceWorker",{value:undefined})}</script>`;

// A preview taken off the list goes with it.
await rm(dir, { recursive: true, force: true });
await mkdir(dir, { recursive: true });
for (const { name, title, made, build = `./${name}/build.js` } of groups.flatMap((group) => group.items)) {
  await import(build);
  const page = await readFile(new URL(made, root), "utf8");
  const head = '<meta charset="utf-8">';
  if (page.split(head).length !== 2) throw Error(name + " needs exactly one " + head);
  await writeFile(new URL(name + ".page.html", dir), page.replace(head, () => head + memory));
  await writeFile(
    new URL(name + ".html", dir),
    shell(title, `<div class="preview-links"><a class="back" href="${retired.has(name) ? "./" : "./#"+name}">‹ ${playroom}</a>${parentLink(name)}</div><template><iframe title="${title}" src="${name}/page" sandbox="allow-scripts allow-forms"></iframe></template>${framed}${room}`),
  );
}
const picture = ({ name, robe, ...look }) => {
  const person = name === "Cami" ? director() : inOwnHat({ ...cast().find((p) => p.name === name), ...look });
  const svg = portraitSvg(portrait(person, robe ? { robe: dyes[robe] } : {}));
  return `<img alt="" src="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}">`;
};
const card = ({ name, title, about, face }) =>
  `<li id="${name}"><h3><a href="${name}">${picture(face)}<span>${title}</span></a></h3><p>${about}</p></li>`;
await writeFile(
  new URL("index.html", dir),
  shell(
    playroom,
    `<main tabindex="0" aria-label="${playroom}"><h1>${playroom}</h1><p>These are sketches. Nothing here changes a live conversation.</p>${groups
      .map(({ title, items }) => `<section><h2>${title}</h2><ul>${items.filter(i=>!retired.has(i.name)).map(card).join("")}</ul></section>`)
      .join("")}</main>${nav("previews", "../")}${place}`,
  ),
);
