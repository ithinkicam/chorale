import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, exec } from "herdr";
import { observance, adventSunday } from "./liturgical.js";
import { sunTimes, light, candles, glassColours, choir } from "./loft.js";
import { chorister, pixelGrid } from "./chorister.js";
import { reduceMotionFrom } from "./pose.js";

const DAY = 86400000;
const COLS = 12;
const ROWS = 15;
const ARCH = [4, 8, 10, 12];
const LEAD = "#16141c";

export function glass(palette) {
  const rows = [];
  for (let r = 0; r < ROWS; r++) {
    const width = ARCH[r] ?? COLS;
    const row = [];
    for (let c = 0; c < COLS; c++) {
      const inside = c >= (COLS - width) / 2 && c < (COLS + width) / 2;
      const lead = r % 3 === 0 || c % 3 === 0 || c === COLS - 1 || r === ROWS - 1;
      row.push(!inside ? null : lead ? LEAD : palette[(Math.floor(r / 3) * 3 + Math.floor(c / 3) * 5 + ((r * c) % 2)) % 4]);
    }
    rows.push(row);
  }
  return rows;
}

export function adventWeek(now, o) {
  if (!/Advent|Gaudete/.test(o.name)) return null;
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.floor((today - adventSunday(now.getFullYear())) / DAY / 7) + 1;
}

export function candle(c) {
  return v_flex().items_center().flex_none()
    .child(c.lit ? div().w(4).h(7).rounded(2).bg("#ffd36b") : div().w(1).h(3).mt(4).bg("#2a2420"))
    .child(div().w(6).h(18).bg(c.wax))
    .child(div().w(12).h(3).rounded(1).bg("#8a7a55"));
}

export function followReduceMotion(owner, cx) {
  owner.reduceMotion = false;
  const read = async cx => {
    let reduce = false;
    try { reduce = reduceMotionFrom(await exec("defaults", ["read", "com.apple.universalaccess", "reduceMotion"])); } catch {}
    if (reduce !== owner.reduceMotion) { owner.reduceMotion = reduce; cx.notify(); }
  };
  cx.spawn(read);
  cx.timer.every(60000, cx => { read(cx); cx.notify(); });
}

export function scene(now, place) {
  const o = observance(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const sun = sunTimes(now, place);
  return { o, sun, light: light(now.getTime(), sun), palette: glassColours(o.colour), candles: candles(now.getTime(), sun, o, adventWeek(now, o)) };
}

export class ChoirLoft {
  constructor(cx, place) {
    this.place = place;
    followReduceMotion(this, cx);
  }

  render(narrow) {
    const now = new Date();
    const o = observance(now.getFullYear(), now.getMonth() + 1, now.getDate());
    const sun = sunTimes(now, this.place);
    const l = light(now.getTime(), sun);
    const window = pixelGrid(glass(glassColours(o.colour)), narrow ? 3 : 6).opacity(0.35 + 0.65 * l.glow);
    if (narrow) return v_flex().size_full().items_center().justify_center().bg(l.wall).child(window);
    return div().relative().size_full().overflow_hidden().bg(l.wall)
      .child(h_flex().absolute().top(14).left(0).right(0).justify_center().child(window))
      .child(div().absolute().bottom(0).left(0).right(0).h(46).bg("#3b2a20").border_t(6).border_color("#5a3d2b"))
      .child(h_flex().absolute().bottom(46).left(0).right(0).justify_center().items_end().gap(14)
        .children(choir(agents()).map(a => chorister(a.app, a.status, this.reduceMotion))))
      .child(h_flex().absolute().bottom(8).left(0).right(0).justify_center().items_end().gap(26)
        .children(candles(now.getTime(), sun, o, adventWeek(now, o)).map(candle)));
  }
}
