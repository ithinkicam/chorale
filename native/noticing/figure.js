import { div, image } from "gpui-kit";
import { portrait, defaultInks } from "./portraits.js";
import { portraitSvg } from "./svg.js";
import { faceId } from "./faces.js";
import { notice, story } from "./notice.js";

// Herdr doesn't watch hidden folders, so a new picture doesn't reload the mod.
const folder = "mods/chorale-composer/.noticing";
// How long each part of the workshop's scene is held here.
const holds = [500, 220, 80, 300, 900, 250, 80, 400];
const slide = 140, load = 160;
// The figure keeps to the portrait's own place and the padding around it.
export const place = { left: -13, bottom: -6, width: 60, height: 50.4 };

/** The noticing scene with an open book, as pixels, from a singer's own face. */
export function scene({ face, hood }, robe) {
  const inks = { ...defaultInks, robe };
  return notice({ ...face, hood, pose: "idle" }, inks, portrait).map(({ rows }) => {
    const drawn = rows.map((row) => [...row]);
    const box = (x, y, w, h, color) => {
      for (let j = y; j < Math.min(drawn.length, y + h); j++) drawn[j].fill(color, x, x + w);
    };
    for (let x = 12; x <= 34; x++) {
      const top = 30 + Math.floor((11 - Math.abs(x - 23)) / 3);
      box(x, top, 1, 12, inks.ink);
      box(x, top + 1, 1, 2, inks.fabric);
      box(x, top + 3, 1, 9, x < 23 ? inks.iris : inks.shoe);
    }
    box(23, 35, 1, 7, inks.shade);
    box(29, 32, 2, 7, inks.pink);
    for (const x of [10, 33]) box(x, 36, 4, 4, inks.skin[face.skin]);
    return drawn;
  });
}

/**
 * Lets the singer beside the draft look up from a book, once, when a message has
 * reached them. `wanted` says whether a conversation can show it, and is asked at
 * every step and every drawing. `still` says whether motion is reduced.
 */
export function noticing({ fs, home, robe, wanted, still }) {
  const kept = new Set();
  let run = 0, drawing = Promise.resolve();

  async function save(singer) {
    const color = robe(), end = "-" + color.slice(1) + ".svg";
    const files = story.map(({ phase }) => `${folder}/${faceId(singer.face, singer.hood, phase, color)}.svg`);
    if (kept.has(files[0])) return files;
    const at = home() + "/" + folder;
    await fs.mkdir(at, { recursive: true });
    for (const [i, rows] of scene(singer, color).entries()) {
      if (files.indexOf(files[i]) !== i) continue;
      const svg = portraitSvg(rows), path = home() + "/" + files[i];
      if ((await fs.readFile(path, "utf8").catch(() => null)) !== svg) await fs.writeFile(path, svg);
    }
    for (const old of kept) if (!old.endsWith(end)) kept.delete(old);
    kept.add(files[0]);
    // Robes follow the season, so pictures in another colour have had their day.
    for (const old of await fs.readdir(at)) if (old.endsWith(".svg") && !old.endsWith(end)) await fs.unlink(at + "/" + old);
    return files;
  }

  function start(state, singer, cx) {
    if (!singer?.face || !singer.hood || !wanted(state)) return;
    const mine = ++run, current = () => mine === run && wanted(state);
    cx.spawn(async (cx) => {
      try {
        if (await still()) return;
        const files = await (drawing = drawing.catch(() => {}).then(() => save(singer)));
        if (!current()) return;
        // Every picture is in place, unseen, before the first one shows.
        const steps = [[0, false, load], ...holds.map((ms, i) => [i, true, ms + (i ? 0 : slide)]), [holds.length - 1, false, slide]];
        for (const [i, up, ms] of steps) {
          state.figure = { mine, files, file: files[i], up };
          cx.notify();
          await cx.sleep(ms);
          if (state.figure?.mine !== mine || !current()) return;
        }
      } catch (error) {
        console.log("Couldn’t draw a singer looking up:", error.message);
      } finally {
        if (state.figure?.mine === mine) {
          state.figure = null;
          cx.notify();
        }
      }
    });
  }

  /** The portrait, or the figure in its place while the scene lasts. */
  function draw(state, resting) {
    // Whatever ends it takes the figure away in the same drawing, for good.
    if (state.figure && !wanted(state)) state.figure = null;
    if (!state.figure) return resting;
    const { files, file, up } = state.figure, { left, bottom, width, height } = place;
    return div()
      .relative()
      .size(40)
      .flex_none()
      .when(!up, (el) => el.child(resting))
      .child(
        div()
          .absolute()
          .left(left)
          .bottom(bottom)
          .w(width)
          .h(height)
          .overflow_hidden()
          .child(
            div()
              .id("noticing-" + state.figure.mine)
              .absolute()
              .left(0)
              .top(up ? 0 : height)
              .transition("top", slide)
              .w(width)
              .h(height)
              .children(
                [...new Set(files)].map((one) =>
                  image(one).absolute().top(0).left(0).w(width).h(height).opacity(one === file ? 1 : 0),
                ),
              ),
          ),
      );
  }
  return { start, draw };
}
