// Puts a preview's page, style and scripts into one file that needs no server.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { themes } from "../shared/choir/themes.js";

/** Modules as plain script, each keeping its own names and leaving out only its exports. */
export async function joined(folder, modules) {
  const read = (file) => readFile(new URL(file, folder), "utf8");
  const parts = await Promise.all(modules.map(async (file) => {
    // A script without exports comes as its file and the names wanted from it.
    const [from, wanted] = [file].flat(1);
    const source = await read(from);
    const names = wanted ? [wanted] : [...source.matchAll(/^export (?:const|function) (\w+)/gm)].map((m) => m[1]);
    const body = source.replace(/^import .*$/gm, "").replace(/^export /gm, "");
    return `const {${names}} = (() => {\n${body}\nreturn {${names}};\n})();`;
  }));
  return parts.join("\n");
}
export async function bundle(folder, modules, name, styles = ["style.css"]) {
  const read = (file) => readFile(new URL(file, folder), "utf8");
  const parts = await joined(folder, modules);
  const vars = Object.entries(themes.Midnight).map(([k, v]) => `--${k}:${v}`).join(";");
  const [page, app, ...css] = await Promise.all(["page.html", "app.js", ...styles].map(read));
  const out = new URL("../artifacts/", import.meta.url);
  await mkdir(out, { recursive: true });
  await writeFile(new URL(name + ".html", out), page
    .replace("/*theme*/", () => vars)
    .replace("/*style*/", () => css.join("\n"))
    .replace("/*script*/", () => parts + "\n" + app));
}
