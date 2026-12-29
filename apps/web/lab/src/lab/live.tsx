import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getRouteApi, Link, useRouter } from "@tanstack/react-router";
import { ChevronLeftIcon, LinkIcon, SettingsIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { faceUrl } from "./face";
import { useVisibleHeight, wear } from "./lab";
import { Refused, trouble, useLiveConversation, useSingers, useTalkingSingers, type Listed } from "./live-adapter";
import { TextSizeControls, useTextSizePreference, useWordsOnly } from "./preferences";
import { Links } from "./talk/links";
import { AloudSettings, useReadAloud, type ReadAloudState } from "./talk/aloud";
import { AlertSettings } from "./talk/quiet";
import { Profile } from "./talk/profile";
import { Places } from "./talk/roster/places";
import { Roster, type Place } from "./talk/roster/roster";
import { useConversationAt, useNameAt, Talk } from "./talk/talk";
import { Thread } from "./talk/thread";
import { NotSent } from "./talk/unsent";
import { Usage } from "./talk/usage";

const route = getRouteApi("/");
const iconButton = "h-auto min-h-[44px] min-w-[44px] px-[10px]";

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

function WordsOnly({ checked, disabled, onChange }: { checked: boolean; disabled: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex min-h-[44px] shrink-0 items-center gap-3">
      <input type="checkbox" className="size-6 shrink-0 accent-(--c-action)" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      Names and words only in this conversation
    </label>
  );
}

/** The page's size, colors and settings, around whichever look is open. */
function useFrame() {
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
  const className = `[container-type:size] fixed inset-x-0 top-0 mx-auto flex h-dvh max-w-3xl flex-col overflow-y-auto pt-[env(safe-area-inset-top)] ${keyboard ? "" : "pb-[env(safe-area-inset-bottom)]"}`;
  return { settings, setSettings, text, keyboard, frame: { ref: root, className } };
}
type Frame = ReturnType<typeof useFrame>;

const SettingsButton = ({ settings, setSettings, quiet }: Pick<Frame, "settings" | "setSettings"> & { quiet?: boolean }) => (
  <Button variant={quiet ? "ghost" : "outline"} className={iconButton} aria-expanded={settings} aria-controls="live-settings" onClick={() => setSettings(!settings)}>
    <SettingsIcon className={quiet ? "size-[22px]" : ""} /><span className="sr-only">Settings</span>
  </Button>
);

const Settings = ({ text, conversation, aloud, alerts, open }: Pick<Frame, "text"> & { conversation?: string; aloud?: ReadAloudState; alerts?: boolean; open: boolean }) => {
  const session = useConversationAt(conversation);
  const [wordsOnly, setWordsOnly] = useWordsOnly(session);
  return (
    <section id="live-settings" aria-label="Settings" className="flex max-h-[50cqh] shrink-0 flex-col gap-2 overflow-y-auto border-b border-border p-3 *:shrink-0">
      <TextSizeControls value={text.size} onChange={text.setSize} />
      {conversation && <WordsOnly checked={wordsOnly} disabled={!session} onChange={setWordsOnly} />}
      {aloud && <AloudSettings aloud={aloud} open={open} wordsOnly={Boolean(conversation && wordsOnly)} />}
      {alerts && <AlertSettings />}
    </section>
  );
};

/** Real conversations to look at, with nothing loaded that can send. */
export function Reading({ onLeave }: { onLeave: () => void }) {
  const [open, setOpen] = useState<Listed | null>(null);
  const { settings, setSettings, text, keyboard, frame } = useFrame();
  return (
    <div {...frame}>
      {/* With the keyboard up, the words need the room. */}
      <header className={`${keyboard && open ? "hidden" : "flex"} shrink-0 flex-wrap items-center gap-[8px] border-b border-border p-[8px]`}>
        <h1 className="mr-auto min-w-0 text-lg font-semibold text-accent">Live, read only</h1>
        <SettingsButton settings={settings} setSettings={setSettings} />
        {/* One way back at a time, so the words keep the room on a small screen. */}
        {open ? <Button variant="outline" className="h-auto min-h-[44px] px-[10px]" onClick={() => setOpen(null)}>All singers</Button>
          : <Button variant="outline" className="h-auto min-h-[44px]" onClick={onLeave}>Demo</Button>}
      </header>
      {settings && !(keyboard && open) && <Settings text={text} open={settings} />}
      <main className="flex min-h-0 flex-1 flex-col">
        {open ? <Lines key={open.address} address={open.address} /> : <Singers onOpen={setOpen} />}
      </main>
    </div>
  );
}

/** Lyra's words are never read for links, nor anyone's on another computer. */
const linksFrom = ({ name, app, remote }: { name: string; app: string; remote?: true }) =>
  !remote && app !== "lyra" && <Link to="/" search={{ talk: true, links: name }} className="flex min-h-[44px] items-center text-accent underline">Links from {name}</Link>;

/**
 * Chorale: everyone who is singing, and one conversation or profile at a time. Which one is in the address, so the
 * browser's Back closes it. It uses only the addresses that can send, which the read-only look never does.
 */
export function Talking() {
  const { agent, profile, links } = route.useSearch();
  const finding = links !== undefined, away = !!agent || finding;
  const navigate = route.useNavigate(), router = useRouter();
  // Where an open conversation puts its stand button.
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const { settings, setSettings, text, keyboard, frame } = useFrame();
  const { singers, unsent, error } = useTalkingSingers({ on: true, watching: !away });
  // The list isn't asked for while a conversation is open, so the conversation's own word for who is there comes first.
  const nameThere = useNameAt(profile ? undefined : agent);
  const name = nameThere ?? singers?.find(({ address }) => address === agent)?.name ?? "Conversation";
  useEffect(() => {
    const was = document.title;
    document.title = "Chorale";
    return () => void (document.title = was);
  }, []);
  const place = useRef<Place>({ top: 0, from: null });
  const heading = useRef<HTMLHeadingElement>(null);
  const view = finding ? "links" : agent && (profile ? "profile " : "talk ") + agent, was = useRef(view);
  // What was pressed has gone, so the keyboard starts from the top of what took its place. Coming back, the list has
  // already given focus to the row that was left, if it is still there. A conversation takes focus itself once it's read.
  useEffect(() => {
    if (was.current === view) return;
    was.current = view;
    if (view?.startsWith("talk ")) return;
    if (!document.activeElement || document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, [view]);
  function back() {
    if (router.history.canGoBack()) router.history.back();
    else void navigate({ search: { talk: true }, replace: true });
  }
  const talking = !!agent && !profile, small = keyboard && talking;
  const session = useConversationAt(talking ? agent : undefined);
  const aloud = useReadAloud({ recipient: talking ? (session ?? agent) : null });
  useEffect(() => {
    if (settings) aloud.stop();
  }, [settings, aloud.stop]);
  return (
    <div {...frame}>
      {/* With the keyboard up, the words and the box need the room. */}
      <header className={`${small ? "hidden" : "flex"} shrink-0 items-center gap-[8px] border-b border-border px-[8px] py-[4px]`}>
        {away && <Button variant="ghost" className={iconButton} onClick={back}><ChevronLeftIcon className="size-[22px]" /><span className="sr-only">All singers</span></Button>}
        {/* The profile has the singer's name for its own heading. Anywhere else the name gives way first where there's no room. */}
        {profile ? <span className="flex-1" /> : (
          <h1 ref={heading} tabIndex={-1} className={`min-w-0 flex-1 truncate text-lg font-semibold text-accent ${away ? "@max-[14rem]:sr-only" : "pl-[4px]"}`}>
            {agent ? name : finding ? "Links" : "Chorale"}
          </h1>
        )}
        {talking && <span ref={setBar} className="contents" />}
        {!away && <Button variant="ghost" className={iconButton} onClick={() => void navigate({ search: { talk: true, links: "" } })}><LinkIcon className="size-[22px]" /><span className="sr-only">Links</span></Button>}
        <SettingsButton quiet settings={settings} setSettings={setSettings} />
      </header>
      {settings && !small && <Settings text={text} open={settings} conversation={talking ? agent : undefined} aloud={aloud} alerts />}
      <main className="flex min-h-0 flex-1 flex-col">
        {finding ? <Links from={links} heading={heading} />
          : !agent ? <Roster singers={singers} error={error} place={place.current}><NotSent people={unsent} heading={heading} />{!(error instanceof Refused) && <Usage />}</Roster>
          : profile ? <div className="min-h-0 flex-1 overflow-y-auto"><Profile key={agent} address={agent} heading={heading}>{linksFrom}</Profile></div>
          : <Talk key={agent} address={agent} bar={bar} keyboard={keyboard} aloud={aloud} />}
      </main>
      {!away && <Places />}
    </div>
  );
}
