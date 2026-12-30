// Adapters signal that a conversation changed. Only the normal, newly authorized
// read can supply its contents, identity, approvals or delivery information.
import { watch } from "node:fs";
import { EventEmitter } from "node:events";
import { newestWords } from "../../../../shared/conversation/programs/opencode-records.js";

const changes = new EventEmitter();
export function hearTerminal(line) {
  let event;
  try { event = JSON.parse(line).params; } catch { return; }
  if (event?.type === "status" && typeof event.terminal === "string")
    changes.emit("status:" + event.terminal);
}

export function followConversation(res, source) {
  const { address, path } = source.identity?.() ?? {};
  if (res.destroyed) return;
  if (!path || !address) return res.writeHead(204).end();
  let pending, watcher;
  const change = () => {
    if (pending || res.destroyed) return;
    pending = setTimeout(() => {
      pending = null;
      if (!res.destroyed && !res.writableNeedDrain) res.write("data: changed\n\n");
    }, 250);
  };
  const end = () => res.end();
  try {
    watcher = watch(newestWords(path), { persistent: false }, kind => kind === "rename" ? end() : change());
  } catch {
    return res.writeHead(503).end();
  }
  watcher.on("error", end);
  changes.on("status:" + address, change);
  const pulse = setInterval(() => {
    if (!res.writableNeedDrain) res.write(": alive\n\n");
  }, 15000);
  // Reconnect through the grant and resolve the current session again.
  const expiry = setTimeout(end, 90000);
  res.once("close", () => {
    clearTimeout(pending);
    clearInterval(pulse);
    clearTimeout(expiry);
    watcher.close();
    changes.off("status:" + address, change);
  });
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" });
  res.write("retry: 1500\n\ndata: ready\n\n");
}
