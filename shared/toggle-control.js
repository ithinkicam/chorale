import { div } from "gpui-kit";
import { h_flex } from "gpui-base";

export function toggleControl(t, id, current, onPick, parts = [["chat", "Chat"], ["terminal", "Terminal"]]) {
  const part = (view, label) => {
    const on = current === view;
    return div().id(`${id}-${view}`).px(10).h_full().flex().items_center().rounded(5)
      .font_medium().cursor_pointer()
      .when(on, (el) => el.bg(t.accent).text_color(t.background))
      .when(!on, (el) => el.text_color(t.foreground).hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (!on) onPick(view);
      })
      .child(label);
  };
  return h_flex().id(id).flex_none().h(22).p(2).gap(2).rounded(7).border(1).border_color(t.border)
    .children(parts.map(([view, label]) => part(view, label)));
}
