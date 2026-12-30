import { useId, useState, useSyncExternalStore } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { statusOf, unattended } from "../talk/delivery";
import { changeBeside, readBeside } from "../talk/mac";
import { MessageBody } from "../talk/markdown";
import { trackMarginDrafts } from "../../pending-note";

const unsaved = "This browser won’t save your draft, so it goes when you reload or close the page.";

type Note = { author: string; at?: number; text: string };
function notesFrom({ notes }: { notes: Note[] }) {
  if (!Array.isArray(notes)) throw Error("Not a margin");
  return notes;
}

// A half-written note stays in this tab under the phone page's name for it, and outlasts leaving while it is saved.
const halves = new Map<string, string>(), memoryOnly = new Set<string>(), listeners = new Set<() => void>();
trackMarginDrafts(() => memoryOnly.size > 0);
const place = (id: string) => "chorale-margin-draft:" + id;
function half(id: string) {
  if (!halves.has(id)) {
    let saved = null;
    try {
      saved = sessionStorage.getItem(place(id));
    } catch {}
    halves.set(id, saved ?? "");
  }
  return halves.get(id)!;
}
function write(id: string, text: string) {
  halves.set(id, text);
  try {
    if (text) sessionStorage.setItem(place(id), text);
    else sessionStorage.removeItem(place(id));
    memoryOnly.delete(id);
  } catch {
    if (text) memoryOnly.add(id);
    else memoryOnly.delete(id);
  }
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Notes left with a project for whoever sings there next. Nothing is asked for until it is opened, and a note calls nobody. */
export function Margin({ id, onOpenFile }: { id: string; onOpenFile: (path: string) => void }) {
  const client = useQueryClient(), queryKey = ["margin", id], field = useId();
  const [open, setOpen] = useState(false);
  const text = useSyncExternalStore(subscribe, () => half(id));
  const read = useQuery({
    ...unattended, queryKey, enabled: open, gcTime: 0, staleTime: Infinity, refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => notesFrom(await readBeside("margins", { id }, signal)),
  });
  const leave = useMutation({
    ...unattended, mutationKey: queryKey,
    mutationFn: async (text: string) => notesFrom(await changeBeside("margins", { id, text })),
    async onSuccess(notes, sent) {
      if (half(id) === sent) write(id, "");
      // A look asked for before this would put the old notes back.
      await client.cancelQueries({ queryKey });
      // Only while they are on screen. Otherwise opening the margin asks again, and nothing is kept until then.
      if (client.getQueryCache().find({ queryKey })?.isActive()) client.setQueryData(queryKey, notes);
      else await client.invalidateQueries({ queryKey, refetchType: "none" });
    },
  });
  // Counted by project, so leaving and coming back while one is saved can't leave it twice.
  const saving = useIsMutating({ mutationKey: queryKey }) > 0;
  const said =
    saving ? "Saving…"
    : read.isFetching ? "Reading…"
    : leave.error ? (statusOf(leave.error) === 413 ? "That note is too long. Try a shorter one." : "Couldn’t confirm. Read again before retrying.")
    : read.error ? "Couldn’t read these notes."
    : leave.isSuccess ? "Kept with the project. Nobody was called."
    : read.data && !read.data.length ? "No notes yet." : "";
  const warning = memoryOnly.has(id) ? unsaved : "";
  const status = [said, warning].filter(Boolean).join(" ");
  const button = "h-auto min-h-[44px] max-w-full whitespace-normal";
  return (
    <details open={open} onToggle={({ currentTarget }) => setOpen(currentTarget.open)}>
      <summary className="min-h-[48px] cursor-pointer py-2 text-accent">In the margin</summary>
      <div className="flex flex-col gap-3">
        <p>Singers can read these notes when they return. A note doesn’t start work.</p>
        {!!read.data?.length && (
          <ul aria-label="Notes in the margin" className="flex flex-col gap-3">
            {read.data.map((note, i) => (
              <li key={i} className="wrap-anywhere">
                <strong>{note.author}</strong>
                {Number.isFinite(note.at) && <span className="text-sm text-muted-foreground"> · {new Date(note.at!).toLocaleDateString()}</span>}
                <div className="whitespace-pre-wrap"><MessageBody isUser text={note.text} onOpenFile={onOpenFile} /></div>
              </li>
            )).reverse()}
          </ul>
        )}
        <label htmlFor={field}>Leave a note for the next singer</label>
        <textarea id={field} rows={3} value={text} className="w-full rounded-lg border border-input bg-card px-3 py-2" onChange={({ target }) => write(id, target.value)} />
        <div className="flex flex-wrap gap-3">
          <Button focusableWhenDisabled className={button + " aria-disabled:opacity-50"} disabled={saving || !text.trim()} onClick={() => client.isMutating({ mutationKey: queryKey }) || leave.mutate(text)}>Leave a note</Button>
          <Button variant="outline" focusableWhenDisabled className={button + " aria-disabled:opacity-50"} disabled={saving || read.isFetching} onClick={() => {
            leave.reset();
            void read.refetch();
          }}>Read again</Button>
        </div>
        <p role="status" className="empty:hidden">{status}</p>
      </div>
    </details>
  );
}
