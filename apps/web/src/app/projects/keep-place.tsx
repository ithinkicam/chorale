import { Component, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

/**
 * A tap that has begun lands on what was there, so anything newer waits until it is over. What `lost` says has been
 * taken away never waits, as it may have been refused.
 */
export function useCalm<T>(next: T, lost: (was: T, next: T) => boolean): T {
  const [down, setDown] = useState(false), held = useRef(next);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const start = () => (clearTimeout(timer), setDown(true)), end = () => void (timer = setTimeout(() => setDown(false), 300));
    document.addEventListener("pointerdown", start, true);
    for (const kind of ["pointerup", "pointercancel"]) document.addEventListener(kind, end, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", start, true);
      for (const kind of ["pointerup", "pointercancel"]) document.removeEventListener(kind, end, true);
    };
  }, []);
  if (!down || lost(held.current, next)) held.current = next;
  return held.current;
}

type Props = { of: unknown; box: RefObject<HTMLElement | null>; children: ReactNode };
type Seen = { el: Element; top: number } | null;
/** When `of` changes, what is focused or first in sight stays where it was. Hooks have no look at the page just before it changes. */
export class KeepPlace extends Component<Props> {
  getSnapshotBeforeUpdate(was: Props): Seen {
    const box = this.props.box.current;
    if (was.of === this.props.of || !box) return null;
    const { top, bottom } = box.getBoundingClientRect(), at = (el: Element) => el.getBoundingClientRect();
    const focused = document.activeElement !== box && box.contains(document.activeElement) ? document.activeElement : null;
    const seen = focused && at(focused).bottom > top && at(focused).top < bottom ? focused
      : box.scrollTop > 0 ? [...box.querySelectorAll("a, summary, h2, p, textarea")].find((el) => at(el).bottom > top && el.getClientRects().length) : null;
    return seen ? { el: seen, top: at(seen).top } : null;
  }
  componentDidUpdate(_was: Props, _state: unknown, seen: Seen) {
    if (seen?.el.isConnected && seen.el.getClientRects().length) this.props.box.current!.scrollTop += seen.el.getBoundingClientRect().top - seen.top;
  }
  render() {
    return this.props.children;
  }
}
