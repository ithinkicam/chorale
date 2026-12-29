import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile, rename } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { director } from "../shared/choir/cast.js";
import { camiPicture, camiPictures, portrait } from "../shared/choir/portraits.js";
import { themes } from "../shared/choir/themes.js";
import { limits, longest } from "../shared/choir/terms.js";
import { portraitSvg } from "./choir-assets.js";
import { iconPng } from "./phone/icons.js";
import { groups } from "../playroom/list.js";
import { joined } from "../playroom/bundle.js";
import { pageFolder, pageModules } from "../return/build.js";
import { buildIndex } from "../return/index/index.js";
const src = (file) =>
  readFile(new URL("../mobile/" + file, import.meta.url), "utf8");
const pictureUrl = (rows) =>
  "data:image/svg+xml;base64," + Buffer.from(portraitSvg(rows)).toString("base64");
const cami = Object.fromEntries(
  Object.entries(camiPictures).map(([name, words]) => [name, { words, src: pictureUrl(camiPicture(name)) }]),
);
const lyra = portrait(
  { hood: "lyra", style: 2, hair: 0, expression: "sheepish" },
  { shoe: "#c6adfa", pleat: "#a28ad8", robe: "#8064ba" },
);
const lyraUrl = pictureUrl(lyra);
let css =
  ":root{" +
  Object.entries(themes.Midnight)
    .map(([key, value]) => "--" + key + ":" + value)
    .join(";") +
  "}";
for (const [style, weight] of [
  ["Regular", 400],
  ["SemiBold", 600],
]) {
  const data = await readFile(
    join(homedir(), "Library/Fonts/IBMPlexMono-" + style + ".otf"),
    "base64",
  );
  css +=
    "@font-face{font-family:Plex;font-weight:" +
    weight +
    ";src:url(data:font/otf;base64," +
    data +
    ") format('opentype')}";
}
const styles = (await src("style.css")) + "\n" + (await src("bar.css")) + "\n" + (await src("attention/attention.css")) + "\n" + (await src("attention/nook.css")) + "\n" + (await src("profile.css")) + "\n" + (await src("asking/asks.css")) + "\n" + (await src("asking/usage.css")) + "\n" + (await src("reader/reader.css")) + "\n" + (await src("attention/stand/stand.css")) + "\n" + (await src("../return/page/view.css")),
  code =
    `function lyraPortrait() { return "${lyraUrl}"; }\n` +
    (await src("attention/words.js")) +
    (await src("attention/attention.js")) +
    "\n" +
    (await src("asking/requests.js")) +
    "\n" +
    (await src("asking/asks.js")) +
    "\n" +
    (await src("asking/homeward.js")) +
    "\n" +
    "const usageWords = (() => {\n" +
    (await src("../shared/choir/room/usage/words.js")).replace(/^export /gm, "") +
    "\nreturn { near, over, leftWords, limitWords, paceWords, ageWords, tightest };\n})();\n" +
    (await src("asking/usage.js")) +
    "\n" +
    (await src("drafts.js")).replace(/^export /gm, "") +
    "\n" +
    (await src("attention/notify.js")) +
    "\n" +
    "const { MAX_PHOTOS, MAX_SOURCE_BYTES, MAX_OUTPUT_BYTES, MAX_EDGE, validatePhotoFile, encodePhoto } = (() => {\n" +
    (await src("photos/rules.js")).replace(/^export /gm, "") +
    "\nreturn { MAX_PHOTOS, MAX_SOURCE_BYTES, MAX_OUTPUT_BYTES, MAX_EDGE, validatePhotoFile, encodePhoto };\n})();\n" +
    (await src("photos/draft.js")) +
    "\n" +
    "const { nameToRepeat, settle } = (() => {\n" +
    (await src("photos/unsure.js")).replace(/^export /gm, "") +
    "\nreturn { nameToRepeat, settle };\n})();\n" +
    "\n" +
    (await src("queue.js")).replace(/^export /gm, "") +
    "\n" +
    "const { places, iconFrom, nav } = (() => {\n" +
    (await src("../playroom/places.js")).replace(/^export /gm, "") +
    "\nreturn { places, iconFrom, nav };\n})();\n" +
    "const { blocksOf } = (() => {\n" +
    (await src("../shared/conversation/blocks.js")).replace(/^export /gm, "") +
    "\nreturn { blocksOf };\n})();\n" +
    "const { withEmoji } = (() => {\n" +
    (await src("../shared/conversation/emoji.js")).replace(/^export /gm, "") +
    "\nreturn { withEmoji };\n})();\n" +
    "const { math } = (() => {\n" +
    (await src("../shared/conversation/math.js")).replace(/^export /gm, "") +
    "\nreturn { math };\n})();\n" +
    "const { plainer } = (() => {\n" +
    (await src("../shared/conversation/plainer.js")).replace(/^import .*$/gm, "").replace(/^export /gm, "") +
    "\nreturn { plainer };\n})();\n" +
    "const { spokenParts } = (() => {\n" +
    (await src("../shared/conversation/aloud.js")).replace(/^import .*$/gm, "").replace(/^export /gm, "") +
    "\nreturn { spokenParts };\n})();\n" +
    "const marked = ((module) => {\nconst exports = module.exports;\n" +
    (await src("../vendor/marked/marked.umd.js")) +
    "\nreturn module.exports;\n})({ exports: {} });\n" +
    (await src("markdown.js")) +
    "\n" +
    (await src("aloud.js")) +
    "\n" +
    (await src("reader/paths.js")).replace(/^export /gm, "") +
    "\n" +
    (await src("reader/pictures.js")) +
    "\n" +
    (await src("place.js")).replace(/^export /gm, "") +
    "\n" +
    (await src("attention/stand/passage.js")).replace(/^import .*\n/gm, "").replace(/^export /gm, "") +
    (await src("attention/stand/apart.js")).replace(/^export /gm, "") +
    (await src("attention/stand/kept.js")).replace(/^export /gm, "") +
    (await src("attention/stand/stand.js")) +
    "\n" +
    "const { reactionDefs, reactionInks, camiMarks } = (() => {\n" +
    (await src("../shared/choir/room/reaction-marks.js")).replace(/^export /gm, "") +
    "\nreturn { reactionDefs, reactionInks, camiMarks };\n})();\n" +
    (await src("room/note.js")).replace(/^import .*\n/gm, "").replace(/^export /gm, "") +
    (await src("room/page.js")) +
    "\n" +
    (await src("cami.js")) +
    "\n" +
    "const { readShelf, shelfView, dayOf } = (() => {\n" +
    (await joined(pageFolder, pageModules)) +
    "\nreturn { readShelf, shelfView, dayOf };\n})();\n" +
    "const sketchTitles = "+JSON.stringify(Object.fromEntries(groups.flatMap(g=>g.items.map(i=>[i.name,i.title]))))+";\n" +
    (await src("../return/page/start.js")).replace(/^export /gm, "") +
    (await src("../return/page/talk.js")) + "\n" +
    (await src("../return/page/margin.js")) + "\n" +
    (await src("../return/page/phone.js")) +
    "\n" +
    "const { glance, resting, conversationBookmark, singerNook } = (() => {\n" +
    (await src("../shared/choir/room/note-words.js")).replace(/^export /gm, "") +
    (await src("attention/bookmark.js")) +
    (await src("attention/glance.js")).replace(/^export /gm, "") +
    (await src("attention/ledge.js")).replace(/^export /gm, "") +
    (await src("attention/nook-art.js")).replace(/^import .*$/gm, "").replace(/^export /gm, "") +
    (await src("attention/nook.js")).replace(/^import .*$/gm, "").replace(/^export /gm, "") +
    "\nreturn { glance, resting, conversationBookmark, singerNook };\n})();\n" +
    (await src("attention/acknowledge.js")) +
    "\n" +
    (await src("lyra/list.js")) +
    "\n" +
    (await src("lyra/lyra.js")) +
    "\n" +
    (await src("update.js")) +
    "\n" +
    (await src("reader/reader.js")) +
    "\n" +
    (await src("phone.js"));
// Only the notes named in the selection, as they were last committed. The server never reads them.
const projects = buildIndex(fileURLToPath(new URL("../return/selection.json", import.meta.url)), { committed: true });
const page = (await src("page.html"))
  .replace("/*CSS*/", () => css + "\n")
  .replace("/*STYLE*/", () => styles)
  .replace("/*DATA*/", () => "const camiPictures = " + JSON.stringify(cami) + ";const storyLimits = " + JSON.stringify({ ...limits, pronouns: longest }) + ";const projectIndex = " + JSON.stringify(projects).replaceAll("<", "\\u003c") + ";")
  .replace("/*JS*/", () => code);
// The page carries its own version, to compare with the one being served.
const version = createHash("sha256").update(page).digest("hex").slice(0, 12);
const html = page.replace("/*VERSION*/", () => `const pageVersion = "${version}";`);
const dir = new URL("../artifacts/phone/", import.meta.url);
await mkdir(dir, { recursive: true });
await writeFile(new URL("next.html", dir), html);
await writeFile(new URL("next.txt", dir), version + "\n");
await rename(new URL("next.html", dir), new URL("index.html", dir));
await rename(new URL("next.txt", dir), new URL("version.txt", dir));
for (const file of ["sw.js", "manifest.webmanifest"])
  await writeFile(new URL(file, dir), await src(file));
const face = portrait(director());
for (const size of [48, 180, 192, 512])
  await writeFile(
    new URL(`icon-${size}.png`, dir),
    iconPng(face, size, themes.Midnight.background),
  );
