import { run, shared, setShared } from "herdr";
import { canChat, setView } from "./view-toggle.js";

export function openConversation(agent) {
  if (!agent) return;
  run("pane.focus", { pane: agent.pane });
  if (canChat(agent.app)) setView({ address: agent.address, view: "chat", shared, setShared, run });
}
