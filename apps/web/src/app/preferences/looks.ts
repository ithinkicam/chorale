import { useCallback, useSyncExternalStore } from "react";

// The phone page's own setting, from mobile/phone.js. Shown unless she has said otherwise.
const name = "choraleLooks";
const listeners = new Set<() => void>();
// Where storage refuses, the choice lasts until the page closes.
let spare: boolean | null = null;

function read() {
  try {
    return spare ?? localStorage.getItem(name) !== "hide";
  } catch {
    return spare ?? true;
  }
}

function subscribe(listener: () => void) {
  const follow = ({ key }: StorageEvent) => (key === null || key === name) && listener();
  listeners.add(listener);
  addEventListener("storage", follow);
  return () => {
    listeners.delete(listener);
    removeEventListener("storage", follow);
  };
}

/** Whether a note's look is also said in words beside its picture, and a way to change it. */
export function useLooks() {
  const on = useSyncExternalStore(subscribe, read, () => true);
  const set = useCallback((next: boolean) => {
    try {
      localStorage.setItem(name, next ? "show" : "hide");
      spare = null;
    } catch {
      spare = next;
    }
    listeners.forEach((listener) => listener());
  }, []);
  return [on, set] as const;
}
