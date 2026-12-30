import { useRef, useState, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { pocket } from "../../../../../return/page/pocket.js";
import { trackPassingThoughts } from "../../pending-note";

const unsaved = "This browser won’t save it, so it goes when you reload or close the page.";
const pockets = new Map<string | undefined, ReturnType<typeof pocket>>();
trackPassingThoughts(() => [...pockets.values()].some((kept) => !kept.lasts() && (Boolean(kept.half()) || kept.look().thoughts.length > 0)));
type Dropped = { thought: string; at: number }[];

/** Passing thoughts, by the phone page's rules and under its names. They stay in this browser. */
export function Pocket({ id, box }: { id?: string; box: RefObject<HTMLTextAreaElement | null> }) {
  if (!pockets.has(id)) pockets.set(id, pocket(() => localStorage, () => sessionStorage, id));
  const kept = pockets.get(id)!;
  const [half, setHalf] = useState<string>(kept.half);
  const [{ said, gone }, tell] = useState<{ said: string; gone: Dropped }>({ said: "", gone: [] });
  const undo = useRef<HTMLButtonElement>(null);
  const thoughts: string[] = kept.look().thoughts;
  function keep() {
    const thought = half.trim();
    box.current?.focus();
    if (!thought) return;
    kept.keep(thought);
    setHalf("");
    tell({ said: kept.lasts() ? "Kept in this browser. Nothing else happened." : "Kept for now. " + unsaved, gone: [] });
  }
  function forget(gone: Dropped, said: string) {
    tell({ said, gone });
    // What was pressed may have gone with it.
    requestAnimationFrame(() => (undo.current ?? box.current)?.focus());
  }
  const outline = "h-auto min-h-[44px] self-start max-w-full whitespace-normal";
  return (
    <section aria-labelledby="pocket-title" className="flex flex-col gap-3 border-t border-border pt-5">
      <h2 id="pocket-title" className="font-semibold text-accent">{id ? "A passing thought about this" : "A passing thought"}</h2>
      <p id="pocket-about">Put it down here so you can stop holding it. It stays {id ? "with this project, " : ""}in this browser. It won’t become a task, and no singer sees it.</p>
      <label htmlFor="thought">Your thought</label>
      <textarea ref={box} id="thought" rows={3} aria-describedby="pocket-about" value={half} className="w-full rounded-lg border border-input bg-card px-3 py-2"
        onChange={({ target }) => {
          kept.write(target.value);
          setHalf(target.value);
          if (!kept.lasts()) tell((was) => (was.said.endsWith(unsaved) ? was : { ...was, said: unsaved }));
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
          event.preventDefault();
          keep();
        }} />
      <div className="flex flex-wrap gap-3">
        <Button className={outline} onClick={keep}>Keep this thought</Button>
        {!!gone.length && <Button ref={undo} variant="outline" className={outline} onClick={() => {
          kept.restore(gone);
          tell({ said: "Back on the list.", gone: [] });
          box.current?.focus();
        }}>{gone.length > 1 ? "Put them back" : "Put it back"}</Button>}
      </div>
      <p role="status" className="empty:hidden">{said}</p>
      {!!thoughts.length && <>
        <ul aria-label="Thoughts you kept" className="flex flex-col gap-3">
          {thoughts.map((thought, i) => (
            <li key={i + thought} className="flex flex-col gap-2 rounded-lg bg-card p-3">
              <p className="wrap-anywhere whitespace-pre-wrap">{thought}</p>
              <Button variant="outline" className={outline} aria-label={"Remove: " + thought} onClick={() => forget(kept.remove(thought), "Removed.")}>Remove</Button>
            </li>
          ))}
        </ul>
        <Button variant="outline" className={outline} onClick={() => forget(kept.clear(), "Every thought is cleared.")}>Clear every thought</Button>
      </>}
    </section>
  );
}
