import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { SettingsIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { faceUrl } from "./face";
import { useVisibleHeight, wear } from "./lab";
import { Refused, trouble, useLiveConversation, useSingers, type Listed } from "./live-adapter";
import { TextSizeControls, useTextSizePreference, useWordsOnly } from "./preferences";
import { useConversationAt, Talk } from "./talk/talk";
import { Thread } from "./talk/thread";

function Portrait({ face }: { face: string | null }) {
  const src = faceUrl(face);
  return src ? <img alt="" className="pixel shrink-0" src={src} width={36} height={36} /> : null;
}

function Singers({ onOpen }: { onOpen: (singer: Listed) => void }) {
  const { data, error } = useSingers();
  if (error) return <p role="alert" className="p-3">{trouble(error)}</p>;
  if (!data) return <p className="p-3">Asking the Mac…</p>;
  if (!data.length) return <p className="p-3">No singers are running.</p>;
  return (
    <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2">
      {data.map((singer) => (
        <li key={singer.address}>
          <Button variant="outline" className="h-auto min-h-11 w-full justify-start gap-3 py-2 text-left whitespace-normal" onClick={() => onOpen(singer)}>
            <Portrait face={singer.face} />
            <span className="min-w-0 flex-1 break-words">{singer.name}</span>
            <span className="text-muted-foreground">{singer.status}</span>
          </Button>
        </li>
      ))}
    </ul>
  );
}

function Lines({ address }: { address: string }) {
  const { data, error } = useLiveConversation(address);
  // A refusal or a departed singer takes the words off the screen. A dropped connection leaves them.
  if (error && (!data || error instanceof Refused)) return <p role="alert" className="p-3">{trouble(error)}</p>;
  if (!data) return <p className="p-3">Opening the conversation…</p>;
  return (
    <Thread talk={data} trouble={error && trouble(error)}>
      <p role="status" className="min-h-7 border-t border-border px-3 py-1 text-sm text-muted-foreground">
        {data.name}: {data.status}. To answer, use the phone page.
      </p>
    </Thread>
  );
}

function WordsOnly({ address }: { address: string }) {
  const conversation = useConversationAt(address);
  const [on, set] = useWordsOnly(conversation);
  return (
    <label className="flex min-h-[44px] shrink-0 items-center gap-3">
      <input type="checkbox" className="size-6 shrink-0 accent-(--c-action)" checked={on} disabled={!conversation} onChange={(event) => set(event.target.checked)} />
      Names and words only in this conversation
    </label>
  );
}

/** Real conversations. Only `talking` loads anything that can send, from addresses the read-only look never uses. */
export function Live({ talking, onLeave }: { talking: boolean; onLeave: () => void }) {
  const [open, setOpen] = useState<Listed | null>(null);
  // Where an open conversation puts its stand button.
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const [settings, setSettings] = useState(false);
  // Followed while the settings are closed too, and shared with the phone page.
  const text = useTextSizePreference();
  useEffect(() => () => void document.documentElement.style.removeProperty("font-size"), []);
  const root = useRef<HTMLDivElement>(null);
  const keyboard = useVisibleHeight(root);
  // Opened from a link, nothing has colored the page yet. A theme chosen in the demo stays.
  useLayoutEffect(() => {
    if (!document.documentElement.style.getPropertyValue("--c-background")) wear("Midnight");
  }, []);
  return (
    <div ref={root} className={`[container-type:size] fixed inset-x-0 top-0 mx-auto flex h-dvh max-w-3xl flex-col overflow-y-auto pt-[env(safe-area-inset-top)] ${keyboard ? "" : "pb-[env(safe-area-inset-bottom)]"}`}>
      {/* With the keyboard up, the words and the box need the room. */}
      <header className={`${keyboard && open ? "hidden" : "flex"} shrink-0 flex-wrap items-center gap-[8px] border-b border-border p-[8px]`}>
        {/* The name gives way first where there's no room: it's on every message too. */}
        <h1 className={`mr-auto min-w-0 text-lg font-semibold text-accent ${talking && open ? "flex-1 truncate @max-[18rem]:sr-only" : ""}`}>{!talking ? "Live, read only" : (open?.name ?? "Live")}</h1>
        {talking && open && <span ref={setBar} className="contents" />}
        <Button variant="outline" className="h-auto min-h-[44px] min-w-[44px] px-[10px]" aria-expanded={settings} aria-controls="live-settings" onClick={() => setSettings(!settings)}><SettingsIcon /><span className="sr-only">Settings</span></Button>
        {/* One way back at a time, so the words keep the room on a small screen. */}
        {open ? <Button variant="outline" className="h-auto min-h-[44px] px-[10px]" onClick={() => setOpen(null)}><span className={talking ? "sr-only" : ""}>All </span>{talking ? "Singers" : "singers"}</Button>
          : <Button variant="outline" className="h-auto min-h-[44px]" onClick={onLeave}>Demo</Button>}
      </header>
      {settings && !(keyboard && open) && (
        <section id="live-settings" aria-label="Settings" className="flex max-h-[50cqh] shrink-0 flex-col gap-2 overflow-y-auto border-b border-border p-3">
          <TextSizeControls value={text.size} onChange={text.setSize} />
          {talking && open && <WordsOnly address={open.address} />}
        </section>
      )}
      <main className="flex min-h-0 flex-1 flex-col">
        {open ? (talking ? <Talk key={open.address} address={open.address} bar={bar} keyboard={keyboard} /> : <Lines key={open.address} address={open.address} />) : <Singers onOpen={setOpen} />}
      </main>
    </div>
  );
}
