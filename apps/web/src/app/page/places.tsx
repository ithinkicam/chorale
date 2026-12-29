import { Link } from "@tanstack/react-router";
import { FolderIcon, GemIcon, MessageSquareTextIcon, Music2Icon } from "lucide-react";
import { places } from "../../../../../playroom/places.js";
import { Leaving, phonePage } from "./leaving";

const rooms = [
  { id: "singers", name: "Singers", to: "/", Icon: Music2Icon },
  { id: "room", name: places.room, to: "/room", Icon: MessageSquareTextIcon },
  { id: "projects", name: "Projects", to: "/projects", Icon: FolderIcon },
] as const;
export type PlaceId = (typeof rooms)[number]["id"];

// Very large words need the room more.
const drawing = "size-[20px] @max-[14rem]:hidden";
const item = "flex min-h-[48px] flex-1 basis-[4.5rem] flex-col items-center justify-center gap-[2px] px-[4px] py-[6px] text-center text-xs leading-tight wrap-normal";
const door = `${item} text-muted-foreground hover:bg-card`;

/** The bar at the bottom. The Playroom is still a page of its own, so its door leaves this one. */
export function Places({ at }: { at: PlaceId }) {
  return (
    <nav aria-label="Main" className="flex shrink-0 flex-wrap border-t border-border">
      {rooms.map(({ id, name, to, Icon }) => id === at
        ? <span key={id} aria-current="page" className={`${item} font-semibold text-accent`}><Icon aria-hidden="true" className={drawing} />{name}</span>
        : <Link key={id} to={to} className={door}><Icon aria-hidden="true" className={drawing} />{name}</Link>)}
      <Leaving to={"the " + places.previews} href={phonePage + "previews/"} className={door}><GemIcon aria-hidden="true" className={drawing} />{places.previews}</Leaving>
    </nav>
  );
}
