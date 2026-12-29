import { faceSvg } from "../../../../shared/choir/faces.js";

/** The phone fetches api/faces/<id>.svg from the Mac. Here the same function draws it in the page. */
export function faceUrl(face: string | null) {
  const id = face?.match(/^api\/faces\/(.+)\.svg$/)?.[1];
  const svg = id && faceSvg(id);
  return svg ? `data:image/svg+xml,${encodeURIComponent(svg)}` : null;
}
