import { asking, readLine } from "./asking.js";
import { fromAntigravity, fromCodex } from "./limits.js";
import { keep, keptLimits, usageFolder } from "./kept.js";

const fresh = 5 * 60000;
// A program that is signed out won't be asked over and over.
const rest = 30 * 60000;
const bin = "/opt/homebrew/bin/";

const line = (message) => JSON.stringify(message) + "\n";
/** Only ever reads. The call beside this one spends a saved reset. */
async function askCodex() {
  let greeted = false;
  const answer = await asking(bin + "codex", ["app-server"], {
    path: "/usr/bin:/bin",
    say: line({ id: 1, method: "initialize", params: { clientInfo: { name: "chorale", title: "Chorale", version: "1" } } }),
    take(heard, _ended, stdin) {
      const said = heard.split("\n").slice(0, -1).map(readLine);
      if (!greeted && said.some((m) => m?.id === 1)) {
        greeted = true;
        stdin.write(line({ method: "initialized" }) + line({ id: 2, method: "account/rateLimits/read" }));
      }
      return said.find((m) => m?.id === 2);
    },
  });
  return fromCodex(answer.result, Date.now());
}
// With nowhere to look for programs, it can't open a browser to sign in.
const askAntigravity = async () =>
  fromAntigravity(
    await asking(bin + "agy", ["usage", "--json"], { path: "/var/empty", take: (heard, ended) => (ended ? JSON.parse(heard) : undefined) }),
    Date.now(),
  );

const names = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };

/**
 * Every plan's limits as last told. Claude Code tells its own as it works. The
 * other two are asked, at most every five minutes and only when someone looks.
 */
export function usageReader({ folder = usageFolder(), ask = { codex: askCodex, antigravity: askAntigravity }, now = Date.now } = {}) {
  const running = new Map(), failed = new Map();
  async function refresh(app) {
    try {
      const limits = await ask[app]();
      if (!limits.length) throw Error("Nothing it said was a limit");
      keep(folder, app, limits);
      failed.delete(app);
    } catch {
      failed.set(app, now());
    }
  }
  function due(app) {
    const at = Math.max(0, ...keptLimits(folder, app).map((l) => l.at));
    return ask[app] && Math.abs(now() - at) >= fresh && now() - (failed.get(app) ?? -Infinity) >= rest;
  }
  return async () => {
    await Promise.all(
      Object.keys(names).map((app) => {
        if (!running.has(app) && due(app)) running.set(app, refresh(app).finally(() => running.delete(app)));
        return running.get(app);
      }),
    );
    return Object.entries(names).map(([app, name]) => ({ app, name, limits: keptLimits(folder, app) }));
  };
}
