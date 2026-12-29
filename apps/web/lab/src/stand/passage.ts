// The phone's own passage rules, over the React page's rows. They are imported, not copied, so both count alike.
import { passageOf, rangeOf, showPassage } from "../../../../../mobile/attention/stand/passage.js";
import type { Kept, Passage } from "./contract";

export type Chosen = { source: string; passage: Passage };
const rows = "[data-turn]";

export const rowOf = (viewport: Element | null, source: string) =>
  viewport?.querySelector<HTMLElement>(`[data-turn="${CSS.escape(source)}"]`) ?? null;

/** The words selected on the page, when they are all in one message that can be found again. */
export function selectedIn(viewport: Element | null): Chosen | null {
  const selection = getSelection();
  if (!viewport || !selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!range.intersectsNode(viewport)) return null;
  const found = [...viewport.querySelectorAll<HTMLElement>(rows)]
    .filter((row) => range.intersectsNode(row))
    .map((row) => ({ source: row.dataset.turn!, passage: passageOf(row, range) as Passage | null }))
    .filter((one): one is Chosen => one.passage !== null);
  // An empty ID is a message nobody could lead back to.
  return found.length === 1 && found[0].source ? found[0] : null;
}

/** Every word of one message, or null if it has none. */
export function wholeOf(viewport: Element | null, source: string): Chosen | null {
  const row = rowOf(viewport, source);
  if (!row) return null;
  const range = document.createRange();
  range.selectNodeContents(row);
  const passage = passageOf(row, range) as Passage | null;
  return passage && { source, passage };
}

/** Marks a passage and brings it a third of the way down the page, with the keyboard's place there too. */
export function showIn(viewport: HTMLElement, row: HTMLElement, one: Kept) {
  const note = row.closest("details");
  if (note) note.open = true;
  const range = rangeOf(row, one) as Range | null;
  showPassage(row, range);
  row.focus({ preventScroll: true });
  // The scroller follows new lines until the reader moves, and this is how it hears that she has.
  viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
  // Rows further off only have a guessed height until they are near, so this may take a few frames to come right.
  let frames = 10;
  const settle = () => {
    const by = (range ?? row).getBoundingClientRect().top - viewport.getBoundingClientRect().top - viewport.clientHeight / 3;
    if (Math.abs(by) >= 1) viewport.scrollTop += by;
    if (--frames) requestAnimationFrame(settle);
  };
  settle();
}
