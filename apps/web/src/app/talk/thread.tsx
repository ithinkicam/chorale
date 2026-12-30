// The words of a real conversation, the same whether or not the page can send. What goes under them comes from outside.
import { useEffect, type CSSProperties, type ReactNode, type RefObject } from "react";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Message, MessageContent, MessageHeader } from "@/components/ui/message";
import {
  MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerItem, MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { Speaker, standArea, Words } from "../../stand";
import { motion, useHoldForSelection } from "../scrolling";
import type { Read } from "../live-adapter";
import { MessageBody } from "./markdown";

type Props<Turn extends Read["turns"][number]> = {
  talk: Pick<Read, "name" | "transcript"> & { turns: Turn[] };
  trouble: string | null;
  viewport?: RefObject<HTMLDivElement | null>;
  /** Room under the last line for whoever sits there. */
  clear?: CSSProperties;
  /** Lets messages be bookmarked. Needs a `StandProvider` around it. */
  keep?: boolean;
  activity?: ReactNode;
  onOpenFile?: (path: string) => void;
  /** Optional talk-only renderer for turn pictures. */
  renderPictures?: (turn: Turn) => ReactNode;
  /** Optional talk-only actions rendered outside the message bubble so bookmark offsets stay untouched. */
  renderActions?: (turn: Turn, id: string) => ReactNode;
  children: ReactNode;
};

export function Thread<Turn extends Read["turns"][number] = Read["turns"][number]>({
  talk,
  trouble,
  viewport: given,
  clear,
  activity,
  keep = false,
  onOpenFile,
  renderPictures,
  renderActions,
  children,
}: Props<Turn>) {
  const { viewport, holding } = useHoldForSelection(given);
  // What opened this has gone from the page, and the keyboard would otherwise start again from the top.
  useEffect(() => {
    let frame = 0, tries = 60;
    // It stays hidden until it has scrolled to the end, and can't take the keyboard before that.
    const settle = () => {
      if (document.activeElement !== document.body) return;
      viewport.current?.focus({ preventScroll: true });
      if (--tries) frame = requestAnimationFrame(settle);
    };
    settle();
    return () => cancelAnimationFrame(frame);
  }, [viewport]);
  return (
    <MessageScrollerProvider autoScroll={!holding} defaultScrollPosition="end">
      <div className={`flex min-h-0 flex-1 flex-col ${keep ? standArea : ""}`}>
        {trouble && <p role="alert" className="px-3 py-1 text-sm">{trouble}</p>}
        <MessageScroller className="h-auto min-h-[3rem] flex-1">
          <MessageScrollerViewport ref={viewport} aria-label={`Conversation with ${talk.name}`} className={holding ? "[overflow-anchor:none]" : ""}>
            <MessageScrollerContent className={`gap-[12px] px-[15px] py-[10px] ${clear ? "chorale-nook-clearance" : ""}`} style={clear}>
              {!talk.transcript && <p className="text-muted-foreground">The words of this conversation can’t be shown here.</p>}
              {talk.turns.map((turn, i) => {
                const id = turn.id ?? String(i);
                const mine = turn.by === "Cami";
                const stop = "stop" in turn && turn.stop === true;
                return (
                  // Always drawn: Safari guesses the height of a row that isn't, and the words jump as the guess is put right.
                  <MessageScrollerItem key={id} messageId={id} className="[content-visibility:visible]">
                    {stop ? (
                      <div role="status" className="rounded-xl border border-(--c-waiting) bg-card px-3 py-2 text-base break-words text-(--c-waiting)">
                        {turn.text}
                      </div>
                    ) : (
                    <Message align="start" className="terminal-turn text-base">
                      <MessageContent className="gap-0">
                        <MessageHeader className={mine ? "director-label px-0 text-sm" : "singer-label px-0 text-sm"}>{keep ? <Speaker turn={turn.id}>{turn.by}</Speaker> : turn.by}</MessageHeader>
                        <Bubble variant="ghost" align="start" className="w-full max-w-full">
                          {keep
                            ? <Words turn={turn.id} className="text-base break-words whitespace-pre-wrap"><MessageBody text={turn.text} isUser={mine} onOpenFile={onOpenFile} /></Words>
                            : <BubbleContent className="text-base break-words whitespace-pre-wrap"><MessageBody text={turn.text} isUser={mine} onOpenFile={onOpenFile} /></BubbleContent>}
                          {renderPictures
                            ? renderPictures(turn)
                            : !!turn.pictures && <p className="px-3 text-muted-foreground">Pictures are hidden in read-only mode.</p>}
                        </Bubble>
                        {renderActions?.(turn, id)}
                      </MessageContent>
                    </Message>
                    )}
                  </MessageScrollerItem>
                );
              })}
              {activity && <MessageScrollerItem messageId="activity" className="[content-visibility:visible]">
                <Message align="start" className="terminal-turn">
                  <MessageContent className="gap-0">
                    <MessageHeader className="singer-label px-0 text-sm">{talk.name}</MessageHeader>
                    {activity}
                  </MessageContent>
                </Message>
              </MessageScrollerItem>}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton behavior={motion()} size="icon-sm" className="jump-to-end" />
        </MessageScroller>
        {children}
      </div>
    </MessageScrollerProvider>
  );
}
