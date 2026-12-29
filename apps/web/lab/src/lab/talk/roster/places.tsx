import { useState, type MouseEvent } from "react";
import { FolderIcon, GemIcon, MessageSquareTextIcon, Music2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { places } from "../../../../../../../playroom/places.js";
import { Sheet } from "../../../stand/sheet";
import { unsent } from "../talk";

// The phone page is one step up from here, and these are its own addresses.
const phone = new URL("..", new URL(import.meta.env.BASE_URL, location.origin)).pathname;
const doors = [
  { name: places.room, the: "the " + places.room, href: phone + "?view=room", Icon: MessageSquareTextIcon },
  { name: "Projects", the: "Projects", href: phone + "?view=projects", Icon: FolderIcon },
  { name: places.previews, the: "the " + places.previews, href: phone + "previews/", Icon: GemIcon },
];
type Door = (typeof doors)[number];
// Very large words need the room more.
const drawing = "size-[20px] @max-[14rem]:hidden";
const item = "flex min-h-[48px] flex-1 basis-[4.5rem] flex-col items-center justify-center gap-[2px] px-[4px] py-[6px] text-center text-xs leading-tight wrap-normal";

/** The bar at the bottom. These doors leave this page, and photos not yet sent are only on this page, so it asks first. */
export function Places() {
  const [asking, setAsking] = useState<Door | null>(null);
  const { sending, photos } = asking ? unsent() : { sending: false, photos: 0 };
  function leave(event: MouseEvent, door: Door) {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    const now = unsent();
    if (!now.sending && !now.photos) return;
    event.preventDefault();
    setAsking(door);
  }
  return (
    <>
      <nav aria-label="Main" className="flex shrink-0 flex-wrap border-t border-border">
        <span aria-current="page" className={`${item} font-semibold text-accent`}><Music2Icon aria-hidden="true" className={drawing} />Singers</span>
        {doors.map((door) => (
          <a key={door.href} href={door.href} className={`${item} text-muted-foreground hover:bg-card`} onClick={(event) => leave(event, door)}>
            <door.Icon aria-hidden="true" className={drawing} />{door.name}
          </a>
        ))}
      </nav>
      {asking && (
        <Sheet title={sending ? "A message is still on its way" : photos === 1 ? "Leave the photo behind?" : "Leave the photos behind?"} said="" onClose={() => setAsking(null)}>
          <div className="flex flex-col gap-3 p-4">
            <p>{sending ? "Try again in a moment." : `Opening ${asking.the} clears ${photos === 1 ? "the photo" : `the ${photos} photos`} you haven’t sent. Your words are kept.`}</p>
            <Button className="h-auto min-h-[44px] whitespace-normal" onClick={() => setAsking(null)}>Stay here</Button>
            {!sending && <Button variant="outline" className="h-auto min-h-[44px] whitespace-normal" onClick={() => location.assign(asking.href)}>Clear {photos === 1 ? "it" : "them"} and open {asking.the}</Button>}
          </div>
        </Sheet>
      )}
    </>
  );
}
