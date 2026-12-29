import { pixelsOf } from "./glance.js";
import { brush, scenes } from "./ledge.js";
import { drawNook, nookSize } from "./nook-art.js";

const { wide, tall, feet } = nookSize, gap = 10;
function paintNook(context, frame) {
  context.clearRect(0, 0, wide, tall);
  drawNook(brush(context), frame);
}

const drawn = new Map();
async function framesOf(face) {
  const portrait = Object.assign(new Image(), { src: face });
  const rows = await portrait.decode().then(() => pixelsOf(portrait), () => null);
  if (rows) drawn.set(face, scenes(rows));
  return drawn.get(face) ?? null;
}

/**
 * The singer's place on the ledge above the message box. They sit still until
 * `look` has them look up. It takes no taps, and words pass behind it.
 * `changed` hears when a picture that took a while has come, or won't.
 */
export function singerNook(footer, thread, changed) {
  const canvas = Object.assign(document.createElement("canvas"), { id: "nook", width: wide, height: tall });
  const context = canvas.getContext("2d"), compose = footer.querySelector(".compose"), notice = footer.querySelector("#notice");
  canvas.setAttribute("aria-hidden", "true");
  let face = null, frames = null, end = null;
  const stop = () => end?.();
  function leave() {
    canvas.remove();
    footer.classList.remove("beside");
    stop();
  }
  function seat(found) {
    frames = found;
    if (frames) paintNook(context, frames[0]);
  }
  // Rows other than the notice reach the left edge, so the singer sits above them all.
  // A button that floats over the conversation, as Latest does, is no row.
  const crowded = () =>
    [...footer.children].some((el) => el !== compose && el !== notice && el.offsetHeight && getComputedStyle(el).position !== "absolute");
  function place() {
    // A whole number of the screen's pixels for each of the drawing's.
    const scale = Math.max(1, Math.round(1.14 * devicePixelRatio)) / devicePixelRatio, rise = (tall - feet) * scale;
    // Two limits, as sitting down takes a little of the room it needs.
    if (thread.clientHeight < rise * (canvas.isConnected ? 2.2 : 2.6)) return leave();
    const left = compose.offsetLeft + compose.querySelector("textarea").offsetLeft + 4;
    for (const [name, size] of Object.entries({ left, feet: feet * scale, width: wide * scale, rise: rise + gap }))
      document.documentElement.style.setProperty("--nook-" + name, size + "px");
    const alone = !crowded();
    if (alone && canvas.parentElement !== compose) compose.append(canvas);
    footer.classList.toggle("beside", alone);
    if (alone && notice.offsetHeight <= rise && notice.scrollWidth <= notice.clientWidth) return;
    footer.classList.remove("beside");
    if (canvas.parentElement !== footer) footer.append(canvas);
  }
  return {
    get seated() {
      return canvas.isConnected;
    },
    /** Seats whoever has this resting picture, or nobody. Says whether the message box has to be fitted again. */
    sit(next) {
      const was = canvas.parentElement;
      if (next !== face) {
        leave();
        face = next;
        seat(drawn.get(face) ?? null);
        if (face && !drawn.has(face))
          framesOf(face).then((found) => {
            if (face !== next || !thread.isConnected) return;
            seat(found);
            changed();
          });
      }
      if (frames) place();
      else leave();
      return canvas.parentElement !== was;
    },
    /**
     * They look up once and go back to the page, sooner if she starts writing or
     * `wanted` stops being true. Gives a function that sends them back at once.
     */
    look(wanted, over) {
      stop();
      let timer, step = 0;
      const ends = new AbortController(), { signal } = ends;
      const finish = (end = () => {
        if (end !== finish) return;
        end = null;
        clearTimeout(timer);
        ends.abort();
        paintNook(context, frames[0]);
        over();
      });
      const next = () => {
        if (step === frames.length) return finish();
        paintNook(context, frames[step]);
        timer = setTimeout(next, frames[step++].hold);
      };
      compose.addEventListener("input", finish, { signal });
      thread.addEventListener("scroll", () => wanted() || finish(), { signal });
      next();
      return finish;
    },
  };
}
