import { useEffect, useRef, useState, type ReactNode } from "react";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { troubleWith } from "../../../../../mobile/attention/stand/kept.js";
import { clearPassage, rangeOf, showPassage } from "../../../../../mobile/attention/stand/passage.js";
import { noteWords } from "../../../../../shared/choir/room/note-words.js";
import type { Change, Kept, Left, Message, StandLink } from "./contract";
import { Sheet } from "./sheet";
import type { useBookmarks } from "./use-bookmarks";

const quiet = "text-muted-foreground";
const plain = "h-auto min-h-11 px-0 py-1 text-base whitespace-normal";
const heading = "mt-5 mb-1.5 font-semibold";

function Pin({ choir, who, text, onFind, remove, onRemove }: {
  choir: boolean; who?: string; text: string; onFind?: () => void; remove: string; onRemove: () => void;
}) {
  const words = "w-full justify-start text-left whitespace-pre-wrap";
  return (
    <li className={`mb-4 border-l-3 pl-3 ${choir ? "border-primary" : "border-accent"}`}>
      {who && <small className={`block text-sm ${quiet}`}>{who}</small>}
      {onFind
        ? <Button variant="ghost" className={`${plain} ${words} text-accent`} onClick={onFind}>{text}</Button>
        : <p className={words}>{text}</p>}
      <Button variant="ghost" className={`${plain} min-w-11 ${quiet}`} aria-label={`${remove}: ${text.slice(0, 60)}`} onClick={onRemove}>{remove}</Button>
    </li>
  );
}

/** A message from further back than the page goes, by itself, with the passage marked. */
function Earlier({ one, message, draw }: { one: Kept; message: Message; draw: Draw }) {
  const row = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const range = rangeOf(row.current!, one) as Range | null;
    showPassage(row.current!, range);
    (range?.startContainer.parentElement ?? row.current!).scrollIntoView({ block: "center" });
    return clearPassage;
  }, [one, message]);
  return <div ref={row} data-turn="" className="py-3 whitespace-pre-wrap">{draw(message)}</div>;
}

/** Draws a message's words as the conversation does, or its passages can't be found again. */
export type Draw = (message: Message) => ReactNode;
type Page = "stand" | "note" | { one: Kept; message: Message };
type Props = {
  conversation: string;
  link: StandLink;
  name: string;
  left: Left | null;
  draw: Draw;
  bookmarks: ReturnType<typeof useBookmarks>;
  /** Shows a passage on the page behind, or answers false if its message isn't there. */
  goTo: (one: Kept) => boolean;
  onClose: () => void;
};

export function StandSheet({ conversation, link, name, left, draw, bookmarks, goTo, onClose }: Props) {
  const { kept, ready, trouble, change } = bookmarks;
  const [page, setPage] = useState<Page>("stand");
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  // Counts what was removed, so focus has somewhere to go when a button leaves with its bookmark.
  const [dropped, setDropped] = useState(0);

  async function find(one: Kept) {
    if (goTo(one)) return;
    setSaid("");
    try {
      setPage({ one, message: await link.message(conversation, one.id) });
    } catch (error) {
      setSaid(troubleWith(error));
    }
  }
  async function drop(wanted: Change, after: string) {
    if (busy) return;
    setBusy(true);
    setSaid("");
    try {
      await change(wanted);
      setSaid(after);
      setDropped((n) => n + 1);
    } catch (error) {
      setSaid(troubleWith(error));
    }
    setBusy(false);
  }

  const note = left?.line.trim() ? left : null;
  const written = note && noteWords(note, name, new Date(note.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }));
  let title = `${name}’s stand`, body: ReactNode;
  if (typeof page === "object") {
    title = `From ${page.message.by}, earlier`;
    body = <Earlier {...page} draw={draw} />;
  } else if (page === "note" && written) {
    title = written.heading;
    body = written.rows.map(([Tag, words], i) => <Tag key={i} className="mt-2 block">{words}</Tag>);
  } else {
    const wrong = trouble || (kept.unread ? "Some bookmarks can’t be read just now." : "");
    const hint = kept.private ? "This conversation is private, so nothing new from it is kept."
      : !ready && !wrong ? "Looking…"
      : ready && !kept.bookmarks.length ? "Select a passage or tap a name in the conversation." : "";
    body = (
      <>
        {note && (
          <>
            <h3 className={heading}>Where we left off</h3>
            <p>{note.line}</p>
            <Button variant="ghost" className={`${plain} text-accent`} onClick={() => setPage("note")}>Read the note</Button>
          </>
        )}
        <h3 className={heading}>Bookmarks</h3>
        {wrong && <p className="mb-2">{wrong}</p>}
        {hint && <p className={quiet}>{hint}</p>}
        {kept.bookmarks.length > 0 && (
          <ul className="mt-2">
            {kept.bookmarks.map((one) => (
              <Pin key={one.id} choir={one.choir} who={one.choir ? "Whole choir" : `Just ${name} and me`} text={one.text}
                onFind={() => void find(one)} remove="Remove" onRemove={() => void drop({ remove: one.id }, "Bookmark removed.")} />
            ))}
          </ul>
        )}
        {kept.elsewhere.length > 0 && (
          <details>
            <summary className="min-h-11 cursor-pointer py-2">Shared from other conversations ({kept.elsewhere.length})</summary>
            <ul className="mt-2">
              {kept.elsewhere.map(({ id, text }) => (
                <Pin key={id} choir text={text} remove="Take down" onRemove={() => void drop({ takeDown: id }, "Taken down.")} />
              ))}
            </ul>
          </details>
        )}
      </>
    );
  }
  return (
    <Sheet title={title} page={typeof page === "object" ? page.one.id : page} dropped={dropped} said={said} onClose={onClose}
      className="mb-0 h-[82dvh] rounded-t-2xl border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)]"
      bar={<Button variant="outline" className="h-11 min-w-11" aria-label="Close stand" onClick={onClose}>
        {/* At very large text the word would leave no room for the title. */}
        <XIcon aria-hidden="true" className="@min-[16rem]:hidden" /><span className="hidden @min-[16rem]:inline">Close</span>
      </Button>}>
      <div className="px-4 pb-5">
        {page !== "stand" && <Button variant="ghost" className={`${plain} text-accent`} onClick={() => setPage("stand")}>‹ Stand</Button>}
        {body}
      </div>
    </Sheet>
  );
}
