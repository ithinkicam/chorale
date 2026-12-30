// What happens to a message and its draft, by the phone page's rules in mobile/phone.js. A draft is let go only once
// the Mac has said it has the words. It holds one record for each singer, outside React, so leaving
// a conversation while a message is on its way and coming back can't send it a second time.
import { handedOver, queueFrom, sentNotice } from "../../../../../../mobile/queue.js";
import { nameToRepeat, settle } from "../../../../../../mobile/photos/unsure.js";
import type { Left } from "../../../stand";
import { answerErrorNotice, outcomeNotice, requestFrom, stopFrom } from "../approvals/model.js";
import type { ApprovalRequest, UsageStop } from "../approvals/types";
import { interruptErrorNotice, interruptFrom, interruptNotice } from "./interrupt/model.js";
import type { InterruptResult, InterruptState, OutgoingInterrupt } from "./interrupt/types";
import type { Drafts } from "./drafts";
import { isImageId, isValidJpegDataUrl, MAX_PHOTOS, sameImages } from "../photos/encode.js";
import { EMPTY_PHOTO_DRAFT, photoDrafts } from "../photos/store.js";
import type { PhotoDrafts } from "../photos/types";

export type Waiting = { id: string; text: string; photos: number; sending: boolean; handed?: true; why: string };
export type Queue = { waiting: Waiting[]; aside: Waiting[]; received: string[]; note: string; problem: string; landed: Record<string, string> };
export type Line = { id?: string; by: string; text: string; pictures?: number; images?: string[]; note?: true; stop?: true; gap?: true };
export type Talk = {
  toolCount?: number;
  name: string; status: string; transcript: boolean; face: string | null; turns: Line[];
  key: string; draftKey: string | null; canSend: boolean; canQueue: boolean; canSendAnyway?: boolean;
  readOnly: boolean; terminalOnly: boolean; stopped: boolean; stop?: UsageStop | null; request?: ApprovalRequest | null;
  interrupt?: InterruptState | null;
  photos?: boolean; queue: Queue; left?: Left | null;
};
export type Outgoing = { key: string; draftKey: string; id: string; text: string; images?: string[]; queue?: true; orQueue?: true; anyway?: true };
export type OutgoingAnswer = { key: string; id: string; answer: { request: string; choice: number } };
export type { OutgoingInterrupt };
/** Each of these throws the status the Mac refused with, or something else when no answer came. */
export type Mac = {
  read: (address: string, signal: AbortSignal) => Promise<Talk>;
  send: (address: string, message: Outgoing) => Promise<{ landed?: string; queued?: boolean }>;
  answer?: (address: string, message: OutgoingAnswer) => Promise<{ outcome?: string }>;
  interrupt?: (address: string, message: OutgoingInterrupt) => Promise<InterruptResult>;
  edit: (id: string) => Promise<{ text: string; images: string[] }>;
  remove: (id: string) => Promise<unknown>;
};
/** `delivered` counts the messages known to have reached the singer while the page was open. `queueing` stays true while a queued send is in flight so a poll cannot show the item before the draft clears. `settling` holds a request ID just answered until a fresh poll replaces it. */
export type State = { session: string | null; busy: boolean; queueing: boolean; notice: string; delivered: number; settling: string | null };

/**
 * For every live query and mutation. Left alone, TanStack Query holds a send while the phone is offline and sends it
 * by itself later, and holds a look without saying the Mac is out of reach. Nothing here is ever retried or resumed.
 */
export const unattended = { networkMode: "always", retry: false } as const;

/** Words to begin a message with, and the singer they are for. */
export type Start = { name: string; text: string };

const quiet: State = { session: null, busy: false, queueing: false, notice: "", delivered: 0, settling: null };
export const statusOf = (error: unknown) => (error as { status?: number } | null)?.status ?? 0;

function withCheckedImages(turn: Line): Line {
  if (!Array.isArray(turn.images)) return turn;
  const ids = turn.images.filter(isImageId);
  return ids.length ? { ...turn, images: ids } : { ...turn, images: undefined };
}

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
  const stop = stopFrom(read.stop);
  const stopped = !!stop || read.stopped === true;
  // Read-only (Antigravity) and no-transcript (folder trust) local agents can still answer permission prompts.
  const request = (read.terminalOnly !== true && !stopped && read.status === "blocked" ? requestFrom(read.request) : null) as ApprovalRequest | null;
  const interrupt = open && !stopped && read.status === "working" ? interruptFrom(read.interrupt) : null;
  return {
    ...read,
    turns: read.turns.map(withCheckedImages),
    stopped,
    stop,
    request,
    interrupt,
    canSend: open && read.canSend === true && read.status !== "blocked",
    canQueue: open && read.canQueue === true,
    canSendAnyway: open && stopped && read.canSendAnyway === true && read.status !== "blocked",
    photos: read.photos === true,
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

export function deliveries(
  mac: Mac,
  drafts: Drafts,
  newId = () => crypto.randomUUID() as string,
  photos: PhotoDrafts = photoDrafts(),
) {
  const states = new Map<string, State>();
  const lastSeen = new Map<string, { status: string; stopped: boolean }>();
  const keepOverPause = new Set<string>();
  const held = new Map<string, { at: number; items: Map<string, unknown> }>();
  /** Names of messages meant to go straight there, whose answer hasn't come. */
  const direct = new Set<string>();
  const unsurePhotos = new Map<string, { id: string; text: string; images: string[] }>();
  let start: ({ address: string } & Start) | null = null;
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((listener) => listener());
  const state = (address: string) => states.get(address) ?? quiet;
  const photosAt = (address: string) => {
    const session = state(address).session;
    return session ? photos.get(session) : EMPTY_PHOTO_DRAFT;
  };
  photos.subscribe(tell);
  const unanswered = (session: string) => ({ own: unsurePhotos.get(session) ?? null, shared: drafts.unsure(session) });
  const inBox = (session: string) => ({ text: drafts.get(session), ...photos.get(session) });
  function change(address: string, next: Partial<State>) {
    states.set(address, { ...state(address), ...next });
    tell();
  }

  /** Puts a start in the box, for a session the Mac has just named. Nothing she wrote is replaced, and nothing goes by itself. */
  function placeStart(address: string, talk: Talk, session: string) {
    const { busy, notice } = state(address);
    if (start?.address !== address || busy || talk.terminalOnly || talk.readOnly || !talk.transcript) return;
    const { name, text } = start;
    start = null;
    const { images, loading } = photos.get(session);
    const say = (words: string) => change(address, { notice: (notice.endsWith("not carried over.") ? notice + " " : "") + words });
    if (talk.name !== name) say(`This is ${talk.name} now, not ${name}, so nothing was put in the box.`);
    else if (drafts.get(session) !== text && (drafts.get(session) || drafts.unsure(session) || images.length || loading))
      say("You’d already started a message here, so it was left alone. You can copy the project’s words from its page.");
    else {
      drafts.set(session, text);
      say("The project is in the box. Change it as you like. Nothing goes until you send it.");
    }
  }

  /** A fresh look at the conversation. Only a session the Mac has just named may take over the box. */
  function seen(address: string, talk: Talk) {
    const { session, notice, busy, settling } = state(address);
    const was = lastSeen.get(address);
    lastSeen.set(address, { status: talk.status, stopped: talk.stopped });
    const now = talk.draftKey;
    const newlyPaused =
      !busy &&
      !!was &&
      ((talk.status === "blocked" && was.status !== "blocked") || (talk.stopped && !was.stopped));
    if (now && session && now !== session) {
      held.delete(address);
      const hadDraft = drafts.get(session) || photos.get(session).images.length || photos.get(session).loading;
      if (hadDraft) keepOverPause.add(address);
      else keepOverPause.delete(address);
      change(address, {
        session: now,
        settling: null,
        notice: hadDraft ? `${talk.name}’s session changed. Your earlier draft was not carried over.` : "",
      });
    } else if (now && !session) change(address, { session: now });
    else if (settling && (talk.status !== "blocked" || talk.request?.id !== settling || talk.request?.answered === true))
      change(address, { settling: null });
    else if (newlyPaused && notice && !keepOverPause.has(address)) change(address, { notice: "" });
    // No key means the session isn't known for now, so the last real one stays.
    if (!now) return;
    drafts.remember(now, address);
    placeStart(address, talk, now);
    const waits = held.get(address) ?? { at: 0, items: new Map() };
    held.set(address, waits);
    const { arrived, landed } = handedOver(waits, talk.queue, talk.turns);
    if (arrived) change(address, { delivered: state(address).delivered + 1 });
    if (arrived && !talk.queue.waiting.length && notice === "Queued.") change(address, { notice: sentNotice(landed, talk.name) });
    // Its answer was lost, but the Mac says it has the message.
    const asked = unanswered(now), done = busy ? null : settle(asked, talk.queue.received, inBox(now));
    if (!done) return;
    if (done.own) unsurePhotos.delete(now);
    if (done.shared) drafts.setUnsure(now, null);
    if (!done.text) drafts.set(now, "");
    if (!done.left) photos.clear(now);
    // One that went straight there is on no list.
    const { id, text } = (done.own ? asked.own : asked.shared)!;
    const went = direct.delete(id) && ![...talk.queue.waiting, ...talk.queue.aside].some((item) => item.text === text);
    change(address, { notice: done.left ? `The earlier message was ${went ? "sent" : "queued"}. This draft is kept.` : went ? "Sent." : "Queued." });
  }

  /** What she types. An old notice is about other words, so it goes. */
  function write(address: string, text: string) {
    const { session, busy, notice } = state(address);
    if (!session) return;
    drafts.set(session, text);
    keepOverPause.delete(address);
    if (!busy && notice) change(address, { notice: "" });
  }

  /** Attaches picked or pasted image files to the active session only. */
  function attach(address: string, files: Iterable<File>) {
    const { session, busy, notice } = state(address);
    if (!session || busy) return;
    photos.add(session, files);
    if (notice) change(address, { notice: "" });
  }

  /** Removes one attached photo from the active session. */
  function removePhoto(address: string, index: number) {
    const { session, busy } = state(address);
    if (!session || busy) return;
    photos.removeAt(session, index);
  }

  /** Sends this session's draft, queues it, or sends through a usage stop when `anyway` is true. True once the Mac has taken it. */
  async function send(address: string, talk: Talk, anyway = false) {
    const { draftKey, key, name } = talk;
    const { busy, session } = state(address);
    const later = !anyway && talk.canQueue;
    // The session on the page must be the one whose draft is in the box.
    if (busy || !draftKey || draftKey !== session || !(anyway ? talk.canSendAnyway : later || talk.canSend)) return false;
    const text = drafts.get(draftKey);
    const { images, loading } = photos.get(draftKey);
    if (loading || (!text.trim() && !images.length) || unsendable(text) || (images.length && talk.photos !== true)) return false;
    // The same message tried again keeps its name, so the Mac takes it once.
    const id = (later && nameToRepeat(unanswered(draftKey), inBox(draftKey))) || newId();
    if (!anyway) {
      drafts.setUnsure(draftKey, { id, text, ...(images.length && { photos: images.length }) });
      if (images.length) unsurePhotos.set(draftKey, { id, text, images });
      else unsurePhotos.delete(draftKey);
    }
    if (!later && !anyway) direct.add(id);
    keepOverPause.delete(address);
    change(address, { busy: true, queueing: later, notice: later ? "Queueing…" : "Sending…" });
    const moved = () => state(address).session !== draftKey;
    const forget = () => (drafts.setUnsure(draftKey, null), unsurePhotos.delete(draftKey), direct.delete(id));
    try {
      const message: Outgoing = {
        key,
        draftKey,
        id,
        text,
        ...(images.length && { images }),
        ...(later && { queue: true as const }),
        // The singer may begin another turn before this arrives. It then waits for that one, and the page says so.
        ...(!later && !anyway && { orQueue: true as const }),
        ...(anyway && { anyway: true as const }),
      };
      const reply = await mac.send(address, message), waits = later || reply?.queued === true;
      forget();
      if (drafts.get(draftKey) === text) drafts.set(draftKey, "");
      if (sameImages(photos.get(draftKey).images, images)) photos.clear(draftKey);
      change(address, {
        busy: false,
        queueing: false,
        ...(!waits && !moved() && { delivered: state(address).delivered + 1 }),
        notice: waits ? (moved() ? "Queued for the earlier session." : "Queued.") : sentNotice(reply?.landed, name, moved()),
      });
      return true;
    } catch (error) {
      // Turned down is an answer. Only silence, or a Mac that wasn't sure, leaves something to find out.
      if (!later && !anyway && statusOf(error) >= 400 && statusOf(error) < 500) forget();
      keepOverPause.add(address);
      change(address, { busy: false, queueing: false, notice: (moved() ? "Earlier session: " : "") + refusal(error, later) });
      return false;
    }
  }

  /** Answers the exact permission request on screen once. Shares `busy` with sending so neither can race the other. */
  async function answer(address: string, talk: Talk, requestId: string, choice: number) {
    const { busy, session, settling } = state(address);
    const { draftKey, key, name, request } = talk;
    const label = request?.choices[choice];
    const sessionMatches = draftKey ? draftKey === session : !talk.transcript;
    if (
      !mac.answer ||
      busy ||
      !sessionMatches ||
      talk.terminalOnly ||
      talk.stopped ||
      talk.status !== "blocked" ||
      !request ||
      request.answered ||
      request.id !== requestId ||
      request.id === settling ||
      !label
    )
      return false;
    keepOverPause.delete(address);
    change(address, { busy: true, queueing: false, notice: "Answering…" });
    // With no conversation yet, one may start while this is answered. That is the same singer going on.
    const moved = () => !!draftKey && state(address).session !== draftKey;
    try {
      const reply = await mac.answer(address, { key, id: newId(), answer: { request: request.id, choice } });
      const settled = reply?.outcome !== "waiting";
      change(address, {
        busy: false,
        notice: (moved() ? "Earlier session: " : "") + outcomeNotice(reply?.outcome, label, name),
        ...(settled && !moved() && { settling: request.id }),
      });
      return settled;
    } catch (error) {
      change(address, { busy: false, notice: (moved() ? "Earlier session: " : "") + answerErrorNotice(error) });
      return false;
    }
  }

  /** Stops a verified working turn once without touching drafts, photos, or auto-sending queued messages. */
  async function interrupt(address: string, talk: Talk) {
    const { busy, session } = state(address);
    const { draftKey, key, name, interrupt: target } = talk;
    if (
      !mac.interrupt ||
      busy ||
      !draftKey ||
      draftKey !== session ||
      talk.readOnly ||
      talk.terminalOnly ||
      !talk.transcript ||
      talk.stopped ||
      talk.status !== "working" ||
      !target
    )
      return false;
    const handedCount = talk.queue.waiting.filter((item) => item.handed === true).length;
    const holdableCount = talk.queue.waiting.filter((item) => !item.sending && item.handed !== true).length;
    keepOverPause.add(address);
    change(address, { busy: true, queueing: false, notice: "Stopping…" });
    const moved = () => state(address).session !== draftKey;
    try {
      const reply = await mac.interrupt(address, { key, draftKey, id: newId(), turn: target.turn });
      const held = typeof reply?.held === "boolean" ? reply.held : holdableCount > 0;
      change(address, {
        busy: false,
        notice: (moved() ? "Earlier session: " : "") + interruptNotice(reply?.outcome, name, { held, handed: handedCount > 0 }),
      });
      return true;
    } catch (error) {
      change(address, {
        busy: false,
        notice: (moved() ? "Earlier session: " : "") + interruptErrorNotice(error),
      });
      return false;
    }
  }

  /** Edit puts a waiting message back in the box. The Mac keeps it, unsent, until the words are saved here. True once it is off the list. */
  async function takeBack(address: string, item: Waiting, edit: boolean) {
    const { busy, session } = state(address);
    if (busy || !session) return false;
    const currentPhotos = photos.get(session);
    if (edit && (drafts.get(session).trim() || currentPhotos.images.length || currentPhotos.loading)) {
      change(address, { notice: "Send or clear this draft first." });
      return false;
    }
    keepOverPause.delete(address);
    change(address, { busy: true, notice: "" });
    const over = (notice: string, off: boolean) => {
      change(address, { busy: false, notice });
      return off;
    };
    try {
      if (edit) {
        const { text, images = [] } = await mac.edit(item.id);
        // Someone else is here now, so it stays on the Mac under the session it was for.
        if (state(address).session !== session) return over("The session changed, so that message wasn’t moved.", false);
        // Moving it takes it off the Mac, so nothing is moved unless all of it can be.
        if (images.length > MAX_PHOTOS || !images.every(isValidJpegDataUrl)) return over("A photo couldn’t be read, so that message wasn’t moved.", false);
        drafts.set(session, text);
        photos.restore(session, images);
      }
      const safe = !edit || drafts.kept(session);
      if (safe) await mac.remove(item.id);
      held.get(address)?.items.delete(item.id);
      return over(edit ? "It’s in the message box." : "Removed.", safe);
    } catch (error) {
      return over(statusOf(error) === 409 ? "That message has gone, or is on its way." : "Not confirmed. Check the list before trying again.", false);
    }
  }

  /** What leaving this page would lose: a message without its answer yet, and photos, which are never stored. */
  const unsent = () => ({ sending: [...states.values()].some(({ busy }) => busy), photos: photos.held(), memoryOnly: drafts.memoryOnly() });

  return {
    state,
    unsent,
    /** Keeps a start for the next look at this singer. */
    begin: (address: string, words: Start) => void (start = { address, ...words }),
    /** She left before it could be put in the box. */
    forgetStart: (address: string) => void (start?.address === address && (start = null)),
    photos: photosAt,
    seen,
    write,
    attach,
    removePhoto,
    send,
    answer,
    interrupt,
    takeBack,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
export type Deliveries = ReturnType<typeof deliveries>;
