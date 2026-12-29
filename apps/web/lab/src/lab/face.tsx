import { createContext, useContext } from "react";
import { faceSvg } from "../../../../../shared/choir/faces.js";
import { agents } from "./fixtures";

/** Whose face the ledge is showing. Their portraits step aside, so each singer has one face on the page. */
export const OnLedge = createContext<string | null>(null);

/** The phone fetches api/faces/<id>.svg from the Mac. Here the same function draws it in the page. */
export function faceUrl(face: string | null) {
  const id = face?.match(/^api\/faces\/(.+)\.svg$/)?.[1];
  const svg = id && faceSvg(id);
  return svg ? `data:image/svg+xml,${encodeURIComponent(svg)}` : null;
}

export function Face({ name, size = 48 }: { name: string; size?: number }) {
  const onLedge = useContext(OnLedge);
  // An unknown name gets no face, so a view can't borrow somebody's.
  const src = faceUrl(agents.find((agent) => agent.name === name)?.face ?? null);
  if (!src || onLedge === name) return null;
  return <img alt="" data-face={name} className="pixel shrink-0" src={src} width={size} height={size} />;
}
