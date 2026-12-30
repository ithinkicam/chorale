import { useEffect, useRef, useState } from "react";
import { getRouteApi, Link, useRouter, useRouterState } from "@tanstack/react-router";
import { LinkIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { faceUrl } from "./face";
import { Refused, trouble, useLiveConversation, useSingers, useTalkingSingers, type Listed } from "./live-adapter";
import { iconButton, Page, Settings, SettingsButton, Switch, usePage } from "./page/page";
import { useWordsOnly } from "./preferences";
import { ToJune } from "./page/alerts/to-june";
import { GoneHome } from "./talk/away/gone-home";
import { Links } from "./talk/links";
import { AloudSettings, useReadAloud } from "./talk/aloud";
import { Profile } from "./talk/profile";
import { Roster, type Place } from "./talk/roster/roster";
import { useConversationAt, useNameAt, Talk } from "./talk/talk";
import { Thread } from "./talk/thread";
import { NotSent } from "./talk/unsent";
import { Usage } from "./talk/usage";

const route = getRouteApi("/");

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
        {data.name}: {data.status}. This conversation is read only.
      </p>
    </Thread>
  );
}

/** Real conversations to look at, with nothing loaded that can send. */
export function Reading({ onLeave }: { onLeave: () => void }) {
  const [open, setOpen] = useState<Listed | null>(null);
  const page = usePage(), { settings, keyboard } = page;
  return (
    <div {...page.frame}>
      {/* With the keyboard up, the words need the room. */}
      <header className={`${keyboard && open ? "hidden" : "flex"} shrink-0 flex-wrap items-center gap-[8px] border-b border-border p-[8px]`}>
        <h1 className="mr-auto min-w-0 text-lg font-semibold text-accent">Live, read only</h1>
        <SettingsButton page={page} />
        {/* One way back at a time, so the words keep the room on a small screen. */}
        {open ? <Button variant="outline" className="h-auto min-h-[44px] px-[10px]" onClick={() => setOpen(null)}>All singers</Button>
          : <Button variant="outline" className="h-auto min-h-[44px]" onClick={onLeave}>Chorale</Button>}
      </header>
      {settings && !(keyboard && open) && <Settings page={page} />}
      <main className="flex min-h-0 flex-1 flex-col">
        {open ? <Lines key={open.address} address={open.address} /> : <Singers onOpen={setOpen} />}
      </main>
    </div>
  );
}

/** Lyra's words are never read for links, nor anyone else's in OpenCode or on another computer. */
const linksFrom = ({ name, app, remote }: { name: string; app: string; remote?: true }) =>
  !remote && app !== "opencode" && <Link to="/" search={{ links: name }} className="flex min-h-[44px] items-center text-accent underline">Links from {name}</Link>;

// Kept while another page is open, so the list is as it was on the way back.
const place: Place = { top: 0, from: null };

/**
 * Chorale: everyone who is singing, and one conversation or profile at a time. Which one is in the address, so the
 * browser's Back closes it. It uses only the addresses that can send, which the read-only look never does.
 */
export function Talking() {
  const { agent, profile, links, june } = route.useSearch();
  const finding = links !== undefined, away = !!agent || finding;
  const navigate = route.useNavigate(), router = useRouter();
  const from = useRouterState({ select: ({ location }) => location.state.from }) ?? "All singers";
  // Where an open conversation puts its stand button.
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const page = usePage(), { settings } = page;
  const { singers, unsent, error } = useTalkingSingers({ on: true, watching: !away });
  // The list isn't asked for while a conversation is open, so the conversation's own word for who is there comes first.
  const nameThere = useNameAt(profile ? undefined : agent);
  const name = nameThere ?? singers?.find(({ address }) => address === agent)?.name ?? "Conversation";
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
    else void navigate({ search: {}, replace: true });
  }
  const talking = !!agent && !profile;
  const session = useConversationAt(talking ? agent : undefined);
  const aloud = useReadAloud({ recipient: talking ? (session ?? agent) : null });
  const [wordsOnly, setWordsOnly] = useWordsOnly(session);
  useEffect(() => {
    if (settings) aloud.stop();
  }, [settings, aloud.stop]);
  const roster = <Roster singers={singers} error={error} place={place}><NotSent people={unsent} heading={heading} />{!(error instanceof Refused && [403, 404].includes(error.status)) && <GoneHome />}{!(error instanceof Refused) && <Usage />}</Roster>;
  return (
    <Page page={page} at={away ? undefined : "singers"} writing={talking} back={away ? { name: from, go: back } : undefined}
      // The profile has the singer's name for its own heading, and a conversation takes focus itself.
      title={profile ? undefined : agent ? name : finding ? "Links" : "Chorale"} heading={talking ? undefined : heading}
      tools={talking ? <span ref={setBar} className="contents" />
        : !away && <Button variant="ghost" className={iconButton} onClick={() => void navigate({ search: { links: "" } })}><LinkIcon className="size-[22px]" /><span className="sr-only">Links</span></Button>}
      settings={<>
        {talking && <Switch checked={wordsOnly} disabled={!session} onChange={setWordsOnly}>Names and words only in this conversation</Switch>}
        <AloudSettings aloud={aloud} open={settings} wordsOnly={talking && wordsOnly} />
      </>}>
      {finding ? <Links from={links} heading={heading} />
        : !agent ? (june ? <ToJune profile={profile}>{roster}</ToJune> : roster)
        : profile ? <div className="min-h-0 flex-1 overflow-y-auto"><Profile key={agent} address={agent} heading={heading}>{linksFrom}</Profile></div>
        : <Talk key={agent} address={agent} bar={bar} keyboard={page.keyboard} aloud={aloud} />}
    </Page>
  );
}
