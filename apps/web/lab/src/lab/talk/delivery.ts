// What happens to a message and its draft, by the phone page's rules in mobile/phone.js. A draft is let go only once
// the Mac has said it has the words. It holds one record for each singer, outside React, so leaving
// a conversation while a message is on its way and coming back can't send it a second time.
import { handedOver, queueFrom, sentNotice } from "../../../../../../mobile/queue.js";
import type { Left } from "../../stand";
import type { Drafts } from "./drafts";

export type Waiting = { id: string; text: string; photos: number; sending: boolean; why: string };
export type Queue = { waiting: Waiting[]; aside: Waiting[]; received: string[]; note: string; problem: string; landed: Record<string, string> };
export type Line = { id?: string; by: string; text: string; pictures?: number };
export type Talk = {
  name: string; status: string; transcript: boolean; face: string | null; turns: Line[];
  key: string; draftKey: string | null; canSend: boolean; canQueue: boolean;
  readOnly: boolean; terminalOnly: boolean; stopped: boolean; queue: Queue; left?: Left | null;
};
export type Outgoing = { key: string; draftKey: string; id: string; text: string; queue?: true };
/** Each of these throws the status the Mac refused with, or something else when no answer came. */
export type Mac = {
  read: (address: string, signal: AbortSignal) => Promise<Talk>;
  send: (address: string, message: Outgoing) => Promise<{ landed?: string }>;
  edit: (id: string) => Promise<{ text: string; images: string[] }>;
  remove: (id: string) => Promise<unknown>;
};
/** `delivered` counts the messages known to have reached the singer while the page was open. */
export type State = { session: string | null; busy: boolean; notice: string; delivered: number };

/**
 * For every live query and mutation. Left alone, TanStack Query holds a send while the phone is offline and sends it
 * by itself later, and holds a look without saying the Mac is out of reach. Nothing here is ever retried or resumed.
 */
export const unattended = { networkMode: "always", retry: false } as const;

const quiet: State = { session: null, busy: false, notice: "", delivered: 0 };
export const statusOf = (error: unknown) => (error as { status?: number } | null)?.status ?? 0;

/** Checked before the page trusts it with a draft. */
export function talkFrom(value: unknown): Talk {
  const read = value as Talk;
  if (
    typeof read?.name !== "string" || !read.name || read.name === "Cami" || typeof read.status !== "string" || typeof read.key !== "string" ||
    !(read.draftKey === null || (typeof read.draftKey === "string" && read.draftKey)) ||
    !Array.isArray(read.turns) || !read.turns.every((turn) => typeof turn?.text === "string" && typeof turn.by === "string")
  )
    throw Error("Not a conversation");
  const open = read.transcript === true && read.readOnly !== true && read.terminalOnly !== true && !!read.draftKey;
  return {
    ...read,
    canSend: open && read.canSend === true && read.status !== "blocked",
    canQueue: open && read.canQueue === true,
    queue: queueFrom(read.queue) as Queue,
  };
}

function refusal(error: unknown, later: boolean) {
  const status = statusOf(error);
  if (status === 409) return "This chat changed. Your draft is kept. Check the conversation, then try again.";
  if (status === 429) return "Twenty messages are already held here. Your draft is kept.";
  if (status >= 400 && status < 500) return `Not sent (${status}). Your draft is kept.`;
  return later
    ? "Not confirmed. Your draft is kept. Trying again won’t add it twice."
    : "Send not confirmed. Your draft is kept. Check the conversation before sending again.";
}

/** Why these words can't go, or "". The Mac refuses the same ones. */
export function unsendable(text: string) {
  if (/^\s*[/!]/.test(text)) return "Commands starting with / or ! only work in the terminal.";
  if (text.length > 16000) return "That’s too long for one message. Shorten it, or send it in two.";
  return "";
}

export function deliveries(mac: Mac, drafts: Drafts, newId = () => crypto.randomUUID() as string) {
  const states = new Map<string, State>();
  const held = new Map<string, { at: number; items: Map<string, unknown> }>();
  const listeners = new Set<() => void>();
  const state = (address: string) => states.get(address) ?? quiet;
  function change(address: string, next: Partial<State>) {
    states.set(address, { ...state(address), ...next });
    listeners.forEach((listener) => listener());
  }

  /** A fresh look at the conversation. Only a session the Mac has just named may take over the box. */
  function seen(address: string, talk: Talk) {
    const { session, notice, busy } = state(address);
    const now = talk.draftKey;
    if (now && session && now !== session) {
      held.delete(address);
      change(address, {
        session: now,
        notice: drafts.get(session) ? `${talk.name}’s session changed. Your earlier draft was not carried over.` : "",
      });
    } else if (now && !session) change(address, { session: now });
    // No key means the session isn't known for now, so the last real one stays.
    if (!now) return;
    drafts.remember(now, address);
    const waits = held.get(address) ?? { at: 0, items: new Map() };
    held.set(address, waits);
    const { arrived, landed } = handedOver(waits, talk.queue, talk.turns);
    if (arrived) change(address, { delivered: state(address).delivered + 1 });
    if (arrived && !talk.queue.waiting.length && notice === "Queued.") change(address, { notice: sentNotice(landed, talk.name) });
    // Its answer was lost, but the Mac says it has the message.
    const unsure = drafts.unsure(now);
    if (busy || !unsure || !talk.queue.received.includes(unsure.id)) return;
    drafts.setUnsure(now, null);
    const draft = drafts.get(now);
    if (draft === unsure.text) {
      drafts.set(now, "");
      change(address, { notice: "Queued." });
    } else if (draft) change(address, { notice: "The earlier message was queued. This draft is kept." });
  }

  /** What she types. An old notice is about other words, so it goes. */
  function write(address: string, text: string) {
    const { session, busy, notice } = state(address);
    if (!session) return;
    drafts.set(session, text);
    if (!busy && notice) change(address, { notice: "" });
  }

  /** Sends this session's draft, or leaves it to wait. True once the Mac has taken it. */
  async function send(address: string, talk: Talk) {
    const { draftKey, key, name } = talk;
    const { busy, session } = state(address);
    // The session on the page must be the one whose draft is in the box.
    if (busy || !draftKey || draftKey !== session || !(talk.canSend || talk.canQueue)) return false;
    const text = drafts.get(draftKey);
    if (!text.trim() || unsendable(text)) return false;
    const later = talk.canQueue;
    const unsure = later ? drafts.unsure(draftKey) : null;
    // The same message tried again keeps its name, so the Mac takes it once.
    const id = unsure?.text === text ? unsure.id : newId();
    if (later) drafts.setUnsure(draftKey, { id, text });
    change(address, { busy: true, notice: later ? "Queueing…" : "Sending…" });
    const moved = () => state(address).session !== draftKey;
    try {
      const reply = await mac.send(address, { key, draftKey, id, text, ...(later && { queue: true as const }) });
      if (later) drafts.setUnsure(draftKey, null);
      if (drafts.get(draftKey) === text) drafts.set(draftKey, "");
      change(address, {
        busy: false,
        ...(!later && !moved() && { delivered: state(address).delivered + 1 }),
        notice: later ? (moved() ? "Queued for the earlier session." : "Queued.") : sentNotice(reply?.landed, name, moved()),
      });
      return true;
    } catch (error) {
      change(address, { busy: false, notice: (moved() ? "Earlier session: " : "") + refusal(error, later) });
      return false;
    }
  }

  /** Edit puts a waiting message back in the box. The Mac keeps it, unsent, until the words are saved here. True once it is off the list. */
  async function takeBack(address: string, item: Waiting, edit: boolean) {
    const { busy, session } = state(address);
    if (busy || !session) return false;
    if (edit && drafts.get(session).trim()) {
      change(address, { notice: "Send or clear this draft first." });
      return false;
    }
    change(address, { busy: true, notice: "" });
    const over = (notice: string, off: boolean) => {
      change(address, { busy: false, notice });
      return off;
    };
    try {
      if (edit) {
        const { text } = await mac.edit(item.id);
        // Someone else is here now, so it stays on the Mac under the session it was for.
        if (state(address).session !== session) return over("The session changed, so that message wasn’t moved.", false);
        drafts.set(session, text);
      }
      const safe = !edit || drafts.kept(session);
      if (safe) await mac.remove(item.id);
      held.get(address)?.items.delete(item.id);
      return over(edit ? "It’s in the message box." : "Removed.", safe);
    } catch (error) {
      return over(statusOf(error) === 409 ? "That message has gone, or is on its way." : "Not confirmed. Check the list before trying again.", false);
    }
  }

  return {
    state,
    seen,
    write,
    send,
    takeBack,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
export type Deliveries = ReturnType<typeof deliveries>;
