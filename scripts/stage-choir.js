import { readFile, writeFile, mkdir, chmod, copyFile, cp, access, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { themes } from "../shared/choir/themes.js";
import { cast, director } from "../shared/choir/cast.js";
import { portrait, defaultInks } from "../shared/choir/portraits.js";
import { portraitSvg } from "../shared/choir/svg.js";
import { robeColour } from "../shared/liturgical.js";

const home = process.env.HERDR_APP_HOME || join(homedir(), ".config/herdr-app");
const composer = join(home, "mods/chorale-composer");
const notice = join(home, "mods/chorale-notice");
const toast = join(home, "mods/toast/main.js");
const folder = join(home, "mods/chorale-roster");
const target = join(home, "layouts/chorale-dev.json");
const marker = join(folder, ".chorale-development");
const read = async (path) => JSON.parse(await readFile(path, "utf8"));
const exists = (file) =>
  access(file).then(
    () => true,
    (error) => {
      if (error.code === "ENOENT") return false;
      throw error;
    },
  );
if ((await exists(folder)) && !(await exists(marker)))
  throw Error("Unmanaged roster folder");
if (
  (await exists(composer)) &&
  !(await exists(join(composer, ".chorale-development")))
)
  throw Error("Unmanaged composer folder");
if (
  (await exists(notice)) &&
  !(await exists(join(notice, ".chorale-development")))
)
  throw Error("Unmanaged notice folder");
if (!(await exists(toast))) throw Error("Herdr's toast is missing");
const current = (await exists(target)) ? await read(target) : null;
if (current && current.title !== "Chorale · Development")
  throw Error("Layout name already taken");
const base = current ?? (await read(join(home, "layouts/main.json")));
const sidebar = base.children.find((n) => n.id === "sidebar");
const lists = sidebar.children.find((n) => n.id === "sidebar-lists");
const agents = lists.children.find((n) => n.id === "agents");
if (!["sheet-side", "chorale-roster"].includes(agents.content.mod))
  throw Error("Unexpected agent list");
agents.content = { mod: "chorale-roster" };
base.title = "Chorale · Development";
base.preview = "mods/chorale-roster/preview.svg";
base.options = {
  ...base.options,
  read_aloud: {
    kind: "switch",
    label: "Read replies aloud",
    description: "Adds Read aloud to Conversation, in this Mac's own voice.",
    default: false,
  },
  singer_looks_up: {
    kind: "switch",
    label: "Singer looks up",
    description: "When a message reaches a singer, they look up from a book beside the draft. Nobody comes while Reduce Motion is on.",
    default: true,
  },
};
const t = themes.Midnight;
base.colors = {
  background: t.background,
  canvas: t.background,
  chrome: t.panel,
  surface: t.panel,
  foreground: t.text,
  muted: t.muted,
  dim: t.muted,
  selected: t.selected,
  hover: t.selected,
  accent: t.accent,
  working: t.action,
  blocked: t.waiting,
  done: t.action,
  idle: t.muted,
};
const bar = join(home, "mods/chorale-switch");
if ((await exists(bar)) && !(await exists(join(bar, ".chorale-development"))))
  throw Error("Unmanaged switch folder");
await mkdir(folder, { recursive: true });
await writeFile(marker, "Chorale development roster\n");
await writeFile(
  join(folder, "preview.svg"),
  portraitSvg(
    portrait(
      { ...cast()[0], pose: "working" },
      { ...defaultInks, robe: robeColour() },
    ),
  ),
);
const singerFiles = [
  "shared/choir/cast.js",
  "shared/choir/names.js",
  "shared/choir/roster.js",
  "shared/choir/people.js",
  "shared/choir/terms.js",
  "shared/choir/portraits.js",
  "shared/choir/svg.js",
  "shared/choir/faces.js",
  "shared/choir/stops.js",
  "shared/liturgical.js",
];
const readerFiles = [
  "shared/choir/codex.js",
  "shared/choir/notes.js",
  "shared/choir/match.js",
  "shared/session.js",
  "shared/conversation/conversation.js",
  "shared/antigravity.js",
  "native/composer/reader.js",
];
for (const file of [
  ...singerFiles,
  ...readerFiles,
  "native/roster/mod.json",
  "native/roster/profile.js",
  "shared/choir/requests.js",
  "native/roster/main.js",
]) {
  await copyFile(
    new URL("../" + file, import.meta.url),
    join(folder, file.split("/").at(-1)),
  );
}
execFileSync("herdr-app", ["check", folder], {
  stdio: "inherit",
  timeout: 15000,
});
const work = base.children.find((node) => node.id === "work");
const bottom = work.children.findIndex((n) => n.id === "chorale-composer");
if (bottom >= 0)
  work.children[bottom] = {
    id: "work-bottom",
    type: "row",
    children: [],
    size: { px: 8 },
  };
const tabs = work.children.findIndex((n) => n.id === "tabs");
if (tabs >= 0)
  work.children[tabs] = {
    id: "chorale-bar",
    type: "row",
    size: { px: 46 },
    resizable: false,
    children: [
      { ...work.children[tabs], size: { weight: 1 } },
      {
        id: "chorale-mode",
        type: "block",
        size: { px: 220 },
        content: { mod: "chorale-switch" },
      },
    ],
  };
const sheet = work.children
  .find((n) => n.id === "work-body")
  .children.find((n) => n.id === "sheet");
const main = sheet.children.findIndex((n) => n.id === "main");
if (main >= 0)
  sheet.children[main] = {
    id: "chorale-work",
    type: "stack",
    active: "main",
    children: [
      sheet.children[main],
      {
        id: "chorale-reader",
        type: "block",
        background: "background",
        content: { mod: "chorale-composer" },
      },
    ],
  };
if (
  !sheet.children.some((n) => n.id === "chorale-work") ||
  !work.children.some((n) => n.id === "chorale-bar")
)
  throw Error("Unknown work area");
await writeFile(
  join(folder, "director.svg"),
  portraitSvg(portrait(director())),
);
// Herdr doesn't watch hidden folders. The phone server runs this copy too, so a
// new one is tried before it takes the old one's place.
async function stageDiagrams(dir) {
  const from = new URL("../node_modules/", import.meta.url);
  const [to, next, old] = ["", "-next", "-old"].map((end) => join(dir, ".diagram" + end));
  for (const left of [next, old]) await rm(left, { recursive: true, force: true });
  await mkdir(next, { recursive: true });
  try {
    for (const file of ["read.js", "draw.js", "main.js"])
      await copyFile(new URL("../native/diagram/" + file, import.meta.url), join(next, file));
    await writeFile(join(next, "package.json"), '{ "type": "module" }\n');
    for (const part of [
      "beautiful-mermaid/package.json",
      "beautiful-mermaid/LICENSE",
      "beautiful-mermaid/dist/index.js",
      "elkjs/package.json",
      "elkjs/LICENSE.md",
      "elkjs/lib/elk.bundled.js",
      "entities/package.json",
      "entities/LICENSE",
      "entities/dist",
    ])
      await cp(new URL(part, from), join(next, "node_modules", part), { recursive: true });
    execFileSync(process.execPath, [join(next, "main.js"), "svg", "flowchart LR\n A --> B"], { stdio: "pipe", timeout: 10000 });
  } catch (error) {
    await rm(next, { recursive: true, force: true });
    return console.log("Diagrams unchanged, as this copy doesn't work. Try npm install. " + error.message.split("\n")[0]);
  }
  if (await exists(to)) await rename(to, old);
  await rename(next, to);
  await rm(old, { recursive: true, force: true });
}
// Only this Mac's own user can open the folder the words pass through.
async function stageAloud(dir) {
  const words = join(dir, ".aloud");
  await mkdir(words, { recursive: true });
  await chmod(words, 0o700);
  await copyFile(new URL("../vendor/marked/marked.umd.js", import.meta.url), join(dir, "marked.umd.js"));
  execFileSync("/usr/bin/swiftc", ["-suppress-warnings", "native/aloud/Aloud.swift", "-o", join(dir, "aloud")], {
    stdio: "inherit",
    timeout: 90000,
  });
}
async function stage(dir, source, files) {
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, ".chorale-development"),
    "Chorale development mod\n",
  );
  if (dir === composer) {
    execFileSync(
      "/usr/bin/swiftc",
      ["native/composer/Screenshot.swift", "-o", join(composer, "snapshot")],
      { stdio: "inherit", timeout: 90000 },
    );
    await stageAloud(composer);
  }
  for (const file of [
    "native/composer/delivery.js",
    "native/composer/mode.js",
    ...files,
    source + "/mod.json",
    source + "/main.js",
  ]) {
    await copyFile(
      new URL("../" + file, import.meta.url),
      join(dir, file.split("/").at(-1)),
    );
  }
  execFileSync("herdr-app", ["check", dir], {
    stdio: "inherit",
    timeout: 15000,
  });
}
await stage(composer, "native/composer", [
  ...singerFiles,
  ...readerFiles,
  "native/composer/follow.js",
  "native/composer/drafts.js",
  "native/composer/presence.js",
  "native/composer/attachments.js",
  "native/composer/links.js",
  "native/composer/reading.js",
  "native/composer/messages.js",
  "native/composer/pictures.js",
  "native/composer/tables.js",
  "native/composer/diagrams.js",
  "native/composer/bookmark.js",
  "native/composer/bookmark.svg",
  "shared/choir/room/left-note.js",
  "shared/choir/room/note-words.js",
  "native/aloud/speaker.js",
  "native/aloud/replies.js",
  "native/noticing/notice.js",
  "native/noticing/figure.js",
  "shared/pose.js",
  "shared/sprite.js",
  "shared/conversation/aloud.js",
  "shared/conversation/blocks.js",
  "shared/conversation/emoji.js",
  "shared/conversation/math.js",
  "shared/conversation/plainer.js",
  "shared/conversation/queue.js",
]);
await stageDiagrams(composer);
await stage(bar, "native/switch", []);
await mkdir(notice, { recursive: true });
// Everything but an agent's notice keeps the look of the installed Herdr.
await copyFile(toast, join(notice, "toast.js"));
await stage(notice, "native/notice", [...singerFiles, "native/notice/notices.js"]);
base.toast = "chorale-notice";
const body = work.children.find((n) => n.id === "work-body");
body.floating = [
  ...(body.floating ?? []).filter((n) => n.id !== "chorale-notices"),
  {
    id: "chorale-notices",
    content: { mod: "chorale-notice" },
    edge: "top",
    align: "start",
  },
];
await writeFile(target, JSON.stringify(base, null, 2) + "\n");
console.log("Staged chorale-dev without switching layouts");
