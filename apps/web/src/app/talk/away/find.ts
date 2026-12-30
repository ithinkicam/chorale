import { askSingers, trouble, type Singer } from "../../live-adapter";
import { statusOf } from "../delivery";
import { readBeside } from "../mac";

/** Someone whose terminal has closed, as `absent` in scripts/phone/answers/home/away.js gives them. */
export type Gone = { id: string; name: string; canCall: boolean; command?: string; unsure?: true };
type Away = { singers: Gone[]; june: { running: boolean; command?: string } | null };

/** Where a name leads now: a running singer, or why nobody was opened and what can be done about it. */
export type Found =
  | { singer: Singer }
  | { why: string; call?: Gone; command?: string; roster?: true };

const text = (value: unknown) => typeof value === "string" && !!value;
function awayFrom(value: unknown): Away {
  const { singers, june } = value as Away;
  if (!Array.isArray(singers) || !singers.every((one) => text(one?.id) && text(one.name))) throw Error("Not a list of who has gone");
  return {
    singers: singers.map(({ id, name, canCall, command, unsure }) => ({ id, name, canCall: canCall === true, ...(text(command) && { command }), ...(unsure && { unsure }) })),
    june: typeof june?.running === "boolean" ? { running: june.running, ...(text(june.command) && { command: june.command }) } : null,
  };
}
export const askAway = async (signal: AbortSignal) => awayFrom(await readBeside("away", {}, signal));

const help = " June may be able to help.";

/** What is said of one who has gone, and what can be done about it. */
export function goneWords(one: Gone, name = one.name): Extract<Found, { why: string }> {
  const { canCall, command, unsure } = one;
  if (unsure) return { why: `${name} went home, but the Mac can’t say whether their conversation is still open there.` + help };
  if (canCall) return { why: `${name} has gone home. Calling back opens their conversation again on the Mac.`, call: one };
  if (command) return { why: `${name} has gone home. This command resumes them on the Mac.`, command };
  return { why: `${name} has gone home, and no way back was written down.` + help };
}
export const juneWords = (command?: string) =>
  command ? { why: "June isn’t running right now. This command resumes June on the Mac.", command } : { why: "June isn’t running, and no way back was written down." };

/** The way back to someone who isn't running. Two who share a name are nobody, and June is only who the Mac says. */
async function gone(name: string): Promise<Found> {
  const isJune = name === "June", unsure = { why: `${name} isn’t running, and the Mac can’t say right now how to bring them back.` + (isJune ? "" : help) };
  let away: Away;
  try {
    away = await askAway(new AbortController().signal);
  } catch (error) {
    if (statusOf(error) === 403) throw error;
    return unsure;
  }
  if (isJune) {
    const { june } = away;
    if (!june) return unsure;
    if (june.running) return { why: "The Mac can’t agree on whether June is running, so nobody was opened. You can try again." };
    return juneWords(june.command);
  }
  const [one, ...others] = away.singers.filter((singer) => singer.name === name);
  if (!one || others.length) return { why: `${name} isn’t running, and there’s no sure way back to that conversation here.` + help };
  return goneWords(one);
}

/** The one running singer who has this name now. A project keeps only a name, so any doubt about whose it is opens nobody. */
export async function find(name: string): Promise<Found> {
  let singers: Singer[];
  try {
    singers = (await askSingers(new AbortController().signal)).agents;
  } catch (error) {
    // A refusal isn't about this singer. It takes the project away.
    if (statusOf(error) === 403) throw error;
    return { why: trouble(error as Error).replace(" Trying again.", "") + " Nobody was opened. You can try again." };
  }
  const isJune = name === "June";
  const found = singers.filter((singer) => singer.name === name && (!isJune || singer.june));
  if (found.length > 1) return { why: `More than one singer is called ${name} right now, so nobody was opened.`, roster: true };
  const [singer] = found;
  if (!singer) return gone(name);
  if (singer.remote) return { why: `${name} runs on another Mac, so use Herdr’s Terminal there.` };
  // A terminal can be given any name. Only a singer the Mac knows has a face.
  if (!isJune && !singer.face) return { why: `A terminal is called ${name}, but the Mac can’t say it’s the same singer. Nobody was opened.`, roster: true };
  return { singer };
}
