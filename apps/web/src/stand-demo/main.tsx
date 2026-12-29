// The stand around a plain conversation, for check-stand.js. It is built apart from the app and never served by the phone.
import { StrictMode, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Bubble } from "@/components/ui/bubble";
import { Message, MessageContent } from "@/components/ui/message";
import {
  MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerItem, MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { themes } from "../../../../shared/choir/themes.js";
import { opening } from "../app/preview/fixtures";
import { Speaker, StandButton, StandLedge, StandProvider, Words, rehearsalLink, standArea, standLink, type Left } from "../stand";
import "./demo.css";

type Read = { name: string; draftKey: string | null; left: Left | null; turns: { id?: string; by: string; text: string }[] };
const query = new URLSearchParams(location.search);
const agent = query.get("agent") ?? "t2", alone = query.has("rehearsal");
const theme = query.get("theme") === "Velvet" ? "Velvet" : "Midnight";
for (const [role, color] of Object.entries(themes[theme])) document.documentElement.style.setProperty(`--c-${role}`, color);

/** The phone's way of drawing a message, for the checks: bold words and separate lines, so a passage crosses elements. */
function Drawn({ text }: { text: string }) {
  if (!text.includes("**")) return text;
  return text.split("\n").map((line, i) => (
    <span key={i} className="para block">{line.split("**").map((part, j) => (j % 2 ? <b key={j}>{part}</b> : part))}</span>
  ));
}

function Rehearsal() {
  const viewport = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState("");
  const { data } = useQuery<Read>({
    queryKey: ["demo", agent],
    queryFn: async () => (alone ? { name: "Fern", draftKey: "rehearsal", left: null, turns: opening } : (await fetch("api/agents/" + agent)).json()),
    refetchInterval: alone ? false : 300,
  });
  const link = useMemo(() => (alone ? rehearsalLink(opening) : standLink(agent)), []);
  if (!data) return null;
  return (
    <StandProvider link={link} conversation={data.draftKey} name={data.name} left={data.left} viewport={viewport} draw={({ text }) => <Drawn text={text} />}>
      <div className="fixed inset-0 mx-auto flex max-w-3xl flex-col">
        <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border p-2">
          <h1 className="mr-auto text-lg font-semibold text-accent">{data.name}</h1>
          <StandButton />
        </header>
        <main className="flex min-h-0 flex-1 flex-col">
          <MessageScrollerProvider autoScroll defaultScrollPosition="end">
            <div className={`flex min-h-0 flex-1 flex-col ${standArea}`}>
              <MessageScroller className="h-auto flex-1">
                <MessageScrollerViewport ref={viewport} aria-label={`Conversation with ${data.name}`}>
                  <MessageScrollerContent className="gap-3 p-3">
                    {data.turns.map((turn, i) => (
                      <MessageScrollerItem key={turn.id ?? i} messageId={turn.id ?? String(i)}>
                        <Message align={turn.by === "Cami" ? "end" : "start"} className="text-base">
                          <MessageContent className="gap-0">
                            <Speaker turn={turn.id}>{turn.by}</Speaker>
                            <Bubble variant={turn.by === "Cami" ? "secondary" : "muted"} className="max-w-[92%]">
                              <Words turn={turn.id} className="text-base whitespace-pre-wrap"><Drawn text={turn.text} /></Words>
                            </Bubble>
                          </MessageContent>
                        </Message>
                      </MessageScrollerItem>
                    ))}
                  </MessageScrollerContent>
                </MessageScrollerViewport>
                <MessageScrollerButton size="default" className="inset-s-auto right-3 h-11 min-w-11 translate-x-0" />
              </MessageScroller>
              <form className="relative border-t border-border p-2" onSubmit={(event) => event.preventDefault()}>
                <StandLedge />
                <textarea aria-label="Message" value={draft} onChange={(event) => setDraft(event.target.value)}
                  className="min-h-11 w-full resize-none rounded-lg border border-input bg-card px-3 py-2 text-base" rows={1} />
              </form>
            </div>
          </MessageScrollerProvider>
        </main>
      </div>
    </StandProvider>
  );
}

function Page() {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { networkMode: "always" } } }));
  return <QueryClientProvider client={client}><Rehearsal /></QueryClientProvider>;
}
createRoot(document.getElementById("root")!).render(<StrictMode><Page /></StrictMode>);
