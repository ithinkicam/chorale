import { useEffect, useState } from "react";

/** What belongs to the reader and never to a server: bookmarks and the unsent draft. A singer's view comes nowhere near. */
export type Saved = { bookmarks: Record<string, string>; draft: string };

const key = "chorale-preview-mine";
const fresh: Saved = { bookmarks: {}, draft: "" };

function load(): Saved {
  try {
    const kept = JSON.parse(localStorage.getItem(key) ?? "null");
    if (typeof kept?.draft === "string" && kept.bookmarks && Object.values(kept.bookmarks).every((v) => typeof v === "string")) return kept;
  } catch {
    // Storage can be blocked or hold something else.
  }
  return fresh;
}

export function useSaved() {
  const [saved, change] = useState(load);
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(saved));
    } catch {
      // Without storage it lasts until the page closes.
    }
  }, [saved]);
  return [saved, change] as const;
}
