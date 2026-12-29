import { createContext, useContext } from "react";
import { faceUrl } from "../face";
import { agents } from "./fixtures";

/** Whose face the ledge is showing. Their portraits step aside, so each singer has one face on the page. */
export const OnLedge = createContext<string | null>(null);

export function Face({ name, size = 48 }: { name: string; size?: number }) {
  const onLedge = useContext(OnLedge);
  // An unknown name gets no face, so a view can't borrow somebody's.
  const src = faceUrl(agents.find((agent) => agent.name === name)?.face ?? null);
  if (!src || onLedge === name) return null;
  return <img alt="" data-face={name} className="pixel shrink-0" src={src} width={size} height={size} />;
}
