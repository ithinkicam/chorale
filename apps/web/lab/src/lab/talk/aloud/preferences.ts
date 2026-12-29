import { useCallback, useSyncExternalStore } from "react";

// Matches mobile/aloud.js so settings travel between the phone page and React.
export const ALOUD_STORAGE_KEY = "choraleAloud";
export const ALOUD_RATES = [
  { value: 0.8, label: "Slower" },
  { value: 1, label: "Normal" },
  { value: 1.25, label: "Faster" },
  { value: 1.5, label: "Fast" },
  { value: 2, label: "Very fast" },
] as const;

export interface AloudPreferences {
  on: boolean;
  voice: string;
  rate: number;
}

const DEFAULT_PREFERENCES: AloudPreferences = { on: false, voice: "", rate: 1 };
const listeners = new Set<() => void>();
let fallback: AloudPreferences | null = null;
let cachedRaw: string | null | undefined;
let cachedValue: AloudPreferences = DEFAULT_PREFERENCES;

function normalize(input: unknown): AloudPreferences {
  const saved = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const rate = typeof saved.rate === "number" && saved.rate >= 0.5 && saved.rate <= 3 ? saved.rate : 1;
  return {
    on: saved.on === true,
    voice: typeof saved.voice === "string" ? saved.voice : "",
    rate,
  };
}

export function readAloudPreferences(): AloudPreferences {
  if (fallback) return fallback;
  try {
    const raw = localStorage.getItem(ALOUD_STORAGE_KEY);
    if (raw === cachedRaw) return cachedValue;
    cachedRaw = raw;
    cachedValue = raw ? normalize(JSON.parse(raw)) : DEFAULT_PREFERENCES;
    return cachedValue;
  } catch {
    return fallback ?? DEFAULT_PREFERENCES;
  }
}

export function writeAloudPreferences(patch: Partial<AloudPreferences>): AloudPreferences {
  const next = normalize({ ...readAloudPreferences(), ...patch });
  try {
    const raw = JSON.stringify(next);
    localStorage.setItem(ALOUD_STORAGE_KEY, raw);
    fallback = null;
    cachedRaw = raw;
    cachedValue = next;
  } catch {
    fallback = next;
  }
  listeners.forEach((listener) => listener());
  return next;
}

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== ALOUD_STORAGE_KEY) return;
    fallback = null;
    cachedRaw = undefined;
    listener();
  };
  listeners.add(listener);
  addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    removeEventListener("storage", onStorage);
  };
}

export function useAloudPreferences() {
  const preferences = useSyncExternalStore(
    subscribe,
    readAloudPreferences,
    () => DEFAULT_PREFERENCES,
  );
  const update = useCallback(
    (patch: Partial<AloudPreferences>) => writeAloudPreferences(patch),
    [],
  );
  return [preferences, update] as const;
}
