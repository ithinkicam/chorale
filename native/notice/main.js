import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, terminals, checking, closeOverlay, props, run, shared, theme } from "herdr";
import Toast from "./toast.js";
import { nameNotice, noticeAgent, noticeBoard } from "./notices.js";
import { peopleKey, seatsKey } from "./people.js";
import { named, roster } from "./roster.js";

const board = noticeBoard();

// Several take one line each, so a crowd still ends above the message box.
function row(notice, alone, t) {
  const { id, who, what, body, level, action } = notice;
  const words = alone
    ? v_flex()
        .flex_1()
        .min_w(0)
        .child(div().child([who, what].filter(Boolean).join(" ")))
        .when(!!body, (el) =>
          el.child(
            div()
              .text_size(13)
              .font_normal()
              .truncate()
              .text_color(t.muted)
              .child(body),
          ),
        )
    : h_flex()
        .flex_1()
        .min_w(0)
        .gap(7)
        .child(div().min_w(0).truncate().child(who))
        .when(!!what, (el) => el.child(div().flex_none().child(what)));
  return h_flex()
    .id("notice-" + id)
    .items_center()
    .gap(12)
    .px(14)
    .py(alone ? 9 : 5)
    .text_size(14)
    .font_semibold()
    .text_color(t.foreground)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => {
      board.drop(id);
      cx.notify();
      run(action.name, action.args);
    })
    .child(
      div()
        .size(8)
        .rounded(4)
        .flex_none()
        .bg(level === "error" ? t.blocked : t.done),
    )
    .child(words);
}

/**
 * Herdr opens one copy for each notice, and the layout keeps one floating copy
 * at the top of the work area. Agent notices move to the floating copy. Every
 * other notice, and any the floating copy can't take, is drawn as Herdr does.
 */
export default class Notice extends Toast {
  init(given, cx) {
    super.init?.(given, cx);
    const notice = props() ?? {};
    if (checking()) return;
    if (!notice.overlay) return this.show(cx);
    if (!noticeAgent(notice)) return;
    const people = shared(peopleKey) ?? shared(seatsKey);
    const { rows } = roster(named(agents(), terminals()), people);
    this.moved = board.post(nameNotice(notice, rows), notice.timeout);
    if (this.moved) closeOverlay(notice.overlay);
  }

  show(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        if (board.look()) cx.notify();
        await cx.sleep(250);
      }
    });
  }

  render(cx) {
    if (this.moved) return div();
    if (props()?.overlay) return super.render(cx);
    const { shown, more } = board.showing();
    if (!shown.length) return div();
    const t = theme();
    return v_flex()
      .w(340)
      .children(shown.map((n) => row(n, shown.length === 1, t)))
      .when(more > 0, (el) =>
        el.child(
          div().px(34).pb(5).text_size(13).text_color(t.muted).child(more + " more"),
        ),
      );
  }
}
