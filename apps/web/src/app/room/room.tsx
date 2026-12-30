import { useRef, useState } from "react";
import { places } from "../../../../../playroom/places.js";
import { Page, Switch, usePage } from "../page/page";
import { useLooks } from "../preferences/looks";
import { useFreshPicture } from "../page/me/use-me";
import { Conversation } from "./conversation";

/** The choir's group chat, as a page. */
export function Room() {
  const page = usePage(), heading = useRef<HTMLHeadingElement>(null);
  const [writing, setWriting] = useState(false);
  const [looks, setLooks] = useLooks();
  useFreshPicture();
  return (
    <Page page={page} at="room" title={places.room} heading={heading} writing={writing} settings={<Switch checked={looks} onChange={setLooks}>Show expressions in words</Switch>}>
      <Conversation keyboard={page.keyboard} settings={page.settings} writing={writing} onWriting={setWriting} />
    </Page>
  );
}
