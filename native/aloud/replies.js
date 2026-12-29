import { Button } from "gpui-base";
import { layoutOptions } from "herdr";
import { spokenParts } from "./aloud.js";
import { plainer } from "./plainer.js";
import { placeOf } from "./speaker.js";
import "./marked.umd.js";

const wordsOf = (text) => {
  try {
    return spokenParts(globalThis.marked.lexer(plainer(text, true)));
  } catch {
    return [text];
  }
};
const lastOf = (items) => items.findLastIndex((item) => item.role === "agent" && item.text.trim());

const off = "Turn on Read replies aloud in Settings › Look";

/** `shows` says whether a conversation is still the one on screen. */
export function aloud(speech, shows) {
  const on = () => layoutOptions().read_aloud === true;
  let from = null;
  function start(state, items, index, singer, cx) {
    const { path } = state.history ?? {};
    const waiting = singer?.pose === "waiting" ? [singer.name + " is waiting."] : [];
    state.notice = "";
    from = state;
    speech.start(
      { index, text: items[index].text },
      [...waiting, ...wordsOf(items[index].text)],
      // A lookup can fail for a moment without the conversation changing.
      () => on() && shows(state) && (!state.history || state.history.path === path),
      cx,
    );
  }
  function toggle(state, items, index, singer, cx) {
    const mine = speech.reading && placeOf(items, speech.reading) === index;
    speech.stop();
    if (!mine && on()) start(state, items, index, singer, cx);
    else if (!mine) state.notice = off;
    cx.notify();
  }
  return {
    on,
    get reading() { return speech.reading; },
    /** Why the last reading ended early, for the conversation it came from. */
    trouble: (state) => (state === from ? speech.trouble : ""),
    stop: () => speech.stop(),
    close: () => speech.close(),
    quiet: () => speech.quiet(),
    toggle,
    /** The latest reply, or silence if anything is being read. */
    latest(state, singer, cx) {
      const items = state.history?.items ?? [];
      const last = lastOf(items);
      if (speech.reading) speech.stop();
      else if (!on()) state.notice = off;
      else if (last < 0) state.notice = "No reply to read yet";
      else start(state, items, last, singer, cx);
      cx.notify();
    },
  };
}

function button(id, label, about, act, t) {
  return Button.new(id)
    .flex_none()
    .px(6)
    .py(4)
    .rounded(6)
    .cursor_pointer()
    .text_color(t.accent)
    .hover((s) => s.bg(t.selected))
    .focus((s) => s.bg(t.selected))
    .accessibility_label(about)
    .on_click((_e, cx) => act(cx))
    .child(label);
}

/** Beside the message box. Stop is always there while anything is read. */
export function aloudButton(aloud, state, singer, t) {
  if (!aloud.reading && (!aloud.on() || lastOf(state.history?.items ?? []) < 0)) return [];
  const [label, about] = aloud.reading ? ["Stop reading", "Stop reading aloud"] : ["Read aloud", "Read the latest reply aloud"];
  return [button("aloud-latest", label, about, (cx) => aloud.latest(state, singer, cx), t)];
}

export function replyButton(aloud, state, items, index, singer, t) {
  if (!items[index].text.trim()) return [];
  const [label, about] = placeOf(items, aloud.reading) === index ? ["Stop", "Stop reading aloud"] : ["Read aloud", "Read this reply aloud"];
  return [button("aloud-" + index, label, about, (cx) => aloud.toggle(state, items, index, singer, cx), t).self_start().text_size(14)];
}
