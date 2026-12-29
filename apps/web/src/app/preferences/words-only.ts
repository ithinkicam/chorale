import { useCallback, useSyncExternalStore } from "react";

// The phone page's own setting, from mobile/attention/words.js: one for each conversation, by its draft key.
const prefix = "chorale-words:", KEPT = 100;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());
// Where storage refuses, the choice lasts until the page closes.
const spare = new Map<string, boolean>();

function read(conversation: string | null) {
  if (!conversation) return false;
  try {
    return spare.get(conversation) ?? localStorage.getItem(prefix + conversation) !== null;
  } catch {
    return spare.get(conversation) ?? false;
  }
}

function write(conversation: string, on: boolean) {
  try {
    if (on) {
      const old = Object.keys(localStorage).filter((name) => name.startsWith(prefix) && name !== prefix + conversation);
      old.sort((a, b) => (Number(localStorage.getItem(b)) || 0) - (Number(localStorage.getItem(a)) || 0));
      for (const name of old.slice(KEPT - 1)) localStorage.removeItem(name);
      localStorage.setItem(prefix + conversation, String(Date.now()));
    } else localStorage.removeItem(prefix + conversation);
    spare.delete(conversation);
  } catch {
    spare.set(conversation, on);
  }
  tell();
}

function subscribe(listener: () => void) {
  const follow = ({ key }: StorageEvent) => (key === null || key.startsWith(prefix)) && listener();
  listeners.add(listener);
  addEventListener("storage", follow);
  return () => {
    listeners.delete(listener);
    removeEventListener("storage", follow);
  };
}

/** Whether this conversation shows names and words only, and a way to change it. Nothing can be kept without a key. */
export function useWordsOnly(conversation: string | null) {
  const on = useSyncExternalStore(subscribe, () => read(conversation), () => false);
  const set = useCallback((next: boolean) => conversation && write(conversation, next), [conversation]);
  return [on, set] as const;
}
