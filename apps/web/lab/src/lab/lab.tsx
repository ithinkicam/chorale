import { getRouteApi, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState, type RefObject } from "react";
import { BookmarkIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { themes } from "../../../../../shared/choir/themes.js";
import { Conversation } from "./conversation";
import { Face, OnLedge } from "./face";
import { liveAvailable } from "./live-adapter";
import { views } from "./fixtures";
import { SingerView } from "./singer-view";
import { useSaved } from "./store";
import { parseView } from "./view-spec";

const route = getRouteApi("/");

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
  for (const [role, color] of Object.entries(themes[theme])) document.documentElement.style.setProperty(`--c-${role}`, color);
}

export function Lab() {
  const [saved, change] = useSaved();
  const [theme, setTheme] = useState<keyof typeof themes>("Midnight");
  const [bookmarks, setBookmarks] = useState(false);
  const { view, readonly } = route.useSearch();
  const root = useRef<HTMLDivElement>(null);
  const keyboard = useVisibleHeight(root);
  const [onLedge, setOnLedge] = useState<string | null>(null);
  const navigate = route.useNavigate();
  const router = useRouter();
  const open = views.find(({ id }) => id === view);
  const opener = useRef<HTMLButtonElement>(null);
  const pushed = useRef(false);
  const was = useRef(view);
  const count = Object.keys(saved.bookmarks).length;

  useEffect(() => wear(theme), [theme]);

  // Closing, by button, Escape or the browser's Back, returns to whatever opened the view.
  useEffect(() => {
    if (was.current && !view) {
      pushed.current = false;
      opener.current?.focus();
    }
    was.current = view;
  }, [view]);

  function show(id: string, from: HTMLButtonElement) {
    opener.current = from;
    // One history entry for "a view is open", however many are tried.
    if (view === undefined) pushed.current = true;
    navigate({ search: { view: id, readonly }, replace: view !== undefined, resetScroll: false });
  }

  function close() {
    if (pushed.current) router.history.back();
    else navigate({ search: { readonly }, replace: true, resetScroll: false });
  }

  return (
    <OnLedge value={onLedge}>
    <div ref={root} className={`fixed inset-x-0 top-0 mx-auto flex h-dvh max-w-6xl flex-col overflow-y-auto pt-[env(safe-area-inset-top)] ${keyboard ? "" : "pb-[env(safe-area-inset-bottom)]"}`}>
      <header className="shrink-0 flex flex-wrap items-center gap-2 border-b border-border p-2">
        <Face name="Fern" />
        <h1 className="mr-auto text-lg font-semibold text-accent">Fern</h1>
        <Button variant="outline" className="h-11" aria-expanded={bookmarks} onClick={() => setBookmarks(!bookmarks)}>
          <BookmarkIcon /> <span className="sr-only">Bookmarks</span> {count}
        </Button>
        <Button variant="outline" className="h-11" onClick={() => setTheme(theme === "Midnight" ? "Velvet" : "Midnight")}>
          <span className="sr-only">Theme:</span> {theme}
        </Button>
      </header>
      {/* As many columns as have room for a whole name: two on a phone, one at very large text, a row when wide. */}
      <nav aria-label="Singer views" className={`grid shrink-0 grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-1 border-b border-border p-1 text-sm break-normal min-[640px]:flex min-[640px]:flex-wrap min-[640px]:items-center min-[640px]:px-2 ${open ? "max-[899px]:hidden" : ""} ${keyboard ? "hidden" : ""}`}>
        <span className="sr-only min-[640px]:not-sr-only min-[640px]:text-muted-foreground">Views</span>
        {views.map(({ id, name }) => (
          <Button key={id} variant="ghost" className="h-auto min-h-11 border-border px-2 whitespace-normal min-[640px]:border-transparent" aria-expanded={view === id}
            onClick={(event) => show(id, event.currentTarget)}>
            {name}
          </Button>
        ))}
        {liveAvailable && (
          <Button variant="ghost" className="col-span-full h-auto min-h-11 border-border px-2 whitespace-normal text-accent min-[640px]:ml-auto"
            onClick={() => navigate({ search: { live: true } })}>
            Live, read only
          </Button>
        )}
        {liveAvailable && (
          <Button variant="ghost" className="h-auto min-h-11 border-border px-2 whitespace-normal text-accent" onClick={() => navigate({ search: { talk: true } })}>
            Live
          </Button>
        )}
      </nav>
      <main className={`flex ${keyboard ? "min-h-0" : "min-h-72"} flex-1 flex-col min-[900px]:flex-row`}>
        <Conversation saved={saved} change={change} showBookmarks={bookmarks} onBookmarksDone={() => setBookmarks(false)} viewOpen={!!open} writable={!readonly} onSeated={setOnLedge} />
        {open && <SingerView key={open.id} parsed={parseView(open.spec)} onClose={close} />}
      </main>
    </div>
    </OnLedge>
  );
}
