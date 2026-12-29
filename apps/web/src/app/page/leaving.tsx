import { useState, type MouseEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Sheet } from "../../stand/sheet";
import { unsent } from "../talk/talk";

/** Where the phone page is, one step up from here. */
export const phonePage = new URL("..", new URL(import.meta.env.BASE_URL, location.origin)).pathname;

/** A link out of this page. Photos not yet sent are only on this page, so it asks before they would be lost. */
export function Leaving({ to, href, className, children }: { to: string; href: string; className?: string; children: ReactNode }) {
  const [asking, setAsking] = useState(false);
  const { sending, photos } = asking ? unsent() : { sending: false, photos: 0 };
  const stay = () => setAsking(false);
  function leave(event: MouseEvent) {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    const now = unsent();
    if (!now.sending && !now.photos) return;
    event.preventDefault();
    setAsking(true);
  }
  return (
    <>
      <a href={href} className={className} onClick={leave}>{children}</a>
      {asking && (
        <Sheet title={sending ? "A message is still on its way" : photos === 1 ? "Leave the photo behind?" : "Leave the photos behind?"} said="" onClose={stay} className="text-left font-normal">
          <div className="flex flex-col gap-3 p-4">
            <p>{sending ? "Try again in a moment." : `Opening ${to} clears ${photos === 1 ? "the photo" : `the ${photos} photos`} you haven’t sent. Your words are kept.`}</p>
            <Button className="h-auto min-h-[44px] whitespace-normal" onClick={stay}>Stay here</Button>
            {!sending && <Button variant="outline" className="h-auto min-h-[44px] whitespace-normal" onClick={() => location.assign(href)}>Clear {photos === 1 ? "it" : "them"} and open {to}</Button>}
          </div>
        </Sheet>
      )}
    </>
  );
}
