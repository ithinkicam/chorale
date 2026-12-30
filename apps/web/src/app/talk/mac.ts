// The addresses that can send, kept apart from the read-only look's. They answer only when the Mac has sending switched on.
import { Refused } from "../live-adapter";
import { isImageId, readAsDataUrl } from "./photos/encode.js";
import { talkFrom, type Mac, type OutgoingAnswer, type OutgoingInterrupt } from "./delivery";

const beside = (path: string) => new URL("api/" + path, new URL(import.meta.env.BASE_URL, location.origin));
const at = (path: string) => beside("talk/" + path);
const singer = (address: string) => at("agents/" + encodeURIComponent(address));

// A change is a hint, never a message or a delivery receipt.
export function followConversation(address: string, changed: () => void) {
  let stream: EventSource | undefined;
  const connect = () => {
    stream?.close();
    if (document.hidden) return;
    stream = new EventSource(singer(address).href + "/events");
    stream.onmessage = changed;
    stream.onerror = () => {
      if (stream?.readyState === EventSource.CLOSED) changed();
    };
  };
  document.addEventListener("visibilitychange", connect);
  connect();
  return () => {
    document.removeEventListener("visibilitychange", connect);
    stream?.close();
  };
}

/** One look at something else that comes with sending, and one change to it. */
export const readBeside = (path: string, query: Record<string, string>, signal: AbortSignal) =>
  read(Object.assign(beside(path), { search: new URLSearchParams(query).toString() }), signal, 20000);
export const changeBeside = async (path: string, change: object) => (await post(beside(path), change, 15000)).json();

/** One look at something under the sending page's own addresses. */
export const readTalk = (path: string, signal: AbortSignal, wait?: number) => read(at(path), signal, wait);
async function read(url: URL, signal: AbortSignal, wait = 10000) {
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(wait)]) });
  if (!response.ok) throw new Refused(response.status);
  return response.json();
}

/** The Mac understood and said no, with a reason to show. */
export class TurnedDown extends Refused {
  constructor(public why: string) {
    super(409);
  }
}

/** Opens the conversation of someone who has gone home, by the ID the Mac gave. Starting a program can take a while. */
export async function callBack(id: string) {
  const response = await ask(beside("away"), { id, act: "call" }, 60000);
  const { why } = response.status === 409 ? await response.json().catch(() => ({})) : {};
  if (typeof why === "string") throw new TurnedDown(why);
  if (!response.ok) throw new Refused(response.status);
}

async function post(url: URL, body: unknown, wait: number) {
  const response = await ask(url, body, wait);
  if (!response.ok) throw new Refused(response.status);
  return response;
}
const ask = (url: URL, body: unknown, wait: number) =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Chorale": "1" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(wait),
  });

export const mac: Mac = {
  read: async (address, signal) => talkFrom(await readTalk("agents/" + encodeURIComponent(address), signal)),
  // Taken once the Mac says so, even if the rest of its answer is lost.
  send: async (address, message) => (await post(singer(address), message, 30000)).json().catch(() => ({})),
  answer: async (address, message: OutgoingAnswer) => (await post(singer(address), message, 30000)).json().catch(() => ({})),
  interrupt: async (address, message: OutgoingInterrupt) => {
    const response = await ask(at(`agents/${encodeURIComponent(address)}/interrupt`), message, 25000);
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw Object.assign(new Refused(response.status), body?.held === true ? { held: true } : {});
    }
    return response.json().catch(() => ({}));
  },
  edit: async (id) => (await post(at("queue"), { edit: id }, 15000)).json(),
  remove: (id) => post(at("queue"), { remove: id }, 15000),
};

/** Fetches a guarded transcript JPEG over connect-src as a data URL so `img-src data:` stays untouched. */
export async function readTalkImage(address: string, id: string, size: "small" | "large", signal: AbortSignal): Promise<string> {
  if (!isImageId(id)) throw new Refused(404);
  return readPicture(at(`agents/${encodeURIComponent(address)}/images/${id}${size === "small" ? "/small" : ""}`), signal);
}
async function readPicture(url: URL, signal: AbortSignal): Promise<string> {
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  if (!response.ok) throw new Refused(response.status);
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("image/jpeg")) throw new Refused(422);
  const dataUrl = await readAsDataUrl(await response.blob());
  if (!dataUrl.startsWith("data:image/jpeg;base64,")) throw new Refused(422);
  return dataUrl;
}

/** Links to find again, and one of the notes or pictures among them. */
export const readLinks = (part: "" | "/text", query: Record<string, string>, signal: AbortSignal) => readBeside("links" + part, query, signal);
export const readLinkPicture = (id: string, signal: AbortSignal) => readPicture(Object.assign(beside("links/picture"), { search: new URLSearchParams({ id }).toString() }), signal);
export const changeLinks = async (change: object) => void (await post(beside("links"), change, 15000));

/** The Green Room: one page of notes, ending before the given one, and what Cami adds to it. */
export const readRoom = (before: string | undefined, signal: AbortSignal) =>
  read(Object.assign(beside("room"), { search: before ? new URLSearchParams({ before }).toString() : "" }), signal);
export const changeRoom = async (part: "" | "/react", change: object) => (await post(beside("room" + part), change, 15000)).json();
