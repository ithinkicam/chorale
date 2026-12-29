import { useRef, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Copy } from "../../copy";
import { statusOf, unattended } from "../delivery";
import { callBack, TurnedDown } from "../mac";
import type { Gone } from "./find";

/** Names every call on its way, so nothing asks for the list again underneath one. */
export const calls = ["call-back"];
const button = "h-auto min-h-[44px] max-w-full self-start whitespace-normal";

/**
 * What can be done about someone who isn't running: call them back, or copy the command for the Mac. Calling takes one
 * press and then the button goes, so an answer that was lost is looked at again and never repeated. The words that take
 * its place get the focus it had.
 */
export function WayBack({ call, command, again, onRefused, children }: { call?: Gone; command?: string; again: string; onRefused?: () => void; children: ReactNode }) {
  const pressed = useRef(false), words = useRef<HTMLParagraphElement>(null);
  const calling = useMutation({
    ...unattended, mutationKey: calls, mutationFn: ({ id }: Gone) => callBack(id),
    onError: (error) => void (statusOf(error) === 403 && onRefused?.()),
  });
  const { error } = calling;
  const said =
    calling.isPending ? `Calling ${call?.name} back…`
    : calling.isSuccess ? `${call?.name} is on the way back. Press “${again}” in a moment.`
    // A browser may repeat a call whose answer was lost, and the repeat is turned down, so this never says it failed.
    : error instanceof TurnedDown ? `${call?.name}: ${error.why} Press “${again}” to look again.`
    : statusOf(error) === 403 ? `The Mac refused that call. Press “${again}” to look again.`
    : error ? `Not confirmed. Press “${again}” to look again before calling.`
    : children;
  return (
    <>
      <p ref={words} tabIndex={-1} role="status" className="outline-none empty:hidden">{said}</p>
      {call && calling.isIdle && (
        <Button className={button} onClick={() => {
          if (pressed.current) return;
          pressed.current = true;
          calling.mutate(call);
          words.current?.focus();
        }}>Call {call.name} back</Button>
      )}
      {command && <>
        <code className="text-sm wrap-anywhere whitespace-pre-wrap">{command}</code>
        <Copy words={command}>Copy the command</Copy>
      </>}
    </>
  );
}
