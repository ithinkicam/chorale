// What Cami writes about herself: how it is checked, tidied and compared, by the Mac's own limits.
import { camiPicture, camiPictures } from "../../../../../../shared/choir/portraits.js";
import { portraitSvg } from "../../../../../../shared/choir/svg.js";
import { limits, longest } from "../../../../../../shared/choir/terms.js";

export type Picture = keyof typeof camiPictures;
export type Fields = { picture: Picture; pronouns: string; about: string; keepsake: string; memories: string[] };
export type Me = { version: string; fields: Fields };
/** Edits from before there were pictures don't choose one. */
export type Edit = { version: string; fields: Omit<Fields, "picture"> & { picture?: Picture } };

export const mostMemories = limits.memories;
export const pictures = Object.entries(camiPictures) as [Picture, string][];
export const pictureName = (name: unknown): Picture => (typeof name === "string" && Object.hasOwn(camiPictures, name) ? (name as Picture) : "usual");
export const pictureUrl = (name: Picture) => `data:image/svg+xml,${encodeURIComponent(portraitSvg(camiPicture(name)))}`;

const words = (value: unknown) => (typeof value === "string" && value.trim() ? value : "");
export function meFrom(value: unknown): Me {
  const { version, profile } = value as { version: unknown; profile: any };
  if (typeof version !== "string" || typeof profile !== "object" || !profile) throw Error("Not Cami's profile");
  const { picture, pronouns, story } = profile;
  const memories: unknown[] = Array.isArray(story?.memories) ? story.memories : [];
  return { version, fields: { picture: pictureName(picture), pronouns: words(pronouns), about: words(story?.about), keepsake: words(story?.keepsake), memories: memories.map(words).filter(Boolean) } };
}

const tidy = (text: string) => text.normalize("NFC").trim();
/** As the Mac takes it. */
export const profileOf = ({ picture, pronouns, about, keepsake, memories }: Edit["fields"]) => ({
  picture,
  pronouns: tidy(pronouns),
  story: { about: tidy(about), keepsake: tidy(keepsake), memories: memories.map(tidy).filter(Boolean) },
});

/** The Mac tidies spaces, so they don't count as a difference. */
export function sameWords(mine: Edit["fields"], kept: Fields) {
  const [a, b] = [{ ...mine, picture: mine.picture ?? kept.picture }, kept].map((fields) =>
    JSON.stringify(profileOf(fields), (_, value) => (typeof value === "string" ? value.replace(/\s+/g, " ") : value)));
  return a === b;
}

/** The first part that is too long, and by how much. Nothing is ever shortened. */
export function tooLong({ pronouns, about, keepsake, memories }: Edit["fields"]) {
  const parts: [string, string, number][] = [
    ["Pronouns", pronouns, longest], ["About", about, limits.about], ["Keepsake", keepsake, limits.keepsake],
    ...memories.map((memory, i): [string, string, number] => [`Memory ${i + 1}`, memory, limits.memory]),
  ];
  for (const [name, text, most] of parts) {
    const over = [...tidy(text)].length - most;
    if (over > 0) return `${name} is ${over} over the limit. Nothing was saved.`;
  }
  return "";
}
