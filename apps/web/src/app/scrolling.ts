import { useEffect, useRef, useState, type RefObject } from "react";

export const motion = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth") as ScrollBehavior;

/**
 * The scroller lets go for wheel, touch and keys, but not for a selection, so this holds it.
 * Both halves are needed: the wheel event (which moves nothing) makes it stop following,
 * and turning autoScroll off keeps it from resuming while the reader is still at the end.
 */
export function useHoldForSelection(given?: RefObject<HTMLDivElement | null>) {
  const own = useRef<HTMLDivElement>(null), viewport = given ?? own;
  const [holding, setHolding] = useState(false);
  useEffect(() => {
    const follow = () => {
      const selection = getSelection();
      const held = !!selection && !selection.isCollapsed && !!viewport.current?.contains(selection.anchorNode);
      setHolding(held);
    };
    document.addEventListener("selectionchange", follow);
    return () => document.removeEventListener("selectionchange", follow);
  }, [viewport]);
  // After the render that turned autoScroll off, or the scroller takes following straight back.
  useEffect(() => {
    if (holding) viewport.current?.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
  }, [holding, viewport]);
  return { viewport, holding };
}
