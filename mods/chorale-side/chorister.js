import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { pose } from "./pose.js";
import { robeColour } from "./liturgical.js";

export const PIXEL = 2;

export const pixelGrid = (grid, size) => v_flex().flex_none()
  .children(grid.map(row => h_flex().children(row.map(c => (c ? div().w(size).h(size).bg(c) : div().w(size).h(size))))));

export function chorister(app, status, reduceMotion, size = PIXEL) {
  const p = pose(app, status, { robe: robeColour(), reduceMotion });
  const glyph = div().absolute().top(0).right(0).child(pixelGrid(p.glyph.grid, size))
    .when(Boolean(p.motion), el => el.loop(p.motion.property, { from: p.motion.from, to: p.motion.to, period: p.motion.period }));
  return div().relative().w(20 * size).h(16 * size).flex_none()
    .child(pixelGrid(p.grid, size).opacity(p.dim ? 0.7 : 1))
    .child(glyph);
}
