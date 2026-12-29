/**
 * The singer looks up once when a message has reached them: from the book on the
 * ledge, or in the portrait at the top when nobody is sitting there. It stops as
 * soon as that is no longer what she is looking at.
 */
const lively = matchMedia("(prefers-reduced-motion: no-preference)");
let looking = null;
const attending = ({ c, to, img, reading }) =>
  current === c && !c.wordsOnly &&
  slot(c) === to &&
  c.follow &&
  // The portrait changes when the singer starts work, but the reader is still them.
  (reading || img?.isConnected) &&
  lively.matches &&
  !document.hidden &&
  !$("dialog[open]");
function checkGlance() {
  if (!looking) return;
  if (attending(looking)) return;
  const { stop } = looking;
  looking = null;
  stop?.();
}
/** Whether the singer on the ledge is looking up, so what they sit on should stay. */
const reserved = (c) => looking?.c === c && !!looking.reading;
async function acknowledge(c) {
  const portrait = () => $("a.me > img.avatar");
  if (c.wordsOnly || !portrait()) return;
  const mine = { c, to: slot(c), img: portrait(), reading: c.nook.seated };
  looking?.stop?.();
  looking = mine;
  if (mine.reading) {
    checkGlance();
    if (looking !== mine) return;
    mine.stop = c.nook.look(() => attending(mine), () => {
      if (looking === mine) looking = null;
      // They may be leaving while the page is being drawn.
      queueMicrotask(() => repaint(c));
    });
    return;
  }
  // A face that never loads has nothing to look up with.
  await mine.img.decode().catch(() => looking === mine && (looking = null));
  checkGlance();
  if (looking === mine) mine.stop = glance(mine.img);
}
lively.addEventListener("change", checkGlance);
document.addEventListener("visibilitychange", checkGlance);
