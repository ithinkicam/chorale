import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { BookmarkIcon } from "lucide-react";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { Marker, MarkerContent } from "@/components/ui/marker";
import { Message, MessageContent, MessageHeader } from "@/components/ui/message";
import {
  MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerItem, MessageScrollerProvider,
  MessageScrollerViewport, useMessageScroller, useMessageScrollerScrollable,
} from "@/components/ui/message-scroller";
import { useConversation, useMacAccess } from "./adapter";
import type { Turn } from "./contract";
import { Face } from "./face";
import { agents, conversation } from "./fixtures";
import { useLedge } from "./ledge";
import type { Saved } from "./store";

type Props = { saved: Saved; change: (update: (saved: Saved) => Saved) => void };

export const motion = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth") as ScrollBehavior;

/** The words selected inside one line, or "" when the selection is elsewhere or spans lines. */
function selectionIn(node: Element | null) {
  const selection = getSelection();
  if (!node || !selection || selection.isCollapsed || !node.contains(selection.anchorNode) || !node.contains(selection.focusNode)) return "";
  return selection.toString().trim();
}

function Words({ text, marked }: { text: string; marked?: string }) {
  const at = marked ? text.indexOf(marked) : -1;
  if (!marked || at < 0) return text;
  return <>{text.slice(0, at)}<mark>{marked}</mark>{text.slice(at + marked.length)}</>;
}

function Row({ line, marked, change }: { line: Turn & { id: string }; marked?: string; change: Props["change"] }) {
  const words = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState("");
  useEffect(() => {
    const follow = () => setSelected(selectionIn(words.current));
    document.addEventListener("selectionchange", follow);
    return () => document.removeEventListener("selectionchange", follow);
  }, []);
  const mine = line.by === "Cami";
  const who = line.by;

  function bookmark() {
    const passage = selectionIn(words.current) || selected;
    change((saved) => {
      const bookmarks = { ...saved.bookmarks };
      if (!passage && Object.hasOwn(bookmarks, line.id)) delete bookmarks[line.id];
      else bookmarks[line.id] = passage || line.text;
      return { ...saved, bookmarks };
    });
    getSelection()?.removeAllRanges();
    setSelected("");
  }

  return (
    <Message align={mine ? "end" : "start"} className="text-base">
      <MessageContent className="gap-0">
        <MessageHeader className="gap-2 px-0 text-sm">
          {!mine && <Face name={line.by} size={36} />}
          <span>{who}</span>
          <Button variant="ghost" aria-pressed={marked !== undefined}
            aria-label={selected ? `Bookmark selected words from ${who}` : `Bookmark line from ${who}: ${line.text.slice(0, 40)}`}
            className="ml-auto h-11 min-w-11 text-muted-foreground aria-pressed:text-accent"
            // Keeps the selection alive while the button is pressed.
            onPointerDown={(event) => event.preventDefault()} onClick={bookmark}>
            <BookmarkIcon className={marked === undefined ? "" : "fill-current"} />
            {selected && <span aria-hidden="true">Keep words</span>}
          </Button>
        </MessageHeader>
        <Bubble variant={mine ? "secondary" : "muted"} align={mine ? "end" : "start"} className="max-w-[92%]">
          <BubbleContent ref={words} className="text-base"><Words text={line.text} marked={marked} /></BubbleContent>
        </Bubble>
      </MessageContent>
    </Message>
  );
}

/** Says where the reader is, and how many lines have arrived since they were last at the end. */
function ReadingState({ count }: { count: number }) {
  const { end: away } = useMessageScrollerScrollable();
  const [seen, setSeen] = useState(count);
  // A new line renders a frame before the scroller knows it is out of sight, so wait before calling it seen.
  useEffect(() => {
    if (away) return;
    const timer = setTimeout(() => setSeen(count), 150);
    return () => clearTimeout(timer);
  }, [away, count]);
  const unseen = count - seen;
  return (
    <p role="status" className="min-h-7 px-3 text-sm text-muted-foreground">
      {!away ? "At the latest" : unseen > 0 ? `Reading earlier. ${unseen} new ${unseen === 1 ? "line" : "lines"} below.` : "Reading earlier"}
    </p>
  );
}

function Bookmarks({ lines, saved, onDone }: { lines: Turn[]; saved: Saved; onDone: () => void }) {
  const { scrollToMessage } = useMessageScroller();
  const marks = lines.filter((line): line is Turn & { id: string } => line.id !== undefined && Object.hasOwn(saved.bookmarks, line.id));
  return (
    <section aria-label="Bookmarks" className="max-h-[40%] shrink-0 overflow-y-auto border-b border-border p-2">
      {marks.length === 0 && <p className="p-2 text-muted-foreground">No bookmarks yet.</p>}
      <ul className="flex flex-col gap-1">
        {marks.map((line) => (
          <li key={line.id}>
            <Button variant="outline" className="h-auto min-h-11 w-full justify-start py-2 text-left whitespace-normal"
              onClick={() => { scrollToMessage(line.id, { behavior: motion(), align: "start" }); onDone(); }}>
              {saved.bookmarks[line.id]}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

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

type ConversationProps = Props & {
  showBookmarks: boolean;
  onBookmarksDone: () => void;
  viewOpen: boolean;
  writable: boolean;
  onSeated: (name: string | null) => void;
};

export function Conversation({ saved, change, showBookmarks, onBookmarksDone, viewOpen, writable, onSeated }: ConversationProps) {
  const { read, send, reply } = useConversation(writable);
  const verified = useMacAccess();
  const { viewport, holding } = useHoldForSelection();
  const narrow = useMedia("(max-width: 899px)");
  const boxShown = !(viewOpen && narrow);
  const face = read?.canSend && read.transcript && boxShown ? (agents.find((agent) => agent.name === read.name)?.face ?? null) : null;
  const { canvas, seated, size, acknowledge, settle } = useLedge(face, viewport);
  const name = read?.name ?? null;
  useEffect(() => {
    onSeated(seated ? name : null);
  }, [seated, name, onSeated]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const text = saved.draft.trim();
    if (!text) return;
    change((now) => ({ ...now, draft: "" }));
    await send(text);
    acknowledge(document.querySelector<HTMLImageElement>(`header img[data-face="${conversation.name}"]`));
  }
  if (!read) return <p className="flex-1 p-3">Opening the conversation…</p>;
  const lines = read.turns;
  return (
    <MessageScrollerProvider autoScroll={!holding} defaultScrollPosition="end">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {showBookmarks && <Bookmarks lines={lines} saved={saved} onDone={onBookmarksDone} />}
        <MessageScroller className="h-auto flex-1">
          {/* While words are held, the browser's own scroll anchoring must not nudge them either. */}
          <MessageScrollerViewport ref={viewport} aria-label={`Conversation with ${read.name}`} className={holding ? "[overflow-anchor:none]" : ""}>
            {/* Words pass behind the singer, and the end of the conversation scrolls clear of them. */}
            <MessageScrollerContent className="gap-3 p-3" style={seated ? { paddingBottom: size.rise + 10 } : undefined}>
              <MessageScrollerItem>
                <Marker><MarkerContent className="w-full text-center">Rehearsal, all invented{verified ? ". The Mac verified your access." : ""}</MarkerContent></Marker>
              </MessageScrollerItem>
              {lines.map((line, i) => {
                const id = line.id ?? String(i + 1);
                return (
                  <MessageScrollerItem key={id} messageId={id}>
                    <Row line={{ ...line, id }} change={change} marked={Object.hasOwn(saved.bookmarks, id) ? saved.bookmarks[id] : undefined} />
                  </MessageScrollerItem>
                );
              })}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          {/* Beside the singer, never under them. */}
          <MessageScrollerButton behavior={motion()} size="default" className={`h-11 min-w-11 ${seated ? "inset-s-auto right-3 translate-x-0" : ""}`} />
        </MessageScroller>
        <div style={seated ? { paddingLeft: size.width + 10 } : undefined}>
          <ReadingState count={lines.length} />
        </div>
        {/* On a narrow screen an open view takes the composer's room. It stays mounted, so the draft is safe. */}
        <form onSubmit={submit} className={`relative flex flex-wrap items-end gap-2 border-t p-2 ${seated ? "border-transparent" : "border-border"} ${boxShown ? "" : "hidden"}`}>
          {seated && (
            <canvas ref={canvas} id="nook" aria-hidden="true" width={88} height={90}
              className="pixel pointer-events-none absolute left-3 z-10 drop-shadow-[0_0_3px_var(--c-background)]"
              style={{ width: size.width, height: size.height, bottom: `calc(100% - ${size.feet}px)` }} />
          )}
          {!read.canSend && <p className="w-full text-muted-foreground">{read.readOnly}</p>}
          {/* A border rather than padding, so a long draft can't scroll under their feet. */}
          <textarea aria-label={`Message to ${read.name} (stays in this browser)`} placeholder="Practice message" rows={1} value={saved.draft} disabled={!read.canSend}
            onChange={(event) => { const draft = event.target.value; settle(); change((now) => ({ ...now, draft })); }}
            style={seated ? { borderTopWidth: size.feet - 4, borderTopColor: "var(--c-panel)", minHeight: size.feet + 40 } : undefined}
            className="field-sizing-content max-h-32 min-h-11 min-w-0 flex-1 basis-40 resize-none rounded-lg border border-input bg-card px-3 py-2 text-base" />
          <Button type="submit" className="h-11" disabled={!read.canSend}>Send</Button>
          <Button type="button" variant="outline" className="h-11" onClick={reply}>{read.name} replies</Button>
        </form>
      </div>
    </MessageScrollerProvider>
  );
}

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const follow = () => setMatches(list.matches);
    list.addEventListener("change", follow);
    return () => list.removeEventListener("change", follow);
  }, [query]);
  return matches;
}
