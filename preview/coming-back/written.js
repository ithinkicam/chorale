import { wording } from "../../shared/choir/terms.js";

export const longest = 160;
const parts = ["line", "next", "needs", "suggests"];

/** The note as it would be kept, or null when it can't be. */
export function checked(note) {
  if (Object.keys(note).some((part) => !parts.includes(part))) return null;
  const kept = {};
  for (const [part, text] of Object.entries(note)) {
    if (typeof text !== "string" || /[\r\n]/.test(text)) return null;
    if (!(kept[part] = wording(text, longest))) return null;
  }
  return kept.line && !!kept.needs === !!kept.suggests ? kept : null;
}
