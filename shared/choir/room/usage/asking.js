import { spawn } from "node:child_process";
import { homedir } from "node:os";

const most = 1000000;

/** One line of a program's answer, or null when it isn't JSON. */
export function readLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/** Runs a program until `take` finds its answer in what it has printed, then stops it and all it started. */
export function asking(file, args, { path, say = "", patience = 15000, take }) {
  return new Promise((resolve, reject) => {
    const env = { HOME: homedir(), USER: process.env.USER, TMPDIR: process.env.TMPDIR, PATH: path, AGY_CLI_DISABLE_AUTO_UPDATE: "true" };
    const child = spawn(file, args, { cwd: homedir(), env, detached: true, stdio: ["pipe", "pipe", "ignore"] });
    let heard = "", done = false;
    const stop = (signal) => {
      try {
        process.kill(-child.pid, signal);
      } catch {}
    };
    function finish(settle, value) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      settle(value);
      if (!child.pid) return;
      child.stdin.end();
      child.stdout.destroy();
      stop("SIGTERM");
      setTimeout(stop, 1000, "SIGKILL");
    }
    const timer = setTimeout(() => finish(reject, Error("No answer in time")), patience);
    function look(ended) {
      if (done) return;
      try {
        const answer = take(heard, ended, child.stdin);
        if (answer !== undefined) finish(resolve, answer);
        else if (ended) finish(reject, Error("No answer"));
      } catch (error) {
        finish(reject, error);
      }
    }
    child.on("error", (error) => finish(reject, error));
    child.stdin.on("error", () => {});
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (more) => {
      heard += more;
      if (heard.length > most) finish(reject, Error("Too long an answer"));
      else look(false);
    });
    child.on("close", () => look(true));
    if (say) child.stdin.write(say);
    else child.stdin.end();
  });
}
