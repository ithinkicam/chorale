import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ChevronDownIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { LeftOver, Unsent } from "../../live-adapter";
import { removeTrouble, useRemove } from "./use-remove";

const action = "h-auto min-h-[44px] min-w-[44px] px-[12px]";
const photoWords = (count: number) => (count ? count + (count === 1 ? " photo" : " photos") : "");
// After anything moves, a finger that is still tapping could land on another one.
const steady = 700;

/** Messages whose singer has gone. They can be copied or removed, and never sent from here, to anyone. */
export function NotSent({ people, heading }: { people: Unsent[]; heading: RefObject<HTMLHeadingElement | null> }) {
  const remove = useRemove();
  const [copied, setCopied] = useState({ id: "", said: "" });
  const [news, setNews] = useState({ said: "", wrong: false });
  const summary = useRef<HTMLElement>(null);
  const box = useRef<HTMLDivElement>(null), place = useRef(""), moved = useRef(0);
  const removing = useRef(""), inside = useRef(false);
  const items = people.flatMap((one) => one.items);
  // A message on its way has no buttons, so that counts as a change too.
  const list = items.map(({ id, sending }) => id + (sending ? " sending" : "")).join();
  // Singers joining or leaving above move it as well, so where it is drawn is compared each time.
  function look() {
    const now = [list, box.current!.offsetTop, summary.current?.parentElement?.offsetHeight].join("|");
    if (now !== place.current) moved.current = performance.now();
    place.current = now;
  }
  useLayoutEffect(look);
  // The button with the keyboard has gone, so it goes to what is left. A message can also go without being removed here.
  useEffect(() => {
    const gone = !!removing.current && !list.split(",").includes(removing.current);
    if (gone) {
      removing.current = "";
      // The Mac's answer was lost, and the list has now given it.
      setNews((was) => (was.wrong ? { said: "", wrong: false } : was));
    }
    if (!gone && !inside.current) return;
    if (!document.activeElement || document.activeElement === document.body) (summary.current ?? heading.current)?.focus({ preventScroll: true });
  }, [list, heading]);

  async function copy({ id, text }: LeftOver) {
    let said = "Copied";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      said = "Couldn’t copy";
    }
    setCopied({ id, said });
    setNews({ said: said + ".", wrong: false });
  }
  function drop({ id }: LeftOver) {
    if (remove.isPending || performance.now() - moved.current < steady) return;
    setNews({ said: "", wrong: false });
    removing.current = id;
    remove.mutate(id, {
      onSuccess: () => setNews({ said: "Removed.", wrong: false }),
      onError: (error) => setNews({ said: removeTrouble(error), wrong: true }),
    });
  }

  return (
    <div ref={box} className="relative" onFocus={() => (inside.current = true)} onBlur={() => (inside.current = false)}>
      {items.length > 0 && (
        <details onToggle={look} className="group border-t border-border px-3">
          <summary ref={summary} className="flex min-h-12 cursor-pointer list-none items-center gap-2 py-2 [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 flex-1">{items.length === 1 ? "1 message" : items.length + " messages"} not sent</span>
            <ChevronDownIcon aria-hidden className="shrink-0 text-accent group-open:rotate-180" />
          </summary>
          <div className="flex flex-col gap-4 pb-4">
            {people.map((one) => (
              // Two people can share a name. The start of a message's ID is the conversation it was for.
              <section key={one.items[0].id.split(".")[0]}>
                <h2 dir="auto" className="font-semibold text-accent">Not sent to {one.name}</h2>
                <ul className="divide-y divide-border">
                  {one.items.map((item) => {
                    const words = [item.text, photoWords(item.photos)].filter(Boolean).join(" · ");
                    const which = ": " + words.replace(/\s+/g, " ").slice(0, 80);
                    const copyWord = copied.id === item.id ? copied.said : "Copy";
                    return (
                      <li key={item.id} className="flex flex-col gap-2 py-3">
                        <small className="text-sm text-muted-foreground">{item.sending ? "Sending…" : item.why || "Waiting"}</small>
                        <p dir="auto" className="whitespace-pre-wrap">{words}</p>
                        {!item.sending && (
                          <div className="flex flex-wrap gap-2">
                            {item.text && <Button variant="outline" className={action} aria-label={copyWord + which} onClick={() => void copy(item)}>{copyWord}</Button>}
                            <Button variant="outline" className={action} aria-label={"Remove" + which} onClick={() => drop(item)}>Remove</Button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        </details>
      )}
      <p role="status" className={news.wrong ? "px-3 pb-3 text-(--c-waiting)" : "sr-only"}>{news.said}</p>
    </div>
  );
}
