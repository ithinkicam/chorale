// The notes in the Green Room. They are held only while the room is open, and never written to this device.
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { validNote, validReaction } from "../../../../../mobile/room/note.js";
import { Refused, useSteady } from "../live-adapter";
import { unattended } from "../talk/delivery";
import { readRoom } from "../talk/mac";
import { spot } from "./spot";

export type Author = { name: string; app: string | null; verified: boolean; cami?: true; face?: string | null; key: string };
export type Reaction = { mark: string; says: string; label: string; at: number; author: Author };
export type Note = {
  id: string; at: number; text: string; to: string | null; project: string | null; links: string[]; author: Author;
  expression?: string; answering?: { id: string | null; name: string | null }; reactions: Reaction[];
};
type Page = { notes: Note[]; more: boolean };

export const hall = ["room"];

/** Checked before it is shown. A reaction this page doesn't know is left out, so it never closes the room. */
export function noteFrom(value: unknown): Note {
  if (!validNote(value)) throw Error("Not a note");
  const note = value as Note;
  return { ...note, reactions: Array.isArray(note.reactions) ? note.reactions.filter(validReaction) : [] };
}
export function pageFrom(value: unknown): Page {
  const { notes, more } = value as Page;
  if (!Array.isArray(notes)) throw Error("Not a page of notes");
  return { notes: notes.map(noteFrom), more: more === true };
}

const heldIn = (client: QueryClient) => client.getQueryData<Page>(hall);

/** The Mac said no, rather than being out of reach or starting again. */
const refused = (error: unknown) => error instanceof Refused && (error.status === 403 || error.status === 404);

/** A look, after which a refusal leaves nothing held that a later trouble could show again. */
async function lookOrForget(client: QueryClient, signal: AbortSignal) {
  try {
    return await look(client, signal);
  } catch (error) {
    if (refused(error)) client.getQueryCache().find({ queryKey: hall })?.setState({ data: undefined, dataUpdatedAt: 0 });
    throw error;
  }
}

/**
 * One look at the newest notes, joined to the older ones already held. More than a page can arrive between looks, so it
 * reads back to what is held, or to the note she was reading when she left.
 */
async function look(client: QueryClient, signal: AbortSignal): Promise<Page> {
  const known = heldIn(client)?.notes.at(-1)?.id ?? spot.now?.id;
  let page = pageFrom(await readRoom(undefined, signal));
  let { notes } = page;
  const short = () => !!known && page.more && !!notes[0] && notes[0].id > known;
  for (let i = 0; i < 20 && short(); i++) {
    page = pageFrom(await readRoom(notes[0]!.id, signal));
    notes = [...page.notes, ...notes];
  }
  // Taken now, as earlier notes may have come while this was asking.
  const held = heldIn(client), oldest = notes[0]?.id;
  const older = held && oldest && !short() ? held.notes.filter(({ id }) => id < oldest) : [];
  return { notes: [...older, ...notes], more: older.length ? held!.more : page.more };
}

/** Changes what is held, if anything still is. A look asked for before the change would undo it, so it is dropped. */
export async function amend(client: QueryClient, change: (notes: Note[]) => Note[]) {
  await client.cancelQueries({ queryKey: hall });
  client.setQueryData<Page>(hall, (was) => was && { ...was, notes: change(was.notes) });
}

/** The room asks again now, which also clears it at once if access has gone. */
export const askAgain = (client: QueryClient) => void client.invalidateQueries({ queryKey: hall });

export function useHall() {
  const client = useQueryClient();
  const query = useQuery({
    ...unattended, gcTime: 0, staleTime: 0, refetchInterval: 4000, queryKey: hall,
    queryFn: ({ client, signal }) => lookOrForget(client, signal),
  });
  const { data, error } = useSteady(query);
  const earlier = useMutation({
    ...unattended,
    mutationFn: async (before: string) => pageFrom(await readRoom(before, AbortSignal.timeout(10000))),
    onSuccess: (page) =>
      client.setQueryData<Page>(hall, (was) => was && { more: page.more, notes: [...page.notes.filter(({ id }) => id < was.notes[0]!.id), ...was.notes] }),
    onError: () => askAgain(client),
  });
  // A refusal takes the notes away. A dropped connection leaves them, and says so.
  const kept = refused(error) ? undefined : data;
  // Read so the times under the notes are drawn again after every look.
  return { notes: kept?.notes, more: kept?.more ?? false, error, earlier, asked: query.dataUpdatedAt };
}

export function trouble(error: Error, holding: boolean) {
  if (error instanceof Refused && error.status === 403) return "This device isn’t allowed in the Green Room.";
  if (error instanceof Refused && error.status === 404) return "The Green Room is switched off here on the Mac. The phone page still has it.";
  return "Can’t reach the Green Room." + (holding ? " Notes shown may be out of date." : "");
}
