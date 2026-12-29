import type { FormEvent, PointerEvent, RefObject } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUpIcon } from "lucide-react";
import { roomCountFrom, roomLeft, roomLength, roomMaxText } from "../../../../../mobile/room/note.js";
import { Button } from "@/components/ui/button";
import { unattended } from "../talk/delivery";
import { cancelAnswer, postNote, useWriting, write } from "./writing";

type Props = { box: RefObject<HTMLTextAreaElement | null>; onFocus: (focused: boolean) => void; onPosted: () => void; crowded: boolean };

/** For a button's press. The box keeps the keyboard until it lands, or the page would move from under the finger. */
export const stay = (event: PointerEvent) => document.activeElement instanceof HTMLTextAreaElement && event.preventDefault();

/** The box for a note to everyone. Nobody is woken by it. */
export function Write({ box, onFocus, onPosted, crowded }: Props) {
  const { text, replyTo, sending, said } = useWriting();
  const client = useQueryClient();
  const post = useMutation({ ...unattended, mutationFn: () => postNote(client) });
  const long = roomLength(text.trim()), ready = !sending && !!text.trim() && long <= roomMaxText;
  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!ready) return;
    box.current?.blur();
    post.mutate(undefined, { onSuccess: (posted) => posted && onPosted() });
  }
  return (
    <form onSubmit={submit} className={`flex flex-col gap-1 border-t border-border p-[8px] ${crowded ? "overflow-y-auto *:shrink-0" : "min-h-0"}`}>
      {/* With the keyboard up there may not be height for all of this, so it scrolls and the box stays in reach. */}
      <div className="flex min-h-0 flex-col gap-1 overflow-y-auto *:shrink-0">
        <p role="status" className="px-1 text-sm text-muted-foreground empty:hidden">{said}</p>
        {replyTo && (
          <div className="flex items-center gap-[4px] text-sm text-muted-foreground">
            <span className="min-w-0 flex-1 px-[4px] leading-tight wrap-anywhere">Answering {replyTo.name}</span>
            <Button variant="outline" className="h-auto min-h-[44px] text-accent" aria-label={`Cancel answering ${replyTo.name}`} onPointerDown={stay}
              onClick={() => {
                cancelAnswer();
                box.current?.focus({ preventScroll: true });
              }}>Cancel</Button>
          </div>
        )}
        {long >= roomCountFrom && (
          <p className={`px-1 text-sm ${long > roomMaxText ? "text-(--c-waiting)" : "text-muted-foreground"}`}>
            {long <= roomMaxText ? `${roomMaxText - long} characters left` : `${long - roomMaxText} characters over`}
          </p>
        )}
      </div>
      {/* Spoken at a few points only, rather than at every letter. */}
      <p role="status" data-slot="left" className="sr-only">{roomLeft(long)}</p>
      <div className="flex shrink-0 items-end gap-[8px]">
        <textarea ref={box} aria-label="Note for the Green Room" placeholder="A note…" enterKeyHint="send" rows={1} value={text}
          onFocus={() => onFocus(true)} onBlur={() => onFocus(false)} onChange={(event) => write(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && submit(event)}
          className={`field-sizing-content ${crowded ? "max-h-[3rem]" : "max-h-[min(6rem,30cqh)]"} min-h-[44px] min-w-0 flex-1 resize-none rounded-lg border border-input bg-card px-[12px] py-2 text-base`} />
        <Button type="submit" aria-label="Post note" focusableWhenDisabled disabled={!ready} onPointerDown={stay}
          className="h-auto min-h-[44px] min-w-[44px] px-[10px] aria-disabled:opacity-50"><ArrowUpIcon className="size-[22px]" /></Button>
      </div>
    </form>
  );
}
