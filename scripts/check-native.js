import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";
import assert from "node:assert/strict";

const call = (...args) =>
  execFileSync("herdr-app", args, { encoding: "utf8", timeout: 8000 });
const status = () => JSON.parse(call("status"));
const command = (action, args = {}) => call("do", action, JSON.stringify(args));
const change = (name) => command("layout.switch", { name });
const initial = status();
const config =
  process.env.HERDR_APP_HOME || join(homedir(), ".config/herdr-app");
const layout = JSON.parse(
  readFileSync(join(config, "layouts/chorale-dev.json"), "utf8"),
);
const width = layout.children.find((node) => node.id === "sidebar").size.px;
if (!Number.isFinite(width)) throw Error("Expected a sidebar width in pixels");
if (Math.abs(initial.zoom * 10 - Math.round(initial.zoom * 10)) > 0.001)
  throw Error("Cannot restore custom zoom");
const folder = mkdtempSync(join(tmpdir(), "chorale-native-"));
console.log("Private native captures", folder);
const resize = (px) => command("layout.resize", { id: "sidebar", px });
function zoom(target) {
  for (let i = 0; i < 10; i++) {
    const now = status().zoom;
    if (Math.abs(now - target) < 0.01) return;
    command(now < target ? "app.zoom_in" : "app.zoom_out");
  }
  throw Error("Zoom target not reachable");
}
function check(name) {
  const current = status();
  assert.equal(current.layout, "chorale-dev");
  assert.equal(current.focused_pane, initial.focused_pane);
  assert.deepEqual(current.errors, []);
  call("shot", join(folder, name + ".png"));
  console.log(name, current.zoom);
}
const floats = Object.keys(initial.floats).filter((id) => id !== "chorale-notices");
if (initial.overlays.length || floats.length)
  throw Error("Close overlays before running");
try {
  change("chorale-dev");
  zoom(1.7);
  resize(268);
  check("initial");
  resize(76);
  check("rail");
  resize(268);
  zoom(2);
  check("large");
  zoom(1.7);
  check("expanded");
} finally {
  try {
    resizeIfDev();
  } finally {
    try {
      zoom(initial.zoom);
    } finally {
      change(initial.layout);
    }
  }
}
function resizeIfDev() {
  if (status().layout === "chorale-dev") resize(width);
}
assert.equal(status().layout, initial.layout);
assert.equal(status().focused_pane, initial.focused_pane);
assert.equal(status().zoom, initial.zoom);
