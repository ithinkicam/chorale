import { useEffect, useState, type RefObject } from "react";
import { themes } from "../../../../shared/choir/themes.js";

/**
 * iOS Safari keeps the layout full height under its keyboard, so size the page to what's visible, as resize()
 * in mobile/phone.js does. True while something like a keyboard takes over 100 pixels.
 */
export function useVisibleHeight(root: RefObject<HTMLDivElement | null>) {
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const follow = () => {
      // Pinch zoom also shrinks the visible part, and the page must not follow it.
      if (view.scale !== 1) return;
      root.current?.style.setProperty("height", `${view.height}px`);
      root.current?.style.setProperty("top", `${view.offsetTop}px`);
      setKeyboard(innerHeight - view.height > 100);
    };
    view.addEventListener("resize", follow);
    view.addEventListener("scroll", follow);
    follow();
    return () => {
      view.removeEventListener("resize", follow);
      view.removeEventListener("scroll", follow);
    };
  }, [root]);
  return keyboard;
}

/** Colors the whole page. */
export function wear(theme: keyof typeof themes) {
  for (const [role, color] of Object.entries(themes[theme])) document.documentElement.style.setProperty(`--c-${role}`, role === "focus" ? themes[theme].accent : color);
}
