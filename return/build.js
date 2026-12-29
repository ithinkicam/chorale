// node return/build.js [selection.json] [--out folder] [--check]
// Puts the shelf's page and its projects.json in one folder, artifacts/return unless told otherwise.
import { copyFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { bundle } from "../playroom/bundle.js";
import { buildIndex } from "./index/index.js";
import { writeIndex } from "./index/write.js";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
export const usual = here("../artifacts/return");

/** Everything the shelf is drawn with, for this page and for the phone's. */
export const pageFolder = new URL("page/", import.meta.url);
export const pageModules = [
  "../../shared/choir/cast.js", "../../shared/choir/portraits.js",
  ["../../playroom/drawn/keepsakes.js", "wearing"], ["../../playroom/drawn/figure.js", "figure"],
  "../projects/guide.js", "quests.js", ["../../playroom/singers.js", "here"], "pictures.js", "shelf.js", "pocket.js", "told.js", "view.js",
];

/** The page itself, holding no projects. */
export async function buildPage(folder = usual) {
  await mkdir(usual, { recursive: true });
  await bundle(pageFolder, pageModules, "return/index", ["style.css", "view.css"]);
  if (resolve(folder) === usual) return;
  await mkdir(folder, { recursive: true });
  await copyFile(join(usual, "index.html"), join(folder, "index.html"));
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: "string" }, check: { type: "boolean" } } });
  if (positionals.length > 1) throw Error("Usage: node return/build.js [selection.json] [--out folder] [--check]");
  const out = resolve(values.out ?? usual);
  // A note that can't be read stops here, with the earlier shelf untouched.
  const index = buildIndex(resolve(positionals[0] ?? here("selection.json")));
  console.log(writeIndex(index, join(out, "projects.json"), values.check));
  if (values.check) return;
  await buildPage(out);
  console.log(`To see it, run:\npython3 -m http.server 8123 --bind 127.0.0.1 --directory "${out}"\nThen open http://127.0.0.1:8123`);
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
