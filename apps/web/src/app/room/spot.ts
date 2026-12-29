// Where she was reading when she left the room: a note's ID and how far down it was, and none of its words.
import { useLayoutEffect, type RefObject } from "react";

type Spot = { id: string; rems: number };
export const spot: { now: Spot | null } = { now: null };

const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize);
export const atEnd = (el: HTMLElement) => el.scrollHeight - el.clientHeight - el.scrollTop < 12;
export const noteIn = (el: HTMLElement | null, id: string) => el?.querySelector<HTMLElement>(`article[data-id="${CSS.escape(id)}"]`) ?? null;

/** What is being read, or nothing for someone who is caught up. */
function read(el: HTMLElement): Spot | null {
  if (atEnd(el)) return null;
  const { top } = el.getBoundingClientRect();
  const first = [...el.querySelectorAll<HTMLElement>("article")].find((note) => note.getBoundingClientRect().bottom > top);
  return first ? { id: first.dataset.id!, rems: (first.getBoundingClientRect().top - top) / rem() } : null;
}

/** Goes back to the place once the notes are here, and keeps it on leaving. */
export function useSpot(viewport: RefObject<HTMLElement | null>, ready: boolean) {
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!ready || !el) return;
    const was = spot.now;
    const back = () => {
      const note = was && noteIn(el, was.id);
      if (note) el.scrollTop += note.getBoundingClientRect().top - el.getBoundingClientRect().top - was.rems * rem();
    };
    // The scroller first goes to the end by itself, a frame or two after it opens.
    let frame = 0, tries = was ? 60 : 0;
    const settle = () => {
      if (el.hasAttribute("data-pending-scroll") && --tries > 0) return void (frame = requestAnimationFrame(settle));
      // A wheel that moves nothing makes the scroller stop following the end.
      el.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
      back();
    };
    if (was) settle();
    return () => {
      cancelAnimationFrame(frame);
      spot.now = read(el);
    };
  }, [viewport, ready]);
}
