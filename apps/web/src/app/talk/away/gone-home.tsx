import { useEffect, useRef, useState } from "react";
import { useIsMutating, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDownIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { statusOf, unattended } from "../delivery";
import { askAway, goneWords, juneWords } from "./find";
import { calls, WayBack } from "./way-back";

const queryKey = ["away"];

/** Under the roster: who has gone home, and the way back to each. The Mac is asked when it is opened, and on "Look again". */
export function GoneHome() {
  const [open, setOpen] = useState(false), [refused, setRefused] = useState(false);
  const summaryRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const panelRef = useRef<HTMLDetailsElement>(null);
  const focusInListRef = useRef(false);
  const focusInBodyRef = useRef(false);
  const client = useQueryClient();
  const calling = useIsMutating({ mutationKey: calls }) > 0;
  const { data, error, isFetching, dataUpdatedAt, refetch } = useQuery({
    ...unattended, queryKey, queryFn: ({ signal }) => askAway(signal), enabled: open, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false,
  });
  const known = refused || statusOf(error) === 403 ? undefined : data;
  const gone = known && [
    ...(known.june?.running === false ? [{ id: "june", ...juneWords(known.june.command) }] : []),
    ...known.singers.map((one) => ({ id: one.id, ...goneWords(one, one.name === "June" ? "Another singer called June" : undefined) })),
  ];
  const count = gone?.length ?? 0;

  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      focusInListRef.current = !!target && !!listRef.current?.contains(target);
      focusInBodyRef.current = !!target && !!panelRef.current?.contains(target) && target !== summaryRef.current;
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, []);

  // When the list goes away (for example after a refusal) while focus was inside it, return focus to the summary.
  useEffect(() => {
    if (count || !focusInListRef.current) return;
    focusInListRef.current = false;
    if (!document.activeElement || document.activeElement === document.body) summaryRef.current?.focus();
  }, [count]);

  // Forgotten and not only hidden, or it would show again when the next look fails another way.
  const putAway = () => {
    setRefused(true);
    client.getQueryCache().find({ queryKey })?.setState({ data: undefined, dataUpdatedAt: 0 });
  };
  const said =
    isFetching ? "Asking the Mac…"
    : refused ? "The Mac refused, so this list was put away. Press “Look again” to ask once more."
    : error ? "The Mac can’t say who has gone home right now."
    : !known ? ""
    : !known.june ? "The Mac can’t say right now whether June is running." + (gone!.length ? "" : " Nobody else has gone home.")
    : gone!.length ? "" : "Nobody has gone home.";
  return (
    <details ref={panelRef} className="group border-t border-border px-3" onToggle={({ currentTarget }) => {
      setOpen(currentTarget.open);
      if (!currentTarget.open && focusInBodyRef.current && (!document.activeElement || document.activeElement === document.body || currentTarget.contains(document.activeElement))) {
        focusInBodyRef.current = false;
        focusInListRef.current = false;
        summaryRef.current?.focus();
      }
    }}>
      <summary ref={summaryRef} className="flex min-h-12 cursor-pointer list-none items-center gap-2 py-2 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">Gone home</span>
        <ChevronDownIcon aria-hidden className="shrink-0 text-accent group-open:rotate-180" />
      </summary>
      <div className="flex flex-col gap-3 pb-4">
        <p role="status" className="empty:hidden">{said}</p>
        {!!gone?.length && (
          <ul ref={listRef} aria-label="Gone home" className="flex flex-col divide-y divide-border">
            {/* Drawn anew after each look, so what was said about a call before it is gone. */}
            {gone.map(({ id, why, ...way }) => <li key={id + dataUpdatedAt} className="flex flex-col gap-3 py-3"><WayBack {...way} again="Look again" onRefused={putAway}>{why}</WayBack></li>)}
          </ul>
        )}
        <Button variant="outline" className="h-auto min-h-[44px] self-start aria-disabled:opacity-50" aria-disabled={calling || undefined} onClick={() => {
          if (isFetching || calling) return;
          setRefused(false);
          void refetch();
        }}>Look again</Button>
      </div>
    </details>
  );
}
