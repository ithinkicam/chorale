// Runs tests with a temporary folder of their own, and fails if they leave
// anything in it. Takes the same arguments as `node --test`.
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { temporary, swiftCache } from "./temporary.js";

// The Mac's own tools and Node put these here, not a test.
const known = ["node-compile-cache", "xcrun_db"];
const folder = temporary("chorale-tests");
const child = spawn(process.execPath, ["--test", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, TMPDIR: folder + "/", CHORALE_SWIFT_CACHE: swiftCache },
});
let stopped = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, () => {
    stopped = true;
    child.kill(signal);
  });
child.on("close", (code) => {
  const left = readdirSync(folder).filter((name) => !known.includes(name));
  process.exitCode = code ?? 1;
  if (stopped) process.exitCode ||= 1;
  else if (left.length) {
    console.error(`Tests left behind ${left.length} in the temporary folder:\n${left.join("\n")}\nMake folders with temporary() from tests/tidy/temporary.js, which removes them.`);
    process.exitCode ||= 1;
  }
});
