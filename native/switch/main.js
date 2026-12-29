import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import {
  agents,
  focused,
  shared,
  setShared,
  run,
  theme,
  checking,
  nextCommand,
} from "herdr";
import { active, showing, select, switchMode, sessionKey } from "./mode.js";
const live = () => active(focused(), agents());
function toggle() {
  const a = live();
  switchMode(a, !showing(a, shared), shared, setShared, run);
}
export default class Switch extends View {
  init(_props, cx) {
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        if ((await nextCommand()).endsWith("toggle")) toggle();
        cx.notify();
      }
    });
  }
  render() {
    const t = theme(),
      a = live(),
      open = showing(a, shared);
    const state = JSON.stringify([sessionKey(a), open]);
    if (!checking() && this.last !== state) {
      this.last = state;
      select(open, run);
    }
    return h_flex()
      .size_full()
      .items_center()
      .justify_center()
      .gap(2)
      .children(
        ["Terminal", "Conversation"].map((title, i) =>
          div()
            .id("mode-" + i)
            .rounded(6)
            .px(8)
            .py(5)
            .text_size(13)
            .text_color(i === Number(open) ? t.foreground : t.muted)
            .when(i === Number(open), (el) => el.bg(t.selected))
            .when(!a && i === 1, (el) => el.opacity(0.5))
            .when(i !== Number(open) && !!a, (el) =>
              el
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_click(toggle),
            )
            .child(title),
        ),
      );
  }
}
