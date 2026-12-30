// Unsent words, kept on this device by the phone page's own code and under its names, one for each session. The same
// singer's draft is there on both pages, and a message sent to wait keeps its name if it is tried again from the other.
import { savedDrafts } from "../../../../../../mobile/drafts.js";

export type Unsure = { id: string; text: string; photos?: number };

export function draftsIn(storage: Storage | undefined) {
  const saved = savedDrafts(storage);
  // Only what the storage wouldn't take. These last until the page closes.
  const spare = new Map<string, string>();
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((listener) => listener());
  return {
    get: (key: string): string => spare.get(key) ?? saved.get(key),
    set(key: string, text: string) {
      saved.set(key, text);
      if (saved.get(key) === text) spare.delete(key);
      else spare.set(key, text);
      tell();
    },
    /** False when a draft would be lost with the page. */
    memoryOnly: () => [...spare.values()].some(Boolean),
    kept: (key: string) => !spare.has(key),
    unsure: (key: string): Unsure | null => saved.unsure(key),
    setUnsure: (key: string, record: Unsure | null) => saved.setUnsure(key, record),
    /** So the phone page opens this singer with the same draft. Drafts older than a week are cleared, as there. */
    remember(key: string, address: string) {
      saved.remember(key, address);
      saved.prune(key);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Another tab changed something, perhaps by sending this very draft. */
    changedElsewhere(name: string | null) {
      if (name === null || name.startsWith("choraleDraft:")) tell();
    },
  };
}
export type Drafts = ReturnType<typeof draftsIn>;
