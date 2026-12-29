import { readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const STATUSES = new Set(["planned", "built", "later"]);
const VERIFIES = new Set(["test", "screen"]);

export function passingTests(tap) {
  const passing = new Set();
  for (const line of tap.split("\n")) {
    const m = /^\s*ok \d+ - (.+?)(?: # .*)?$/.exec(line);
    if (m) passing.add(m[1].trim());
  }
  return passing;
}

export function problems(lists, passing) {
  const found = [];
  const seen = new Set();
  for (const { file, list } of lists) {
    for (const b of list.behaviours ?? []) {
      const where = `${file}: "${b.name}"`;
      if (seen.has(b.name)) found.push(`${where} is listed twice`);
      seen.add(b.name);
      if (!STATUSES.has(b.status)) found.push(`${where} has unknown status ${b.status}`);
      if (!VERIFIES.has(b.verify)) found.push(`${where} has unknown verify ${b.verify}`);
      if (b.status === "built" && b.verify === "test" && !passing.has(b.name)) found.push(`${where} is built but has no passing test of that name`);
    }
  }
  return found;
}

function main() {
  const dir = "docs/behaviours";
  const lists = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => ({ file: join(dir, f), list: JSON.parse(readFileSync(join(dir, f), "utf8")) }));
  let tap = "";
  try {
    tap = execFileSync(process.execPath, ["--test", "--test-reporter=tap", "tests/**/*.test.js", "return/**/*.test.js"], { encoding: "utf8" });
  } catch (e) {
    tap = e.stdout ?? "";
  }
  const found = problems(lists, passingTests(tap));
  for (const list of lists) {
    const all = list.list.behaviours;
    const count = (s) => all.filter((b) => b.status === s).length;
    console.log(`${list.file}: ${count("built")} built, ${count("planned")} planned, ${count("later")} later`);
  }
  if (found.length) {
    for (const p of found) console.error(p);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
