import { createContext, useContext, useEffect, useRef, useState, type ComponentProps, type PointerEvent, type ReactNode, type RefObject } from "react";
import { BookmarkIcon } from "lucide-react";
import { cn } from "cn";
import { BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { clearPassage } from "../../../../../mobile/attention/stand/passage.js";
import type { Kept, Left, StandLink } from "./contract";
import { Keeping } from "./keeping";
import { rowOf, selectedIn, showIn, wholeOf, type Chosen } from "./passage";
import { StandSheet, type Draw } from "./shelf";
import { useBookmarks } from "./use-bookmarks";
import "./stand.css";

type Open = "stand" | (Chosen & { conversation: string }) | null;
type Stand = {
  name: string;
  count: number;
  /** False hides the button: there is no conversation here to keep anything from. */
  usable: boolean;
  /** Whether something new may be kept. */
  canKeep: boolean;
  idle: boolean;
  viewport: RefObject<HTMLElement | null>;
  said: string;
  openStand: () => void;
  choose: (chosen: Chosen) => void;
};

const Context = createContext<Stand | null>(null);
function useStand() {
  const stand = useContext(Context);
  if (!stand) throw new Error("This needs a StandProvider around it");
  return stand;
}

type ProviderProps = {
  link: StandLink;
  /** The conversation's draft key, or null where nothing can be kept. A new key is a new conversation. */
  conversation: string | null;
  name: string;
  left: Left | null;
  /** The scrolling part of the conversation, which holds the `Words`. */
  viewport: RefObject<HTMLElement | null>;
  /** Draws a message's words as the conversation does, for one shown by itself. Plain text if left out. */
  draw?: Draw;
  children: ReactNode;
};

const plainly: Draw = ({ text }) => text;

/** Holds one conversation's bookmarks and its two sheets. Goes around the header and the conversation. */
export function StandProvider({ link, conversation, name, left, viewport, draw = plainly, children }: ProviderProps) {
  const bookmarks = useBookmarks(link, conversation);
  const { kept, ready } = bookmarks;
  const [open, setOpen] = useState<Open>(null);
  const [said, setSaid] = useState("");
  const usable = conversation !== null;
  const canKeep = usable && ready && !kept.private;

  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(""), 4000);
    return () => clearTimeout(timer);
  }, [said]);
  // The words chosen in one conversation can't be kept in the next, and neither can its mark stay.
  useEffect(() => () => {
    clearPassage();
    setOpen((now) => (now === "stand" ? now : null));
    setSaid("");
  }, [conversation]);
  // With no conversation the stand is shut for good, or the next one would open it unasked.
  useEffect(() => {
    if (!usable) setOpen(null);
  }, [usable]);

  function closeKeeping(source: string) {
    getSelection()?.removeAllRanges();
    setOpen(null);
    // The ribbon has gone by now, so the keyboard would otherwise start again from the top of the page.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) rowOf(viewport.current, source)?.focus({ preventScroll: true });
    });
  }
  /** False if the message isn't on the page. */
  function goTo(one: Kept) {
    const row = rowOf(viewport.current, one.source);
    if (!row) return false;
    setOpen(null);
    // Closing puts focus back on the button, so the passage comes after.
    requestAnimationFrame(() => viewport.current && showIn(viewport.current, row, one));
    return true;
  }

  const stand: Stand = {
    name, usable, canKeep, viewport, said,
    count: kept.bookmarks.length,
    idle: open === null,
    openStand() {
      clearPassage();
      bookmarks.refresh();
      setOpen("stand");
    },
    choose: (chosen) => canKeep && setOpen({ ...chosen, conversation: conversation! }),
  };
  const keeping = open !== null && open !== "stand" && open.conversation === conversation ? open : null;
  const before = keeping && kept.bookmarks.find(({ source, start, end }) =>
    source === keeping.source && start === keeping.passage.start && end === keeping.passage.end);
  return (
    <Context value={stand}>
      {children}
      {usable && open === "stand" && (
        <StandSheet key={conversation} conversation={conversation} link={link} name={name} left={left} draw={draw} bookmarks={bookmarks} goTo={goTo} onClose={() => setOpen(null)} />
      )}
      {keeping && (
        <Keeping key={conversation} name={name} passage={keeping.passage} source={keeping.source} before={before ?? undefined}
          change={bookmarks.change} onSaid={setSaid} onClose={() => closeKeeping(keeping.source)} />
      )}
    </Context>
  );
}

/** Opens the stand, and says how many bookmarks are on it. */
export function StandButton({ className }: { className?: string }) {
  const { name, count, usable, openStand } = useStand();
  if (!usable) return null;
  const many = count ? `, ${count} bookmark${count > 1 ? "s" : ""}` : "";
  return (
    <Button variant="outline" aria-haspopup="dialog" aria-label={`${name}’s stand${many}`} className={cn("h-11 min-w-11", className)} onClick={openStand}>
      <BookmarkIcon className={count ? "fill-current" : ""} />
      {count > 0 && <span aria-hidden="true">{count}</span>}
    </Button>
  );
}

/** One message's own words, and nothing else: a passage is counted from the start of this element. */
export function Words({ turn, ...props }: ComponentProps<typeof BubbleContent> & { turn?: string }) {
  // A <div> lets lists, tables, pre, and blockquotes stay valid HTML; [data-turn] anchors plain text in passage.js.
  return <BubbleContent render={<div />} data-turn={turn ?? ""} tabIndex={-1} {...props} />;
}

/** A speaker's name. A tap keeps the whole message. */
export function Speaker({ turn, children, className }: { turn?: string; children: string; className?: string }) {
  const { canKeep, viewport, choose } = useStand();
  const base = cn("flex min-h-11 items-center", className);
  // Not a <button>: its words would be left out when somebody copies several messages.
  if (!canKeep || !turn) return <strong className={base}>{children}</strong>;
  function press() {
    // Dragging across a name to copy it isn't a tap on it.
    if (!getSelection()?.isCollapsed) return;
    const whole = wholeOf(viewport.current, turn!);
    if (whole) choose(whole);
  }
  return (
    <strong role="button" tabIndex={0} aria-haspopup="dialog" aria-label={`${children}. Bookmark this message`}
      className={cn(base, "cursor-pointer touch-manipulation")} onClick={press}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        press();
      }}>
      {children}
    </strong>
  );
}

/** For the element around both the scroller and the ledge: the way to the end steps aside for the ribbon. */
export const standArea = "[&:has([data-slot=stand-ribbon])_[data-slot=message-scroller-button]]:invisible";

/** The ribbon, out only while words in one message are selected. Goes in the composer, which it sits on top of. */
export function StandLedge() {
  const { canKeep, idle, viewport, choose, said } = useStand();
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const pressing = useRef(false);
  const notice = useRef(() => {});
  notice.current = () => {
    if (!pressing.current) setChosen(canKeep && idle ? selectedIn(viewport.current) : null);
  };
  useEffect(() => {
    const follow = () => notice.current();
    document.addEventListener("selectionchange", follow);
    return () => document.removeEventListener("selectionchange", follow);
  }, []);
  useEffect(() => {
    pressing.current = false;
    notice.current();
  }, [canKeep, idle]);

  // An iPhone can drop the selection as a finger lands, before the tap counts.
  const down = (event: PointerEvent) => {
    event.preventDefault();
    pressing.current = true;
  };
  const release = () => {
    pressing.current = false;
    notice.current();
  };
  return (
    <div className="pointer-events-none absolute right-3 bottom-full z-20 mb-1.5 flex max-w-[calc(100%-1.5rem)] flex-col items-end gap-2">
      <p role="status" className={said ? "rounded-lg border border-border bg-card px-3 py-2 text-foreground" : "sr-only"}>{said}</p>
      {chosen && canKeep && idle && (
        <Button data-slot="stand-ribbon" aria-label="Bookmark" title="Bookmark" aria-haspopup="dialog"
          className="pointer-events-auto size-[48px] rounded-full shadow-[0_3px_14px_var(--c-background)]"
          onPointerDown={down} onPointerCancel={release}
          // Safari lets go of the words as the keyboard reaches the ribbon.
          onFocus={() => (pressing.current = true)} onBlur={release}
          // A finger that slides off never makes a tap.
          onPointerUp={() => setTimeout(() => pressing.current && release(), 400)}
          onClick={() => {
            pressing.current = false;
            choose(chosen);
          }}>
          <BookmarkIcon className="size-[24px]" />
        </Button>
      )}
    </div>
  );
}
