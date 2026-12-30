import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** Copies the words shown above it, and says whether it did. */
export function Copy({ words, children }: { words: string; children: ReactNode }) {
  const [said, setSaid] = useState("");
  return <>
    <Button variant="outline" className="h-auto min-h-[44px] max-w-full self-start whitespace-normal" onClick={() => void navigator.clipboard.writeText(words).then(() => setSaid("Copied."), () => setSaid("This browser wouldn’t copy it. You can select the words above."))}>{children}</Button>
    <p role="status" className="empty:hidden">{said}</p>
  </>;
}
