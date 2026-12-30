// Preloaded into the test server to record every child process launch synchronously.
import { appendFileSync } from "node:fs";
import { ChildProcess } from "node:child_process";

const { spawn } = ChildProcess.prototype;
ChildProcess.prototype.spawn = function (options) {
  const args = Array.isArray(options?.args) ? options.args.slice(1) : [];
  appendFileSync(process.env.HOME + "/launched.log", JSON.stringify([options?.file, ...args]) + "\n");
  return spawn.call(this, options);
};
