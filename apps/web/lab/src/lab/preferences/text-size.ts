import { useCallback, useEffect, useRef, useState } from "react";

/** Exact text size scale used by the phone app (`mobile/phone.js`). */
export const TEXT_SIZES = [17, 20, 23, 26, 30] as const;

export type TextSize = (typeof TEXT_SIZES)[number];

/** Default index matches `mobile/phone.js` (`20 px`). */
export const DEFAULT_TEXT_SIZE_INDEX = 1;
export const DEFAULT_TEXT_SIZE: TextSize = TEXT_SIZES[DEFAULT_TEXT_SIZE_INDEX];

/** Same storage key and numeric string format as `mobile/phone.js`. */
export const TEXT_SIZE_STORAGE_KEY = "choraleSize";

export function isTextSize(value: unknown): value is TextSize {
  return typeof value === "number" && (TEXT_SIZES as readonly number[]).includes(value);
}

export function textSizeIndex(size: TextSize): number {
  return TEXT_SIZES.indexOf(size);
}

export function stepTextSize(size: TextSize, delta: -1 | 1): TextSize {
  const current = textSizeIndex(size);
  const next = Math.min(TEXT_SIZES.length - 1, Math.max(0, current + delta));
  return TEXT_SIZES[next];
}

function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readStoredTextSize(
  storage: Pick<Storage, "getItem"> | null = browserStorage(),
): TextSize {
  if (!storage) return DEFAULT_TEXT_SIZE;
  try {
    const raw = storage.getItem(TEXT_SIZE_STORAGE_KEY);
    if (raw === null || raw.trim() === "") return DEFAULT_TEXT_SIZE;
    const parsed = Number(raw);
    return isTextSize(parsed) ? parsed : DEFAULT_TEXT_SIZE;
  } catch {
    return DEFAULT_TEXT_SIZE;
  }
}

export function writeStoredTextSize(
  size: TextSize,
  storage: Pick<Storage, "setItem"> | null = browserStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(TEXT_SIZE_STORAGE_KEY, String(size));
    return true;
  } catch {
    return false;
  }
}

export function applyTextSize(
  size: TextSize,
  target: HTMLElement | null = typeof document === "undefined" ? null : document.documentElement,
): void {
  if (!target) return;
  target.style.fontSize = `${size}px`;
}

export interface UseTextSizePreferenceOptions {
  /** Apply the active size to the root `<html>` element (defaults to `true`). */
  apply?: boolean;
  /** Optional element to receive the inline font size instead of `<html>`. */
  target?: HTMLElement | null;
  /** Called after the active size changes via user action. */
  onChange?: (size: TextSize) => void;
  /** Called after the active size is applied (useful for relayout hooks). */
  onLayout?: (size: TextSize) => void;
}

export interface TextSizePreference {
  size: TextSize;
  index: number;
  sizes: readonly TextSize[];
  ready: boolean;
  canDecrease: boolean;
  canIncrease: boolean;
  setSize: (next: TextSize) => void;
  decrease: () => void;
  increase: () => void;
  reset: () => void;
}

/**
 * Shared text size preference compatible with the phone app's `choraleSize`
 * `localStorage` entry. Starts at the default (`20 px`) during prerender so
 * hydration stays clean, reads storage on mount, and syncs across tabs.
 */
export function useTextSizePreference(
  options: UseTextSizePreferenceOptions = {},
): TextSizePreference {
  const { apply = true, target, onChange, onLayout } = options;
  const [size, setSizeState] = useState<TextSize>(DEFAULT_TEXT_SIZE);
  const [ready, setReady] = useState(false);
  const sizeRef = useRef<TextSize>(DEFAULT_TEXT_SIZE);
  const onChangeRef = useRef(onChange);
  const onLayoutRef = useRef(onLayout);
  onChangeRef.current = onChange;
  onLayoutRef.current = onLayout;

  useEffect(() => {
    const initial = readStoredTextSize();
    sizeRef.current = initial;
    setSizeState(initial);
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    if (apply) applyTextSize(size, target ?? document.documentElement);
    onLayoutRef.current?.(size);
  }, [apply, ready, size, target]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== TEXT_SIZE_STORAGE_KEY) return;
      const synced = readStoredTextSize();
      sizeRef.current = synced;
      setSizeState(synced);
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const commit = useCallback(
    (next: TextSize) => {
      const resolved = isTextSize(next) ? next : DEFAULT_TEXT_SIZE;
      sizeRef.current = resolved;
      setSizeState(resolved);
      writeStoredTextSize(resolved);
      if (apply) applyTextSize(resolved, target ?? document.documentElement);
      onChangeRef.current?.(resolved);
      onLayoutRef.current?.(resolved);
    },
    [apply, target],
  );

  const decrease = useCallback(() => {
    const next = stepTextSize(sizeRef.current, -1);
    if (next !== sizeRef.current) commit(next);
  }, [commit]);

  const increase = useCallback(() => {
    const next = stepTextSize(sizeRef.current, 1);
    if (next !== sizeRef.current) commit(next);
  }, [commit]);

  const reset = useCallback(() => {
    commit(DEFAULT_TEXT_SIZE);
  }, [commit]);

  const index = textSizeIndex(size);
  return {
    size,
    index,
    sizes: TEXT_SIZES,
    ready,
    canDecrease: index > 0,
    canIncrease: index < TEXT_SIZES.length - 1,
    setSize: commit,
    decrease,
    increase,
    reset,
  };
}
