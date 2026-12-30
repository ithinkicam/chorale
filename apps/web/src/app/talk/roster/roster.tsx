import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { countWords } from "../../../../../../mobile/queue.js";
import { faceUrl } from "../../face";
import { Refused, trouble, type Singer } from "../../live-adapter";
import { statusWord } from "../profile";

/** Where the reader was in the list, so coming back puts them there. */
export type Place = { top: number; from: string | null };

/** What a singer is up to, and whether it is for Cami to act on, or worth a glance. */
function doing(singer: Singer): { word: string; calls: keyof typeof looks } {
  const { status, stopped } = singer;
  // Finished and not started look the same from here: nothing is happening, and nothing is needed.
  if (!stopped && status === "done") return { word: "Idle", calls: "quiet" };
  const calls = stopped || status === "blocked" || status === "error" ? "you" : status === "working" ? "busy" : "quiet";
  return { word: statusWord(singer), calls };
}

const looks = { you: "font-semibold text-(--c-waiting)", busy: "text-foreground", quiet: "text-muted-foreground" };

export function Portrait({ name, face }: Pick<Singer, "name" | "face">) {
  const src = faceUrl(face);
  // At its own 48 pixels, each pixel of the drawing stays square.
  if (src) return <img alt="" className="pixel" src={src} width={48} height={48} />;
  return <span aria-hidden="true" className="grid size-[48px] place-items-center rounded-full bg-secondary text-lg font-semibold">{(name.match(/\p{L}/u)?.[0] ?? name.charAt(0)).toUpperCase()}</span>;
}

function Row({ singer }: { singer: Singer }) {
  const { address, name, pronouns, queued } = singer;
  const { word, calls } = doing(singer);
  const held = queued && countWords(queued.waiting, queued.aside);
  return (
    <li className="flex items-stretch border-b border-border/50">
      <Link to="/" search={{ agent: address, profile: true }} data-from={address + " profile"} aria-label={`${name}’s profile`}
        className="grid min-w-[64px] shrink-0 place-items-center py-[8px] hover:bg-card">
        <Portrait {...singer} />
      </Link>
      <Link to="/" search={{ agent: address }} data-from={address}
        className="flex min-h-[64px] min-w-0 flex-1 flex-wrap items-center gap-x-3 py-[8px] pr-[12px] pl-[4px] hover:bg-card">
        <span className="min-w-0 flex-1 basis-[8rem]">
          <span className="block font-semibold">{name}</span>
          {pronouns && <span className="block text-sm text-muted-foreground">{pronouns}</span>}
          {held && <span className={`block text-sm ${queued.aside ? "text-(--c-waiting)" : "text-muted-foreground"}`}>{held}</span>}
        </span>
        <span data-slot="doing" className={`text-sm ${looks[calls]}`}>
          {calls === "busy" && <span aria-hidden="true" className="mr-[6px] inline-block size-[8px] rounded-full bg-accent" />}
          {word}
        </span>
      </Link>
    </li>
  );
}

/** The list has an address only while answering is switched on, so here "not found" has another meaning. */
const off = (error: Error | null) => error instanceof Refused && error.status === 404;
const said = (error: Error) => (off(error) ? "Answering from here is switched off on the Mac. Open the read-only view below." : trouble(error));

/** Everyone who is singing. The portrait opens a profile and the rest of the row the conversation. */
export function Roster({ singers, error, place, children }: { singers?: Singer[]; error: Error | null; place: Place; children?: ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  const shown = !!singers;
  useLayoutEffect(() => {
    const el = list.current!;
    if (!shown) return;
    el.scrollTop = place.top;
    if (place.from) el.querySelector<HTMLElement>(`[data-from="${CSS.escape(place.from)}"]`)?.focus({ preventScroll: true });
    place.from = null;
    // Anything pressed may lead away, the bar included, and a scroll just before may not have been heard yet.
    const keep = () => void (place.top = el.scrollTop);
    document.addEventListener("click", keep, true);
    return () => document.removeEventListener("click", keep, true);
  }, [shown, place]);
  return (
    <div ref={list} className="min-h-0 flex-1 overflow-y-auto" onScroll={(event) => (place.top = event.currentTarget.scrollTop)}
      onClickCapture={(event) => (place.from = (event.target as Element).closest<HTMLElement>("[data-from]")?.dataset.from ?? null)}>
      <p role="alert" className="px-3 py-2 empty:hidden">{error && said(error) + (singers ? " This list may be out of date." : "")}</p>
      {off(error) && <Link to="/" search={{ live: true }} className="mx-3 inline-flex min-h-[44px] items-center text-accent underline">Read only</Link>}
      {!singers && !error && <p className="p-3">Asking the Mac…</p>}
      {singers && !singers.length && <p className="p-3">No singers are running.</p>}
      {!!singers?.length && <ul aria-label="Singers">{singers.map((singer) => <Row key={singer.address} singer={singer} />)}</ul>}
      {children}
    </div>
  );
}
