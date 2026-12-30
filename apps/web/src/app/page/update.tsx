import { edits } from "./me/edits";
import { useIsMutating, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { readBeside } from "../talk/mac";
import { pendingMarginDraft, pendingPassingThoughts, pendingRoomNote } from "../../pending-note";
import { unsent } from "../talk/talk";
import { liveAvailable } from "../live-adapter";

const opened = typeof document === "undefined" ? "" : document.querySelector<HTMLMetaElement>('meta[name="chorale-version"]')?.content;

export function useUpdate(settings: boolean) {
  const { data, refetch } = useQuery({
    queryKey: ["app-version"],
    queryFn: ({ signal }) => readBeside("version", {}, signal),
    enabled: liveAvailable && !!opened,
    initialData: opened,
    staleTime: 60_000,
    refetchInterval: 120_000,
    retry: false,
  });
  useEffect(() => {
    if (settings && liveAvailable && opened) void refetch();
  }, [settings, refetch]);
  return typeof data === "string" && /^[a-f0-9]{16}$/.test(data) && data !== opened;
}

export function Reload() {
  const client = useQueryClient();
  const busy = useIsMutating() > 0;
  const [notice, setNotice] = useState("");
  function reload() {
    const { sending, photos, memoryOnly } = unsent();
    const note = pendingRoomNote();
    if (!edits().kept) return setNotice("Your profile edits couldn’t be saved. Copy or discard them before reloading.");
    if (memoryOnly || note.memoryOnly || pendingPassingThoughts() || pendingMarginDraft())
      return setNotice("A draft or thought couldn’t be saved. Copy it and clear it before reloading.");
    if (sending || note.sending || client.isMutating()) return setNotice("Wait for the changes to finish, then try again.");
    if (photos) return setNotice("Send or remove your attached photos before reloading.");
    location.reload();
  }
  return <>
    <Button variant="outline" className="h-auto min-h-[44px] whitespace-normal" disabled={busy} onClick={reload}>New version · Reload</Button>
    {notice && <p role="status">{notice}</p>}
  </>;
}
