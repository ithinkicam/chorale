import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDownIcon } from "lucide-react";
import { validReaction } from "../../../../../mobile/room/note.js";
import { Button } from "@/components/ui/button";
import {
  MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerProvider, MessageScrollerViewport,
  useMessageScroller, useMessageScrollerScrollable,
} from "@/components/ui/message-scroller";
import { useTalkingSingers } from "../live-adapter";
import { motion, useHoldForSelection } from "../scrolling";
import { statusOf, unattended } from "../talk/delivery";
import { changeRoom } from "../talk/mac";
import { Cast } from "./cast";
import { amend, askAgain, trouble, useHall, type Note, type Reaction } from "./hall";
import { OneNote } from "./notes";
import { herMark, markLabel, Picker } from "./reactions";
import { atEnd, noteIn, useSpot } from "./spot";
import { Write } from "./write";
import { answer, reopen, say, useWriting } from "./writing";

/** A wheel that moves nothing makes the scroller stop following the end. */
const letGo = (el: HTMLElement | null) => void el?.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));

const notSaved: Record<number, string> = {
  403: "Access refused (403). Your reaction wasn’t saved.",
  404: "That note is gone, so your reaction wasn’t saved.",
};

/** One at a time, so the last mark she picks is the one that stays. */
function useReact() {
  const client = useQueryClient();
  return useMutation({
    ...unattended,
    mutationFn: async ({ note, mark }: { note: Note; mark: string | null }) => {
      say("Saving your reaction…");
      const { reactions } = (await changeRoom("/react", { id: note.id, mark })) as { reactions: Reaction[] };
      if (!Array.isArray(reactions)) throw Error("Not reactions");
      return reactions.filter(validReaction);
    },
    async onSuccess(reactions, { note, mark }) {
      const was = herMark(note);
      say(mark ? `Reaction saved: ${markLabel(mark)}.` : `Reaction removed${was ? ": " + markLabel(was) : ""}.`);
      await amend(client, (notes) => notes.map((one) => (one.id === note.id ? { ...one, reactions } : one)));
    },
    onError(error) {
      say(notSaved[statusOf(error)] ?? "Couldn’t confirm your reaction was saved. If it was, it will show under the note.");
      askAgain(client);
    },
  });
}

function Latest({ newest, onPress }: { newest?: string; onPress: () => void }) {
  const { end: below } = useMessageScrollerScrollable();
  const seen = useRef(newest);
  if (!below) seen.current = newest;
  return (
    <MessageScrollerButton behavior={motion()} size="default" className="h-11 min-w-11" onClick={onPress}>
      <ArrowDownIcon />{below && newest !== seen.current ? "New note" : "Latest"}
    </MessageScrollerButton>
  );
}

type Props = { keyboard: boolean; settings: boolean; writing: boolean; onWriting: (writing: boolean) => void };

/** The notes, newest at the end, with who is here above them and the box below. Reading, posting and reacting wake nobody. */
export function Conversation(props: Props) {
  const [picking, setPicking] = useState<string | null>(null);
  const { viewport, holding } = useHoldForSelection();
  return (
    <MessageScrollerProvider autoScroll={!holding && !picking} defaultScrollPosition="end">
      <Open {...{ ...props, picking, setPicking, viewport, holding }} />
    </MessageScrollerProvider>
  );
}

type Opened = Props & { picking: string | null; setPicking: Dispatch<SetStateAction<string | null>> } & ReturnType<typeof useHoldForSelection>;

function Open({ keyboard, settings, writing, onWriting, picking, setPicking, viewport, holding }: Opened) {
  const { notes, more, error, earlier } = useHall();
  const { singers, error: lost } = useTalkingSingers({ on: true, watching: true });
  const { scrollToEnd, scrollToMessage } = useMessageScroller();
  const react = useReact();
  const { replyTo } = useWriting();
  const box = useRef<HTMLTextAreaElement>(null);
  const small = writing && keyboard;
  useEffect(reopen, []);
  useSpot(viewport, !!notes);
  const settled = useCallback(() => !!viewport.current && atEnd(viewport.current), [viewport]);

  // Following the end would push the first choices off the top, so opening them lets go of it.
  useEffect(() => {
    if (!picking) return;
    letGo(viewport.current);
    noteIn(viewport.current, picking)?.querySelector("[data-slot=picker]")?.scrollIntoView({ block: "nearest" });
  }, [picking, viewport]);

  function go(id: string) {
    scrollToMessage(id, { align: "center", behavior: "auto" });
    noteIn(viewport.current, id)?.focus({ preventScroll: true });
  }
  // The keyboard and a growing box take room from the notes, and the one she is answering stays in sight.
  const answering = writing ? replyTo?.id : undefined;
  useEffect(() => {
    const el = viewport.current;
    if (!answering || !el) return;
    letGo(el);
    const watch = new ResizeObserver(() => noteIn(el, answering)?.scrollIntoView({ block: "nearest" }));
    watch.observe(el);
    return () => watch.disconnect();
  }, [answering, viewport]);
  function reply(note: Note) {
    answer(note);
    box.current?.focus({ preventScroll: true });
  }
  function pick(note: Note, mark: string | null) {
    if (react.isPending) return;
    react.mutate({ note, mark }, {
      onSuccess() {
        // Only if she is still at the choices, or their closing would drop her at the top of the page.
        const at = document.activeElement, el = noteIn(viewport.current, note.id);
        const there = at === document.body || !!el?.querySelector("[data-slot=picker]")?.contains(at);
        setPicking((now) => (now === note.id ? null : now));
        if (there) el?.querySelector<HTMLElement>("[data-slot=react]")?.focus();
      },
    });
  }

  if (!notes) return (
    <div role="region" aria-label="Green Room notes" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto p-3">
      {error ? <p role="alert">{trouble(error, false)}</p> : <p>Opening the Green Room…</p>}
    </div>
  );
  const here = (id: string) => notes.some((note) => note.id === id);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!small && <Cast singers={singers} away={!!lost} settled={settled} crowded={settings} />}
      <p role="alert" className="px-3 py-1 text-sm empty:hidden">{error && trouble(error, !!notes.length)}</p>
      <MessageScroller className="h-auto min-h-[2rem] flex-1">
        <MessageScrollerViewport ref={viewport} aria-label="Green Room notes" className={holding ? "[overflow-anchor:none]" : ""}>
          {/* Outside the content, whose first child is how the scroller knows that older notes came in above. */}
          {(more || earlier.isError) && (
            <div className="px-3 pt-3">
              {more && <Button variant="outline" className="h-auto min-h-[46px] w-full text-accent" disabled={earlier.isPending} focusableWhenDisabled onClick={() => earlier.mutate(notes[0]!.id)}>Earlier notes</Button>}
              {earlier.isError && <p role="alert" className="text-sm">Earlier notes didn’t load. Try again.</p>}
            </div>
          )}
          <MessageScrollerContent className="gap-3 p-3">
            {!notes.length && !error && <p className="py-6 text-muted-foreground">Quiet in here. The next note will turn up when someone has one.</p>}
            {notes.map((note, i) => (
              <OneNote key={note.id} note={note} previous={notes[i - 1]} picking={picking === note.id} here={here} onGo={go} onAnswer={() => reply(note)}
                onPick={() => {
                  // Leaving the box brings back the space it took, so there is room to choose.
                  box.current?.blur();
                  setPicking(picking === note.id ? null : note.id);
                }}>
                {picking === note.id && <Picker note={note} onPick={(mark) => pick(note, mark)} />}
              </OneNote>
            ))}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        {/* It would cover the few words left in sight. */}
        {!picking && !small && <Latest newest={notes.at(-1)?.id} onPress={() => viewport.current?.focus({ preventScroll: true })} />}
      </MessageScroller>
      <Write box={box} crowded={settings} onFocus={onWriting} onPosted={() => {
        scrollToEnd({ behavior: "auto" });
        if (!box.current?.value && document.activeElement !== box.current) viewport.current?.focus({ preventScroll: true });
      }} />
    </div>
  );
}
