import { Fragment, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type Ref } from "react";
import { Button } from "@/components/ui/button";
import { keepApart } from "../../../../../mobile/attention/stand/apart.js";
import { troubleWith } from "../../../../../mobile/attention/stand/kept.js";
import type { Change, Kept, Passage } from "./contract";
import { Sheet } from "./sheet";

type Props = {
  name: string;
  source: string;
  passage: Passage;
  /** The same passage, if it is already kept. */
  before?: Kept;
  change: (change: Change) => Promise<void>;
  onSaid: (words: string) => void;
  onClose: () => void;
};

/**
 * For a button that can appear under the finger that asked for it, as in the phone's stand.js. A press counts only
 * if it began a little after the button came up and after the last press, so tapping on and on never sets it off.
 */
function useUnhurried() {
  const last = useRef({ made: 0, seen: 0 }), began = useRef<number>(undefined);
  const note = ({ timeStamp }: MouseEvent) => {
    // Counts from when the page has been drawn. One that is stuck hasn't shown anybody anything.
    const now = (last.current = { made: timeStamp, seen: Infinity });
    requestAnimationFrame(() => requestAnimationFrame(() => (now.seen = performance.now())));
    began.current = undefined;
  };
  return {
    note,
    onPointerDown: ({ timeStamp }: { timeStamp: number }) => void (began.current = timeStamp),
    /** Two clocks, each compared only with itself: when presses were made, and when this page got to them. */
    unhurried(event: MouseEvent) {
      const { made, seen } = last.current;
      const early = (began.current ?? event.timeStamp) - made < 600 || performance.now() - seen < 600;
      note(event);
      return !early;
    },
  };
}

/** Asks who a passage is for, and shows exactly what would travel before it does. */
export function Keeping({ name, source, passage, before, change, onSaid, onClose }: Props) {
  const [sharing, setSharing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const { note, onPointerDown, unhurried } = useUnhurried();
  // Where Whole choir… was, so Share can keep clear of it. Set before anything is drawn.
  const was = useRef<DOMRect>(null), share = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (sharing && share.current && was.current) keepApart(share.current, was.current);
  }, [sharing]);
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const add = (choir: boolean) => ({ add: { source, ...passage, choir } });
  async function send(wanted: Change, after: string) {
    if (busy) return;
    setBusy(true);
    setSaid("Saving…");
    try {
      await change(wanted);
      // This sheet has gone, and whatever is open now has nothing to do with it.
      if (!here.current) return;
      onSaid(after);
      onClose();
    } catch (error) {
      setSaid(troubleWith(error));
      setBusy(false);
    }
  }
  const choice = "h-auto min-h-12 w-full py-2 text-base whitespace-normal";
  // aria-disabled rather than disabled, which would drop the keyboard's place while it saves.
  const act = (words: string, onClick: (event: MouseEvent) => void, ref?: Ref<HTMLButtonElement>) => (
    <Button ref={ref} variant="secondary" className={choice} aria-disabled={busy} onPointerDown={onPointerDown} onClick={(event) => busy || onClick(event)}>{words}</Button>
  );
  return (
    <Sheet title={sharing ? "Share these words with everyone?" : "Bookmark"} page={String(sharing)} busy={busy} said={said} onClose={onClose}
      className="max-w-[min(34rem,calc(100%-1rem))] rounded-xl">
      <div className="flex flex-col gap-2 p-4">
        <blockquote className="mb-1 border-l-3 border-border pl-3 whitespace-pre-wrap">{passage.text}</blockquote>
        {sharing ? (
          // Its own element, not the last button given new words.
          <Fragment key="share">
            <p>Every singer can read these words. Nothing else goes with them: not who said it, or where. Taking them down later can’t undo what somebody has read.</p>
            {act("Share with the choir", (event) => {
              if (unhurried(event)) void send(add(true), "Shared with the choir.");
            }, share)}
          </Fragment>
        ) : (
          <>
            {!before && act(`Just ${name} and me`, () => send(add(false), "Bookmarked."))}
            {!before?.choir && act("Whole choir…", (event) => {
              note(event);
              was.current = event.currentTarget.getBoundingClientRect();
              setSharing(true);
            })}
            {before && act("Remove bookmark", () => send({ remove: before.id }, "Bookmark removed."))}
          </>
        )}
        <Button variant="ghost" className={choice} aria-disabled={busy} onClick={() => busy || onClose()}>Cancel</Button>
      </div>
    </Sheet>
  );
}
