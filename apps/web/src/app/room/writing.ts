// Cami's unsent note, by the phone page's rules and under its name on this device, so the two pages share it. It lives
// outside React: leaving the room while a note is on its way and coming back can't post it a second time.
import { trackRoomNote } from "../../pending-note";
import { useSyncExternalStore } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { isCamiAuthor, loadRoomDraft, newClientId, oneLine, roomDraftKey, roomLength, roomMaxText, saveRoomDraft } from "../../../../../mobile/room/note.js";
import { statusOf } from "../talk/delivery";
import { changeRoom, readRoom } from "../talk/mac";
import { amend, askAgain, noteFrom, pageFrom, type Note } from "./hall";

type Lost = { text: string; replyToId: string | null; at: number; clientId: string | null };
type State = { text: string; replyTo: { id: string; name: string } | null; clientId: string | null; lostPost: Lost | null; sending: boolean; said: string };

let state: State = { ...loadRoomDraft(), sending: false, said: "" };
// Whether this device has the note. If it wouldn't keep the words, they are only here.
let kept = true;
trackRoomNote(() => ({ sending: state.sending, memoryOnly: !kept && !!state.text }));
const listeners = new Set<() => void>();
/** The phone page or another tab may have changed the note, so what the device has comes first. */
function catchUp() {
  if (kept) state = { ...state, ...loadRoomDraft() };
}
function set(next: Partial<State>, keep = true) {
  catchUp();
  state = { ...state, ...next };
  if (keep) kept = saveRoomDraft(state.text, state.replyTo, state.clientId, state.lostPost);
  listeners.forEach((listener) => listener());
}
const follow = ({ key }: StorageEvent) => (key === null || key === roomDraftKey) && set({}, false);
function subscribe(listener: () => void) {
  if (!listeners.size) addEventListener("storage", follow);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) removeEventListener("storage", follow);
  };
}
/** Changes made elsewhere while the room was closed weren't heard, so they are taken up on opening. */
export const reopen = () => set({}, false);

export const useWriting = () => useSyncExternalStore(subscribe, () => state, () => state);
export const say = (said: string) => set({ said }, false);
export const write = (text: string) => text !== state.text && set({ text, clientId: null, said: "" });
export function answer(note: Note) {
  if (state.replyTo?.id !== note.id) set({ replyTo: { id: note.id, name: note.author.name }, clientId: null, said: "" });
}
export const cancelAnswer = () => set({ replyTo: null, clientId: null, said: "" });

/** Whether a note whose answer was lost is in the room after all, however many came after it. */
async function arrived(lost: Lost) {
  const signal = AbortSignal.timeout(10000), since = lost.at - 60000;
  let page = pageFrom(await readRoom(undefined, signal));
  for (let i = 0; i < 20; i++) {
    if (page.notes.some((note) => isCamiAuthor(note.author) && oneLine(note.text) === oneLine(lost.text) && (note.answering?.id ?? null) === lost.replyToId && note.at >= since)) return true;
    if (!page.more || !page.notes[0] || page.notes[0].at < since) break;
    page = pageFrom(await readRoom(page.notes[0].id, signal));
  }
  return false;
}

const because: Record<number, string> = {
  400: "Couldn’t post that note. Check for keys or length. Your note is kept.",
  403: "Access refused (403). Your note is kept.",
  404: "The note you answered is gone. Your note is kept.",
};

/** Posts what is in the box, once. True when the Mac has it. A refusal is passed on, as it takes everything private away. */
export async function postNote(client: QueryClient): Promise<boolean> {
  catchUp();
  const { text: written, replyTo, sending, lostPost } = state;
  const text = written.trim(), re = replyTo?.id ?? null;
  if (sending || !text || roomLength(text) > roomMaxText) return false;
  set({ sending: true, said: "" });
  // Different words now, and nobody knows if the first ones went. She hears that before anything else is posted.
  if (lostPost && (lostPost.text !== text || lostPost.replyToId !== re)) {
    let said = "";
    try {
      if (await arrived(lostPost)) said = "Your earlier note posted. Tap Post again to send this version too.";
    } catch (error) {
      // Nothing was learned about the earlier note, so it is still looked for next time.
      if (statusOf(error) === 403) {
        set({ sending: false, said: because[403] });
        throw error;
      }
      said = "Couldn’t check whether your earlier note posted. Your words are kept; tap Post again to send this version.";
    }
    set({ lostPost: null, ...(said && { said, sending: false }) });
    if (said) return askAgain(client), false;
  }
  catchUp();
  // The same words again are the same post, even if they changed in between.
  const clientId = state.text === written ? (state.clientId ?? state.lostPost?.clientId ?? newClientId()) : newClientId();
  if (state.text === written) set({ clientId });
  try {
    const note = noteFrom((await changeRoom("", { text, clientId, ...(re && { re }) })).note);
    // What she wrote or chose while it was on its way, here or on another page, is hers to keep.
    catchUp();
    const { lostPost: lost } = state;
    set({
      sending: false, said: "Posted.", ...(lost?.text === text && lost.replyToId === re && { lostPost: null }),
      ...(state.text === written && { text: "" }), ...(state.replyTo?.id === replyTo?.id && { replyTo: null }), ...(state.clientId === clientId && { clientId: null }),
    });
    await amend(client, (notes) => [...notes.filter(({ id }) => id !== note.id), note].sort((a, b) => (a.id < b.id ? -1 : 1)));
    return true;
  } catch (error) {
    const known = because[statusOf(error)];
    set({
      sending: false,
      said: known ?? "Couldn’t confirm your note was posted. Your words are kept; tap Post to try again.",
      ...(!known && { lostPost: { text, replyToId: re, at: Date.now(), clientId } }),
    });
    if (statusOf(error) === 403) throw error;
    askAgain(client);
    return false;
  }
}
