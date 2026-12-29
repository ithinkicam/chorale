import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Sheet } from "../../stand/sheet";
import { statusOf, unattended } from "../talk/delivery";
import { MessageBody } from "../talk/markdown";
import { readStep, type Step } from "./read";

const why = (status: number) =>
  status === 403 ? "The Mac refused access to this file (403)."
  : status === 404 || status === 400 ? "This isn’t a file that can be opened here."
  : "This file can’t be read right now.";

/** The heading a link named, by the usual spelling of one. */
function headingIn(words: HTMLElement, wanted: string) {
  const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s+/g, "-");
  let name = wanted;
  try {
    name = decodeURIComponent(wanted);
  } catch {}
  return [...words.querySelectorAll<HTMLElement>("[role=heading]")].find((el) => plain(el.textContent) === name.toLowerCase());
}

/**
 * Reads files from the Mac over whatever is open, which stays as it was. A file can lead to another, and Back returns
 * to the same place in the last one. What is read is held only while it is open.
 */
export function Files({ start, onClose }: { start: Step; onClose: () => void }) {
  const [trail, setTrail] = useState<{ step: Step; n: number; y?: number }[]>([{ step: start, n: 0 }]);
  const made = useRef(0), words = useRef<HTMLDivElement>(null);
  const { step, n, y } = trail.at(-1)!;
  const { data, error, isFetching, refetch } = useQuery({
    ...unattended, queryKey: ["reader", n, step], queryFn: ({ signal }) => readStep(step, signal),
    gcTime: 0, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const status = statusOf(error);
  const next = useCallback((step: Step) => {
    const y = words.current?.closest("dialog")?.scrollTop;
    setTrail((trail) => [...trail.slice(0, -1), { ...trail.at(-1)!, y }, { step, n: ++made.current }]);
  }, []);
  // Going back reads the file again under a new number, and then returns to where it was left.
  const back = () => setTrail((trail) => [...trail.slice(0, -2), { ...trail.at(-2)!, n: ++made.current }]);
  useLayoutEffect(() => {
    if (!data || !words.current) return;
    if (y !== undefined) return void (words.current.closest("dialog")!.scrollTop = y);
    const heading = "heading" in data && data.heading && headingIn(words.current, data.heading);
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView();
  }, [data, y]);
  const from = data && "from" in data ? data.from : null;
  // The same function from one drawing to the next, or every link would be made again.
  const openFile = useCallback((path: string) => from && next({ ...from, path }), [from, next]);
  return (
    <Sheet title={data?.title || "File"} page={String(n)} said={isFetching ? "Opening…" : ""} onClose={onClose}
      bar={<>
        {trail.length > 1 && <Button variant="outline" className="h-auto min-h-[44px]" onClick={back}>Back</Button>}
        <Button className="h-auto min-h-[44px]" onClick={onClose}>Close</Button>
      </>}>
      <div ref={words} className="flex flex-col gap-3 p-3 wrap-anywhere">
        {error && !isFetching && <p role="alert">{why(status)}</p>}
        {error && !isFetching && ![400, 403, 404].includes(status) && <Button variant="outline" className="h-auto min-h-[44px] self-start" onClick={() => void refetch()}>Try again</Button>}
        {data && ("documents" in data ? <>
          <ul className="flex flex-col gap-2">
            {data.documents.map(({ key, name, place }) => (
              <li key={key}>
                <Button variant="outline" className="h-auto min-h-[44px] w-full flex-col items-start gap-0 py-2 text-left whitespace-normal" onClick={() => next({ project: data.project, document: key })}>
                  <span>{name}</span><span className="text-sm font-normal text-muted-foreground wrap-anywhere">{place}</span>
                </Button>
              </li>
            ))}
          </ul>
          {data.unread ? <p>{data.unread === 1 ? "One file can’t be read here." : "Some files can’t be read here."}</p> : !data.documents.length && <p>There’s nothing to read here yet.</p>}
        </> : <>
          {data.other && <p>This is the shelf’s copy. The one named in the conversation is in another folder, and may differ.</p>}
          {data.where && <p className="text-sm text-muted-foreground">{data.where}</p>}
          <div className={data.markdown ? "" : "whitespace-pre-wrap"}><MessageBody text={data.text} isUser={!data.markdown} onOpenFile={openFile} /></div>
        </>)}
      </div>
    </Sheet>
  );
}
