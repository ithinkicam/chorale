import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { Message, MessageContent, MessageHeader } from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { faceSvg } from "../../../../../../shared/choir/faces.js";
import { themes } from "../../../../../../shared/choir/themes.js";
import { NookFigure, useNook, type DeliveryEvent, type NookPlacement } from "./index";

const DEFAULT_FACE = "api/faces/251100-claude-working-603995.svg";

function resolveLabFace(face: string): string | null {
  const id = face.match(/^api\/faces\/(.+)\.svg$/)?.[1];
  const svg = id ? faceSvg(id) : null;
  return svg ? `data:image/svg+xml,${encodeURIComponent(svg)}` : null;
}

const MESSAGES = Array.from({ length: 10 }, (_, i) => ({
  id: String(i + 1),
  by: i % 2 === 0 ? "Cami" : "Fern",
  text:
    i === 9
      ? "Last line of the rehearsal, long enough to wrap cleanly beside or above the seated singer."
      : `Rehearsal note ${i + 1}: checking spacing, clearance, and the lantern song cues.`,
}));

declare global {
  interface Window {
    nookHarness?: {
      deliver: (event: DeliveryEvent | null) => void;
      setWordsOnly: (on: boolean) => void;
      setPortrait: (portrait: string | null) => void;
      setPlacement: (placement: NookPlacement) => void;
      setEnabled: (on: boolean) => void;
      setDraft: (value: string) => void;
      scrollToTop: () => void;
      scrollToEnd: () => void;
      state: () => { seated: boolean; looking: boolean; seatedEvents: boolean[]; clearancePx: number; ledgeBorderPx: number };
    };
  }
}

function Harness() {
  const [portrait, setPortrait] = useState<string | null>(DEFAULT_FACE);
  const [wordsOnly, setWordsOnly] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [placement, setPlacement] = useState<NookPlacement>("compose");
  const [delivery, setDelivery] = useState<DeliveryEvent | null>(null);
  const [draft, setDraft] = useState("");
  const [seatedEvents, setSeatedEvents] = useState<boolean[]>([]);
  const threadRef = useRef<HTMLDivElement>(null);
  const composeRef = useRef<HTMLFormElement>(null);
  const fallbackPortraitRef = useRef<HTMLImageElement>(null);

  const onSeatedChange = useCallback((next: boolean) => {
    setSeatedEvents((prev) => [...prev, next]);
  }, []);

  const nook = useNook({
    portrait,
    resolvePortrait: resolveLabFace,
    threadRef,
    composeRef,
    fallbackPortraitRef,
    delivery,
    wordsOnly,
    enabled,
    placement,
    onSeatedChange,
  });

  useEffect(() => {
    for (const [role, color] of Object.entries(themes.Midnight)) {
      document.documentElement.style.setProperty(`--c-${role}`, color);
    }
  }, []);

  const stateRef = useRef({ seated: nook.seated, looking: nook.looking, seatedEvents, clearancePx: nook.clearancePx, ledgeBorderPx: nook.ledgeBorderPx });
  stateRef.current = { seated: nook.seated, looking: nook.looking, seatedEvents, clearancePx: nook.clearancePx, ledgeBorderPx: nook.ledgeBorderPx };

  useEffect(() => {
    window.nookHarness = {
      deliver: setDelivery,
      setWordsOnly,
      setPortrait,
      setPlacement,
      setEnabled,
      setDraft,
      scrollToTop: () => {
        if (!threadRef.current) return;
        threadRef.current.dispatchEvent(new WheelEvent("wheel", { deltaY: -200, bubbles: true }));
        threadRef.current.scrollTop = 0;
      },
      scrollToEnd: () => {
        if (threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight;
      },
      state: () => stateRef.current,
    };
    return () => {
      delete window.nookHarness;
    };
  }, []);

  const fallbackSrc = portrait ? resolveLabFace(portrait) : null;

  return (
    <div className="fixed inset-0 flex flex-col bg-background text-foreground">
      <header className="flex shrink-0 items-center gap-2 border-b border-border p-2">
        {!nook.seated && !wordsOnly && fallbackSrc && (
          <img ref={fallbackPortraitRef} alt="" data-slot="fallback-portrait" className="pixel shrink-0" src={fallbackSrc} width={36} height={36} />
        )}
        <h1 className="mr-auto text-base font-semibold">Fern</h1>
        <Button type="button" variant="outline" className="h-11" onClick={() => setWordsOnly((v) => !v)}>
          {wordsOnly ? "Show portraits" : "Words only"}
        </Button>
      </header>
      <MessageScrollerProvider autoScroll defaultScrollPosition="end">
        <div className="flex min-h-0 flex-1 flex-col">
          <MessageScroller className="h-auto flex-1">
            <MessageScrollerViewport ref={threadRef} aria-label="Conversation with Fern">
              <MessageScrollerContent
                className={nook.seated ? "chorale-nook-clearance gap-3 p-3" : "gap-3 p-3"}
                style={nook.style}
              >
                {MESSAGES.map((line) => {
                  const mine = line.by === "Cami";
                  return (
                    <MessageScrollerItem key={line.id} messageId={line.id}>
                      <Message align={mine ? "end" : "start"} className="text-base">
                        <MessageContent className="gap-0">
                          <MessageHeader className="px-0 text-sm">{line.by}</MessageHeader>
                          <Bubble variant={mine ? "secondary" : "muted"} align={mine ? "end" : "start"} className="max-w-[92%]">
                            <BubbleContent className="text-base">{line.text}</BubbleContent>
                          </Bubble>
                        </MessageContent>
                      </Message>
                    </MessageScrollerItem>
                  );
                })}
              </MessageScrollerContent>
            </MessageScrollerViewport>
          </MessageScroller>
          <div
            className={
              nook.seated && placement === "footer"
                ? "chorale-nook-root chorale-nook-footer border-t border-border"
                : nook.seated && placement === "compose"
                  ? "border-t border-transparent"
                  : "border-t border-border"
            }
            style={nook.seated && placement === "footer" ? nook.style : undefined}
          >
            {placement === "footer" && <NookFigure nook={nook} />}
            <form
              ref={composeRef}
              onSubmit={(e) => {
                e.preventDefault();
                setDelivery({ id: `manual-${Date.now()}`, kind: "confirmed" });
              }}
              className={
                nook.seated && placement === "compose"
                  ? "chorale-nook-root flex flex-wrap items-end gap-2 px-2 pb-2 pt-0"
                  : "flex flex-wrap items-end gap-2 p-2"
              }
              style={nook.seated && placement === "compose" ? nook.style : undefined}
            >
              {placement === "compose" && <NookFigure nook={nook} />}
              <textarea
                aria-label="Message to Fern"
                rows={1}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  nook.settle();
                }}
                style={nook.seated && placement === "compose" ? { minHeight: nook.metrics.feet + 40 } : undefined}
                className={
                  nook.seated && placement === "compose"
                    ? "chorale-nook-ledge field-sizing-content max-h-32 min-h-11 min-w-0 flex-1 basis-36 resize-none rounded-lg border border-input bg-card px-3 py-2 text-base"
                    : "field-sizing-content max-h-32 min-h-11 min-w-0 flex-1 basis-36 resize-none rounded-lg border border-input bg-card px-3 py-2 text-base"
                }
              />
              <Button type="submit" className="h-11">Send</Button>
            </form>
          </div>
        </div>
      </MessageScrollerProvider>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Harness />);
