// The real helper in folders of its own, with a voice that makes no sound. The
// stand-in takes 10 ms a letter and prints each piece as it starts.
import { execFileSync, spawn } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { swiftCache, temporary } from "../../tests/tidy/temporary.js";

export const root = temporary("chorale-aloud-check");
export const helper = join(root, "aloud");
export const build = () =>
  execFileSync("/usr/bin/swiftc", ["-suppress-warnings", "-module-cache-path", swiftCache,
    fileURLToPath(new URL("Aloud.swift", import.meta.url)), "-o", helper]);
export function folderFor(name, mode = "700") {
  const folder = join(root, name);
  execFileSync("/bin/mkdir", ["-m", mode, folder]);
  return folder;
}

let made = 0;
export function reading(words, now = "a-1 0", args = []) {
  const folder = folderFor("f" + ++made);
  if (words) writeFileSync(join(folder, "a-1.words"), typeof words === "string" ? words : JSON.stringify(words));
  if (now !== null) writeFileSync(join(folder, "now"), now);
  const child = spawn(helper, [folder, "a-1", "--stand-in", ...args], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (text) => (out += text));
  const lines = () => out.trim().split("\n");
  return {
    folder, child,
    talking: new Promise((done) => child.stdout.once("data", done)),
    ended: new Promise((done) => child.on("close", (code) => done({ code, lines: lines() }))),
    beat(text) {
      // Herdr swaps a file in one step, so the helper never sees half of it.
      writeFileSync(join(folder, "next"), text);
      renameSync(join(folder, "next"), join(folder, "now"));
    },
  };
}
