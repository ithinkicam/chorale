// Cami's unsaved edits and her last known picture, under the phone page's own names on this device, so the two pages
// share them. They live outside React: a save goes on, and is heard about, after she leaves the page.
import { useSyncExternalStore } from "react";
import { pictureName, type Edit, type Picture } from "./profile";

const draftKey = "choraleCami", pictureKey = "choraleCamiPicture";

function load(): Edit | null {
  try {
    const { version, fields: { picture, pronouns, about, keepsake, memories } } = JSON.parse(localStorage.getItem(draftKey)!);
    if (![version, pronouns, about, keepsake, ...memories].every((words) => typeof words === "string")) return null;
    return { version, fields: { ...(typeof picture === "string" && { picture: pictureName(picture) }), pronouns, about, keepsake, memories } };
  } catch {
    return null;
  }
}
function store(edit: Edit | null) {
  try {
    if (edit) localStorage.setItem(draftKey, JSON.stringify(edit));
    else localStorage.removeItem(draftKey);
    return true;
  } catch {
    return false;
  }
}
function rememberedPicture(): Picture {
  try {
    return pictureName(localStorage.getItem(pictureKey));
  } catch {
    return "usual";
  }
}

type State = { edit: Edit | null; said: string; picture: Picture; /** False when this device wouldn't keep the edits. */ kept: boolean; /** True from a refusal until her profile has been read again. */ shut: boolean };
let state: State = { edit: load(), said: "", picture: rememberedPicture(), kept: true, shut: false };
const listeners = new Set<() => void>();
function set(next: Partial<State>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}
/** The phone page or another tab may have changed either. Edits this device wouldn't keep are only here, so they stay. */
const catchUp = () => set({ picture: rememberedPicture(), ...(state.kept && { edit: load() }) });
const follow = ({ key }: StorageEvent) => (key === null || key === draftKey || key === pictureKey) && catchUp();
function subscribe(listener: () => void) {
  if (!listeners.size) {
    addEventListener("storage", follow);
    addEventListener("pageshow", catchUp);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    removeEventListener("storage", follow);
    removeEventListener("pageshow", catchUp);
  };
}

export const useEdits = () => useSyncExternalStore(subscribe, () => state, () => state);
export const edits = () => state;
export const shut = (shut: boolean) => void (shut !== state.shut && set({ shut }));
export const say = (said: string) => set({ said });
export const keepEdit = (edit: Edit | null, said = "") => set({ edit, said, kept: store(edit) || !edit });
/** Changes made while the page was closed weren't heard, so they are taken up on opening. */
export function reopen() {
  catchUp();
  // What came of a save she didn't wait for is said first.
  if (!state.said && state.edit && state.kept) say("Your unsaved edits are still here.");
}
/** Shown wherever the app shows her, before the Mac answers too. */
export function wearPicture(picture: Picture) {
  try {
    localStorage.setItem(pictureKey, picture);
  } catch {}
  if (picture !== state.picture) set({ picture });
}
