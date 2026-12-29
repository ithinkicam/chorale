import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { settings, theme } from "herdr";
import { inCell, shares } from "./blocks.js";

/** A table with every other row tinted. `write` draws one cell's Markdown. */
export function tableView(part, write) {
  const t = theme();
  const widths = shares(part);
  const line = (row, i) =>
    h_flex()
      .items_stretch()
      .w_full()
      .bg(i < 0 ? t.raised : i % 2 ? t.background : t.chrome)
      .when(i >= 0, (el) => el.border_t_1().border_color(t.border))
      .children(
        row.map((cell, n) =>
          div()
            .flex_basis(0)
            .flex_grow(widths[n])
            .min_w(0)
            .px(10)
            .py(7)
            .when(i < 0, (el) => el.font_semibold())
            .when(n > 0, (el) => el.border_l_1().border_color(t.border))
            .child(write(inCell(cell), i + 1 + "-" + n)),
        ),
      );
  return v_flex()
    .w_full()
    .border(1)
    .border_color(t.border)
    .rounded(6)
    .overflow_hidden()
    .child(line(part.head, -1))
    .children(part.rows.map(line));
}

/** Characters only line up in the terminal's font, unwrapped. */
export function drawingView({ text }, id) {
  const t = theme();
  return div()
    .id(id)
    .w_full()
    .overflow_x_scroll()
    .rounded(6)
    .bg(t.chrome)
    .p(12)
    .font_family(settings().font || "JetBrains Mono")
    .text_size(16)
    .child(
      v_flex().children(
        text.split("\n").map((row) => div().flex_none().whitespace_nowrap().child(row || " ")),
      ),
    );
}
