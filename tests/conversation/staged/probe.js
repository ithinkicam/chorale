// The main.js of a throwaway mod. It sits in a copy of the staged Conversation
// folder, so the bare imports are the reader and renderer that the chat ships.
import { View } from "gpui-kit";
import { ScrollHandle } from "gpui-base";
import { parseAgyConversation } from "./antigravity.js";
import { parseCodex } from "./codex.js";
import { parseConversation } from "./conversation.js";
import { messages } from "./messages.js";
import { readNotes } from "./notes.js";
import { readStop } from "./stops.js";
import { conversationEvents } from "./events/conversation/events.js";
import { compare, readCase } from "./smoke/compare.js";
import { cases, expected, zone } from "./smoke/cases.js";

const readers = { "claude-code": parseConversation, codex: parseCodex, antigravity: parseAgyConversation };
const options = { readNotes, readStop: (text, at) => readStop(text, at, zone) };

export default class Smoke extends View {
  init() {
    this.scroll = ScrollHandle.new();
    this.items = [];
    cases.forEach((it, i) => {
      const { items } = readers[it.harness](it.text, options);
      const before = JSON.stringify(items);
      const events = readCase(it, conversationEvents, zone);
      if (JSON.stringify(events) !== expected[i]) throw Error("Herdr and Node read differently: " + it.name);
      compare(it, events, items);
      if (JSON.stringify(items) !== before) throw Error("The chat's items changed: " + it.name);
      this.items.push(...items);
    });
  }
  render() {
    return messages(
      { id: 1, expanded: new Set(this.items.keys()), history: { items: this.items }, scroll: this.scroll, target: { address: "demo", tab: "smoke", app: "codex" } },
      { name: "June", hood: "codex", index: 1 },
      {},
    );
  }
}
