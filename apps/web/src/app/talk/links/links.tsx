import { useDebouncedValue } from "@tanstack/react-pacer";
import { ExternalLinkIcon, FileTextIcon, ImageIcon, LinkIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Sheet } from "../../../stand/sheet";
import { Refused, trouble } from "../../live-adapter";
import { statusOf } from "../delivery";
import { MessageBody } from "../markdown";
import { useLinkChange, useLinks, useOpened, type Change, type Found } from "./use-links";

const button = "h-auto min-h-[44px] whitespace-normal";
const icons = { web: ExternalLinkIcon, text: FileTextIcon, picture: ImageIcon };
const fileName = (target: string) => target.split("/").at(-1)!;
const isFile = (target: string) => target.startsWith("/");
const isToday = (at: number) => new Date(at).toDateString() === new Date().toDateString();
const when = (at: number) => new Date(at).toLocaleString("en-US", isToday(at) ? { timeStyle: "short" } : { month: "short", day: "numeric" });
const placeOf = (target: string) => (isFile(target) ? fileName(target) : new URL(target).host);
const nameOf = ({ words, target }: Found) => words || (isFile(target) ? fileName(target) : target.replace(/^https:\/\/|\/$/g, ""));

const why = (error: Error, { opens }: Found) =>
  statusOf(error) === 404 ? (opens === "picture" ? "This picture isn’t there any more, or can’t be shown." : "This note isn’t one the phone can open.")
  : statusOf(error) === 409 ? "This note has changed since its singer wrote it, so it opens on the Mac only."
  : statusOf(error) === 413 ? "This picture is too large to show here."
  : [415, 422].includes(statusOf(error)) ? "This picture can’t be shown here."
  : statusOf(error) === 403 ? trouble(error)
  : "This couldn’t be opened just now.";
const mayWork = (error: Error) => ![403, 404, 409, 413, 415, 422].includes(statusOf(error));

/** A note or picture over the list, which stays where it was. */
function Opened({ link, onClose }: { link: Found; onClose: () => void }) {
  const { data, error, isFetching, refetch } = useOpened(link), name = nameOf(link);
  return (
    <Sheet title={name} said={isFetching ? "Opening…" : ""} onClose={onClose} bar={<Button className={button} onClick={onClose}>Close</Button>}>
      <div className="p-4 break-words">
        {error && !isFetching && <p role="alert">{why(error, link)}</p>}
        {error && mayWork(error) && <Button variant="outline" focusableWhenDisabled disabled={isFetching} className={`${button} mt-3`} onClick={() => void refetch()}>Try again</Button>}
        {data && "picture" in data && <img src={data.picture} alt={name} className="mx-auto h-auto max-w-full" />}
        {data && "text" in data && (
          <>
            {!data.same && <p className="mb-3 text-muted-foreground">This is the project’s copy. The one the singer linked to may differ.</p>}
            <MessageBody text={data.text} isUser={/\.txt$/i.test(link.target)} />
          </>
        )}
      </div>
    </Sheet>
  );
}

function Row({ link, onOpen, onForget }: { link: Found; onOpen: () => void; onForget: () => void }) {
  const { target, singer, opens, missing, last } = link, name = nameOf(link), place = placeOf(target);
  const Icon = opens ? icons[opens] : LinkIcon;
  const about = [singer, when(last), place !== name && place, missing ? "gone" : !opens && "Mac only"].filter(Boolean).join(" · ");
  const inside: ReactNode = (
    <>
      <Icon aria-hidden="true" className="size-[20px] shrink-0 @max-[14rem]:hidden" />
      <span className="min-w-0 flex-1">
        <span className={`block font-semibold wrap-anywhere ${opens ? "text-accent" : ""}`}>{name}</span>
        <span className="block text-sm wrap-anywhere text-muted-foreground">{about}</span>
      </span>
    </>
  );
  const look = "flex min-h-[64px] min-w-0 flex-1 items-center gap-3 py-[8px] pl-[12px] text-left";
  return (
    <li className="flex items-stretch border-b border-border/50">
      {opens === "web" ? <a href={target} target="_blank" rel="noopener noreferrer" className={`${look} hover:bg-card`}>{inside}<span className="sr-only">Opens in a new tab</span></a>
        : opens ? <button type="button" className={`${look} hover:bg-card`} onClick={onOpen}>{inside}</button>
        : <div className={look}>{inside}</div>}
      <Button variant="ghost" className="h-auto min-h-[44px] min-w-[48px] shrink-0 text-muted-foreground" aria-label={`Forget ${name}`} onClick={onForget}><XIcon className="size-[20px]" /></Button>
    </li>
  );
}

function Check({ checked, onChange, disabled, children }: { checked: boolean; onChange: (on: boolean) => void; disabled?: boolean; children: ReactNode }) {
  return (
    <label className="flex min-h-[44px] items-center gap-3">
      <input type="checkbox" className="size-6 shrink-0 accent-(--c-action)" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      {children}
    </label>
  );
}

/** Everything singers have linked to for Cami. What they made comes first, and pages they only cited wait to be asked for. */
export function Links({ from, heading }: { from: string; heading: RefObject<HTMLHeadingElement | null> }) {
  const [words, setWords] = useState(""), [all, setAll] = useState(false), [only, setOnly] = useState(true);
  const [asked] = useDebouncedValue(words.trim(), { wait: 250 });
  const { data, error, refused, look } = useLinks({ words: asked, singer: only ? from : "", all });
  const change = useLinkChange();
  const [opened, setOpened] = useState<Found | null>(null);
  const [forgetting, setForgetting] = useState<Found | "all" | null>(null);
  const [said, setSaid] = useState("");

  function make(wanted: Change, after: string) {
    setSaid("");
    change.mutate(wanted, {
      onSuccess() {
        setSaid(after);
        setForgetting(null);
      },
      onError: () => setSaid("Not confirmed. Check the list before trying again."),
    });
  }
  // Nothing stays open over a list that was refused, nor a note or picture whose link has left it.
  useEffect(() => {
    if (refused) {
      setOpened(null);
      setForgetting(null);
    } else if (opened && data && !data.links.some(({ id }) => id === opened.id)) {
      setOpened(null);
      setSaid("That link can’t be shown any more.");
    }
  }, [refused, opened, data]);
  // What had focus can leave with its link. Then the keyboard starts from the top.
  const last = useRef<Element | null>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body && last.current && !last.current.isConnected) heading.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [data, refused, opened, forgetting]);
  const count = data?.links.length ?? 0;
  const none = asked ? "Nothing matches." : data?.collecting ? "Nothing yet. Links appear here after a singer writes one." : "Nothing here.";
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" onFocus={(event) => (last.current = event.target)}>
      <search className="flex flex-col gap-1 border-b border-border p-3">
        <input type="search" aria-label="Find a link" placeholder="Words or a singer" value={words} maxLength={200} onChange={(event) => setWords(event.target.value)}
          className="min-h-[44px] w-full rounded-lg border border-border bg-card px-3 text-base" />
        {from && <Check checked={only} onChange={setOnly}>Only from {from}</Check>}
        <Check checked={all} onChange={setAll}>Show pages they cited too</Check>
      </search>
      <p role="status" className="px-3 py-2 empty:hidden">{forgetting ? "" : said}</p>
      <p role="alert" className="px-3 py-2 empty:hidden">{error && (error instanceof Refused && error.status === 404 ? "Links are switched off on the Mac." : trouble(error))}</p>
      {!data && !error && <p className="p-3">Asking the Mac…</p>}
      {data && <p role="status" className={count ? "sr-only" : "p-3"}>{count ? `${count} ${count === 1 ? "link" : "links"}${data.more ? " and more" : ""}` : none}</p>}
      {data && !!count && <ul aria-label="Links">{data.links.map((link) => <Row key={link.id} link={link} onOpen={() => setOpened(link)} onForget={() => setForgetting(link)} />)}</ul>}
      {data?.more && <p className="p-3 text-muted-foreground">There are more. Search to find older ones.</p>}
      {data && (
        <div className="flex flex-col items-start gap-2 p-3">
          <Check checked={data.collecting} disabled={change.isPending} onChange={(on) => make({ collect: on }, on ? "Collecting links." : "No longer collecting links.")}>Collect links as singers write them</Check>
          <Button variant="outline" className={button} onClick={() => setForgetting("all")}>Forget all links</Button>
        </div>
      )}
      {opened && <Opened key={opened.id} link={opened} onClose={() => {
        setOpened(null);
        // What just opened, or wouldn’t, may have changed since the list was read.
        look();
      }} />}
      {forgetting && (
        <Sheet title={forgetting === "all" ? "Forget all links?" : "Forget this link?"} busy={change.isPending} said={said} onClose={() => setForgetting(null)}>
          <div className="flex flex-col gap-3 p-4">
            {forgetting !== "all" && <p className="font-semibold wrap-anywhere">{nameOf(forgetting)}</p>}
            {forgetting === "all" && <p>This forgets every link from every singer, not only the ones listed here.</p>}
            <p>{forgetting === "all" ? "They" : "It"} won’t come back, even if a singer writes {forgetting === "all" ? "them" : "it"} again. Files and pages themselves aren’t touched.</p>
            <Button className={button} disabled={change.isPending} onClick={() => setForgetting(null)}>Keep {forgetting === "all" ? "them" : "it"}</Button>
            <Button variant="outline" className={button} disabled={change.isPending} onClick={() => make(forgetting === "all" ? { forgetAll: true } : { forget: forgetting.id }, "Forgotten.")}>
              {change.isPending ? "Forgetting…" : "Forget"}
            </Button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
