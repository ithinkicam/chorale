import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { MessageBody } from "./markdown";

async function readNote(agent: string, path: string, signal: AbortSignal) {
  async function get(fields: Record<string, string>) {
    const url = new URL(import.meta.env.BASE_URL + "api/reader", location.origin);
    url.search = new URLSearchParams(fields).toString();
    const response = await fetch(url, { signal, cache: "no-store" });
    if (!response.ok) throw new Error(response.status === 404 ? "This file isn’t available here." : "Couldn’t open this file.");
    return response.json();
  }
  const found = await get({ agent, path: path.replace(/(?::\d+){1,2}$|#.*$/, "") });
  const note = await get({ id: found.id, document: found.key });
  if (typeof note.text !== "string") throw new Error("Couldn’t read this file.");
  return { title: note.name || note.place, text: note.text, other: found.same === false };
}

export function FileReaderDialog({ agent, path, onClose }: { agent: string; path: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const note = useQuery({
    queryKey: ["reader", agent, path],
    queryFn: ({ signal }) => readNote(agent, path, signal),
    retry: false, gcTime: 0, networkMode: "always", refetchOnWindowFocus: false,
  });
  useEffect(() => {
    const box = ref.current!;
    box.showModal();
    return () => box.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby="file-title" onClose={onClose}
      className="m-auto max-h-[90dvh] w-full max-w-3xl rounded-xl border bg-background text-foreground backdrop:bg-black/60">
      <header className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background p-2">
        <h2 className="min-w-0 flex-1 truncate font-semibold" id="file-title">{note.data?.title || "File"}</h2>
        <Button className="h-auto min-h-11" onClick={() => ref.current?.close()}>Close</Button>
      </header>
      <div className="p-3 break-words">
        {note.isPending && <p role="status">Opening…</p>}
        {note.isError && <p role="alert">This file couldn’t be opened here.</p>}
        {note.data?.other && <p>This is the shelf’s copy. The linked version may differ.</p>}
        {note.data && <MessageBody text={note.data.text} isUser={/\.txt$/i.test(note.data.title)} />}
      </div>
    </dialog>
  );
}
