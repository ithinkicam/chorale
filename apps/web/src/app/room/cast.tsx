import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { places } from "../../../../../playroom/places.js";
import type { Singer } from "../live-adapter";
import { Portrait } from "../talk/roster/roster";

const working = ({ status, stopped }: Singer) => status === "working" && !stopped;

/**
 * Who has just come in, when exactly one has. Only looks that follow each other can tell: the first one, and the first
 * after the page was hidden or the Mac was out of reach, say who is here and not who arrived.
 */
function useArrival(singers: Singer[] | undefined, away: boolean, settled: () => boolean) {
  const [arrived, setArrived] = useState<string | null>(null);
  const seen = useRef(new Set<string>()), unbroken = useRef(false);
  useEffect(() => {
    const gap = () => void (unbroken.current = false);
    document.addEventListener("visibilitychange", gap);
    return () => document.removeEventListener("visibilitychange", gap);
  }, []);
  useEffect(() => {
    if (away || !singers || document.hidden) return void (unbroken.current = false);
    const fresh = singers.filter((one) => working(one) && !seen.current.has(one.address));
    for (const { address } of fresh) seen.current.add(address);
    if (unbroken.current && fresh.length === 1 && settled()) setArrived(fresh[0]!.address);
    unbroken.current = true;
  }, [singers, away, settled]);
  return arrived;
}

const member = "flex min-h-[46px] min-w-[46px] flex-none flex-col items-center justify-center gap-[2px]";

/** Everyone working now, in one row that scrolls sideways. A face opens that singer's conversation. Crowded, it makes way on a small screen. */
export function Cast({ singers, away, settled, crowded }: { singers?: Singer[]; away: boolean; settled: () => boolean; crowded: boolean }) {
  const arrived = useArrival(singers, away, settled);
  const here = singers?.filter(working) ?? [];
  const quiet = away ? "Can’t see who’s working." : !singers ? "Looking for the cast…" : !here.length && "Nobody is working just now.";
  return (
    // As tall when it is empty, so the notes below never move as people come and go.
    <section aria-label="Working now" className={`flex min-h-[calc(63px+1.1rem)] shrink-0 gap-x-[10px] overflow-x-auto overscroll-x-contain border-b border-border px-[12px] py-[4px] text-sm leading-tight ${crowded ? "[@container(max-height:28rem)]:hidden" : ""}`}>
      {quiet ? <p className="self-center text-muted-foreground">{quiet}</p> : here.map(({ address, name, face, remote }) => {
        const inside = (
          <>
            <span className={arrived === address ? "settle-in" : undefined}><Portrait name={name} face={face} /></span>
            <span className="max-w-[10ch] truncate">{name}</span>
          </>
        );
        // The name on screen may be cut short, so the whole of it is the label.
        return remote ? <div key={address} role="group" aria-label={name} className={member}>{inside}</div>
          : <Link key={address} to="/" search={{ agent: address }} state={{ from: places.room }} aria-label={name} className={member}>{inside}</Link>;
      })}
    </section>
  );
}
