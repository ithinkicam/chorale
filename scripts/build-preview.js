import { readFileSync, writeFileSync } from "node:fs";
const read = (file) =>
  readFileSync(new URL("../" + file, import.meta.url), "utf8");
const source = [
  "shared/choir/cast.js",
  "playroom/singers.js",
  "shared/choir/portraits.js",
  "shared/choir/themes.js",
  "playroom/rehearsal.js",
]
  .map(read)
  .join("\n");
writeFileSync(
  new URL("../preview/index.html", import.meta.url),
  read("preview/page.html").replace("/*APP*/", () => source),
);
