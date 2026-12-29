// What a note is, how long it may be, and the unsent one kept on this device. The phone page and the app share these,
// so words begun on one are there on the other and tried again under the same name.
import { reactionDefs } from "../../shared/choir/room/reaction-marks.js";

export const roomDraftKey = "choraleRoomDraft";
export function loadRoomDraft() {
  try {
    const saved = JSON.parse(localStorage.getItem(roomDraftKey));
    if (!saved || typeof saved.text !== "string")
      return { text: "", replyTo: null, clientId: null, lostPost: null };
    const replyTo =
      saved.replyTo && typeof saved.replyTo.id === "string" && typeof saved.replyTo.name === "string"
        ? { id: saved.replyTo.id, name: saved.replyTo.name }
        : null;
    const clientId =
      typeof saved.clientId === "string" && /^[a-f0-9-]{36}$/.test(saved.clientId)
        ? saved.clientId
        : null;
    const lost = saved.lostPost;
    const lostPost =
      lost &&
      typeof lost.text === "string" &&
      (lost.replyToId === null || typeof lost.replyToId === "string") &&
      Number.isFinite(lost.at)
        ? { text: lost.text, replyToId: lost.replyToId, at: lost.at, clientId: typeof lost.clientId === "string" && /^[a-f0-9-]{36}$/.test(lost.clientId) ? lost.clientId : null }
        : null;
    return { text: saved.text, replyTo, clientId, lostPost };
  } catch {
    return { text: "", replyTo: null, clientId: null, lostPost: null };
  }
}
/**
 * @param {string} draft
 * @param {{ id: string, name: string } | null} replyTo
 * @param {string | null} clientId
 * @param {{ text: string, replyToId: string | null, at: number, clientId: string | null } | null} [lostPost]
 * @returns {boolean} whether this device kept it
 */
export function saveRoomDraft(draft, replyTo, clientId, lostPost = null) {
  try {
    if (!draft && !replyTo && !clientId && !lostPost)
      localStorage.removeItem(roomDraftKey);
    else
      localStorage.setItem(
        roomDraftKey,
        JSON.stringify({ text: draft, replyTo, clientId, lostPost }),
      );
    return true;
  } catch {
    return false;
  }
}
const roomSegmenter =
  typeof Intl?.Segmenter === "function" ? new Intl.Segmenter() : null;
export const roomLength = (value) =>
  roomSegmenter ? [...roomSegmenter.segment(value)].length : [...value].length;
export const roomMaxText = 240;
// The room saves a line break as a space.
export const oneLine = (value) => value.replace(/\s+/g, " ").trim();
export const roomLeft = (len) =>
  len < roomCountFrom ? ""
    : len > roomMaxText ? "Too long to post"
    : len === roomMaxText ? "No characters left"
    : (len < roomMaxText - 20 ? 50 : 20) + " or fewer characters left";
export const roomCountFrom = 190;
export function newClientId() {
  if (typeof crypto?.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const isCamiAuthor = (author) =>
  author?.name === "Cami" && author.cami === true && author.verified === true;
export const validReaction = (r) =>
  typeof r?.mark === "string" &&
  Object.hasOwn(reactionDefs, r.mark) &&
  typeof r.says === "string" &&
  typeof r.label === "string" &&
  typeof r.author?.name === "string" &&
  r.author.name &&
  (r.author.name !== "Cami" || isCamiAuthor(r.author)) &&
  typeof r.author.key === "string";
export const validNote = (n) =>
  typeof n?.id === "string" &&
  Number.isFinite(n.at) &&
  typeof n.text === "string" &&
  Array.isArray(n.links) &&
  n.links.every((l) => typeof l === "string") &&
  typeof n.author?.name === "string" &&
  n.author.name &&
  (n.author.name !== "Cami" || isCamiAuthor(n.author)) &&
  typeof n.author.key === "string";

/**
 * Whom a note answers, or null when it answers none.
 * @param {{ answering?: { id: string | null, name: string | null } }} note
 */
export const answers = ({ answering: other }) =>
  other && (other.name === null || (typeof other.name === "string" && other.name))
    ? other
    : null;
export function since(at) {
  const minutes = Math.floor((Date.now() - at) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes + " min ago";
  if (minutes < 1440) return Math.floor(minutes / 60) + " h ago";
  return Math.floor(minutes / 1440) + " d ago";
}
