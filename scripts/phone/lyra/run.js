import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { prompted } from "./prompt.js";

const home = homedir();
const base = join(home, "Dev/neutrino-audition");
const python = join(base, "env/bin/python");
const singer = fileURLToPath(new URL("sing.py", import.meta.url));

// One process per turn releases the GPU between conversations. No prompt in
// argv, service log, disk prefix cache, or an HTTP listener on the machine.
export async function lyraReply(messages, remembered, { words, execute = execFile } = {}) {
  return localReply(await prompted(messages, remembered, words), execute);
}

export function localReply(prompt, execute = execFile) {
  const input = JSON.stringify(prompt);
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error("Local singer unavailable"));
    const child = execute(python, ["-I", "-B", singer], {
      cwd: base, timeout: 150000, killSignal: "SIGKILL", maxBuffer: 65536,
      env: {
        HOME: home, PATH: "/usr/bin:/bin", FERMION_HOME: join(base, "models"),
        HF_HUB_OFFLINE: "1", HF_HUB_DISABLE_TELEMETRY: "1",
        COLLIDER_NO_PREFIX_CACHE: "1",
      },
    }, (error, stdout) => {
      if (error || !stdout.trim()) return fail();
      resolve(stdout.trim());
    });
    child.stdin?.on("error", fail);
    child.stdin?.end(input);
  });
}
