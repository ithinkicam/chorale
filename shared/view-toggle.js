export const STACK = "work-view";
export const CHAT = "chat-view";
export const TERMINAL = "main";
const VIEWS_KEY = "chorale.views";
const CHAT_APPS = new Set(["claude-code", "antigravity"]);

export function followAgent({ focused, agents, previous }) {
  if (!focused) return null;
  const inTab = agents.filter((a) => a.tab === focused.tab);
  if (inTab.some((a) => a.address === focused.terminal)) return focused.terminal;
  if (inTab.some((a) => a.address === previous)) return previous;
  return inTab[0]?.address ?? null;
}

export function viewOf(views, address) {
  return address && views?.[address] === "chat" ? "chat" : "terminal";
}

export function setView({ address, view, shared, setShared, run }) {
  setShared(VIEWS_KEY, { ...(shared(VIEWS_KEY) ?? {}), [address]: view });
  run("layout.select", { stack: STACK, child: view === "chat" ? CHAT : TERMINAL });
}

export function views(shared) {
  return shared(VIEWS_KEY) ?? {};
}

export function canChat(app) {
  return CHAT_APPS.has(app);
}

export function headerControls({ status, app }) {
  const agent = status != null;
  return { toggle: agent && canChat(app), close: !agent };
}
