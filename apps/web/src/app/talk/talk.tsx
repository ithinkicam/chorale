// A real conversation that can be answered. The rules for what goes, and when a draft is let go, are in the delivery module.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, useMemo, type FormEvent, type ReactNode, type RefObject } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpIcon, CheckIcon, ListChecksIcon, LoaderCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessageScroller } from "@/components/ui/message-scroller";
import { countWords, placeWords, waitingWords } from "../../../../../mobile/queue.js";
import { createPortal } from "react-dom";
import { StandButton, StandLedge, standLink, StandProvider } from "../../stand";
import { faceUrl } from "../face";
import { Files } from "../reader/files";
import { Refused, trouble, useSteady } from "../live-adapter";
import { Actor, type Stage } from "../nook/activity";
import { NookFigure, useNook, type DeliveryEvent, type NookPlacement } from "../nook";
import { useWordsOnly } from "../preferences";
import { ALOUD_SAMPLE_ID, ReadAloudButton, type ReadAloudState } from "./aloud";
import { ApprovalCard } from "./approvals";
import { StopButton } from "./delivery/interrupt";
import { deliveries, unattended, unsendable, type Line, type Talk as Conversation, type Waiting } from "./delivery";
import { draftsIn } from "./delivery/drafts";
import { followConversation, mac, readTalkImage } from "./mac";
import { MessageBody } from "./markdown";
import { AttachButton, PhotoTray, TranscriptPhotos } from "./photos";
import { Thread } from "./thread";

const drafts = draftsIn(
  (() => {
    try {
      return localStorage;
    } catch {
      return undefined;
    }
  })(),
);
const mail = deliveries(mac, drafts);
export const { unsent, begin } = mail;

/** The session shown at this address, once the Mac has named it. */
export function useConversationAt(address: string | undefined) {
  return useSyncExternalStore(mail.subscribe, () => (address ? mail.state(address).session : null));
}

/** The name the open conversation itself gives, read from what is already here. It never asks the Mac. */
export const useNameAt = (address: string | undefined) =>
  useQuery({ ...unattended, queryKey: ["talk", address], enabled: false, gcTime: 0, select: (talk: Conversation) => talk.name }).data;

function useTalk(address: string) {
  const client = useQueryClient();
  const queryKey = ["talk", address];
  const catchUp = useRef({ address, until: 0 });
  const { data, error } = useSteady(useQuery<Conversation>({
    ...unattended, queryKey, gcTime: 0, staleTime: 0, refetchInterval: ({ state }) => {
      if (state.error) return 4000;
      // The harness can acknowledge a send before it writes the transcript.
      if (catchUp.current.address === address && Date.now() < catchUp.current.until) return 500;
      return state.data?.status === "working" ? 1500 : 4000;
    },
    queryFn: async ({ signal }) => {
      const talk = await mac.read(address, signal);
      signal.throwIfAborted();
      mail.seen(address, talk);
      return talk;
    },
  }));
  const { session, busy, queueing, notice, delivered, settling } = useSyncExternalStore(mail.subscribe, () => mail.state(address));
  const liveSession = data?.transcript && !data.readOnly && !data.terminalOnly ? data.draftKey : null;
  useEffect(() => {
    if (!liveSession || typeof EventSource === "undefined") return;
    const key = ["talk", address];
    let dirty = false, running = false, closed = false;
    const refresh = async () => {
      dirty = true;
      if (running || closed) return;
      running = true;
      do {
        dirty = false;
        const alreadyReading = client.isFetching({ queryKey: key }) > 0;
        await client.invalidateQueries({ queryKey: key }, { cancelRefetch: false });
        // A read begun before this hint may have missed it.
        if (alreadyReading && !closed && !dirty) await client.invalidateQueries({ queryKey: key }, { cancelRefetch: false });
      } while (dirty && !closed);
      running = false;
    };
    const stop = followConversation(address, refresh);
    return () => { closed = true; stop(); };
  }, [address, client, liveSession]);
  const photos = useSyncExternalStore(mail.subscribe, () => mail.photos(address));
  const draft = useSyncExternalStore(drafts.subscribe, () => (session ? drafts.get(session) : ""));
  useEffect(() => {
    const follow = (event: StorageEvent) => drafts.changedElsewhere(event.key);
    // Going back can bring this page out of storage as it was, having heard nothing since.
    const back = () => drafts.changedElsewhere(null);
    addEventListener("storage", follow);
    addEventListener("pageshow", back);
    return () => {
      removeEventListener("storage", follow);
      removeEventListener("pageshow", back);
    };
  }, []);
  useEffect(() => () => mail.forgetStart(address), [address]);
  // No scope: a second tap must be refused by the delivery module, where a scope would line it up to go next.
  const { mutateAsync: act, isPending, variables } = useMutation({
    ...unattended,
    mutationKey: queryKey,
    mutationFn: ({ item, edit = false, anyway = false, answer, stop = false }: { item?: Waiting; edit?: boolean; anyway?: boolean; answer?: { requestId: string; choice: number }; stop?: boolean }) =>
      item ? mail.takeBack(address, item, edit)
        : answer ? mail.answer(address, data!, answer.requestId, answer.choice)
          : stop ? mail.interrupt(address, data!)
            : mail.send(address, data!, anyway),
    async onSuccess(done, { item, answer, stop }) {
      if (done && !item && !answer && !stop) catchUp.current = { address, until: Date.now() + 4000 };
      // A look asked for before Cami acted would put the old list or request back, so it is dropped.
      await client.cancelQueries({ queryKey });
      const without = (list: Waiting[]) => list.filter(({ id }) => id !== item?.id);
      if (done && item)
        client.setQueryData<Conversation>(queryKey, (was) => was && { ...was, queue: { ...was.queue, waiting: without(was.queue.waiting), aside: without(was.queue.aside) } });
      void client.invalidateQueries({ queryKey });
    },
  });
  return {
    stopping: isPending && variables?.stop === true,
    talk: data, error, busy, queueing, notice, draft, photos, session, delivered, settling,
    write: (text: string) => mail.write(address, text),
    attach: (files: File[]) => mail.attach(address, files),
    removePhoto: (index: number) => mail.removePhoto(address, index),
    kept: !session || drafts.kept(session),
    send: (anyway = false) => act({ anyway }),
    answer: (requestId: string, choice: number) => act({ answer: { requestId, choice } }),
    stop: () => act({ stop: true }),
    takeBack: (item: Waiting, edit: boolean) => act({ item, edit }),
    onDenied: () => void client.invalidateQueries({ queryKey }),
  };
}

function WaitingList({
  talk,
  session,
  busy,
  queueing,
  takeBack,
  onSummaryPress,
  onOpenChange,
}: {
  talk: Conversation;
  session: string | null;
  busy: boolean;
  queueing: boolean;
  takeBack: (item: Waiting, edit: boolean) => unknown;
  onSummaryPress?: () => void;
  onOpenChange?: (open: boolean) => void;
}) {
  const { aside, note } = talk.queue;
  // The server assigns its own waiting-item id, so a poll can carry an in-flight message before its POST resolves
  // and clears the draft. Keep only items that were already visible until the POST finishes.
  // Start unset so remounting while queueing is still true shows whatever is already on the Mac instead of nothing.
  const shown = useRef<{ session: string | null; ids: Set<string> } | null>(null);
  if (!queueing || shown.current?.session !== session) {
    shown.current = { session, ids: new Set(talk.queue.waiting.map((item) => item.id)) };
  }
  const visible = shown.current.ids;
  const waiting = queueing ? talk.queue.waiting.filter((item) => visible.has(item.id)) : talk.queue.waiting;
  // When the list moves, another message may be under a finger that is still tapping.
  const order = [...aside, ...waiting].map((item) => item.id).join();
  const [settled, setSettled] = useState(order);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(order), 700);
    return () => clearTimeout(timer);
  }, [order]);
  const empty = !waiting.length && !aside.length;
  useEffect(() => {
    if (empty) onOpenChange?.(false);
  }, [empty, onOpenChange]);
  if (empty) return null;
  const row = (item: Waiting, place: string) => (
    <li key={item.id} className="flex flex-wrap items-center gap-2 border-t border-border py-2" inert={settled !== order}>
      <p className="min-w-0 flex-1 basis-40 break-words whitespace-pre-wrap">
        <span className="block text-sm text-muted-foreground">{place}</span>
        {item.text}
        {!!item.photos && <span className="block text-muted-foreground">{item.photos === 1 ? "Has 1 photo." : `Has ${item.photos} photos.`}</span>}
      </p>
      {!item.sending && <Button variant="outline" className="h-auto min-h-[44px]" disabled={busy} aria-label={`Edit: ${item.text.slice(0, 80) || "photo message"}`} onClick={() => takeBack(item, true)}>Edit</Button>}
      {!item.sending && <Button variant="outline" className="h-auto min-h-[44px]" disabled={busy} aria-label={`Remove: ${item.text.slice(0, 80) || "photo message"}`} onClick={() => takeBack(item, false)}>Remove</Button>}
    </li>
  );
  return (
    <details
      className="max-h-[30cqh] shrink-0 min-h-[44px] overflow-y-auto border-t border-border px-3"
      onToggle={(event) => onOpenChange?.((event.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="flex min-h-[44px] cursor-pointer items-center" onPointerDown={onSummaryPress}>{countWords(waiting.length, aside.length)}</summary>
      {!!aside.length && <p>Not sent. These won’t go by themselves.</p>}
      <ul>{aside.map((item) => row(item, item.why))}</ul>
      {!!waiting.length && <p>{waitingWords(waiting, note, talk.name)}</p>}
      <ul>{waiting.map((item, i) => row(item, placeWords(item, i, talk.name)))}</ul>
    </details>
  );
}

/** Why the box is hard-closed and cannot accept words at all. */
function hardClosed(talk: Conversation, canAnswerRequest = false) {
  if (!talk.terminalOnly && !talk.transcript)
    return canAnswerRequest
      ? "No conversation yet. You can still answer the request above."
      : `Can’t find ${talk.name}’s conversation. Use the terminal instead.`;
  if (talk.terminalOnly) return `${talk.name} can only be answered in the terminal.`;
  if (talk.readOnly)
    return canAnswerRequest
      ? "You can read here, not send messages. You can still answer the request above."
      : `You can read ${talk.name} here, but not send.`;
  return "";
}

/** Why the singer is paused right now (yields to fresh action notices from answering or sending). */
function pausedBecause(talk: Conversation, settling: string | null) {
  if (talk.stopped) return talk.canSendAnyway ? `${talk.name} is out of usage just now. You can send anyway.` : `${talk.name} is out of usage just now.`;
  if (talk.status === "blocked") {
    const active = talk.request && talk.request.id !== settling ? talk.request : null;
    if (active?.answered) return `${talk.name} is waiting.`;
    return `${talk.name} is waiting for an answer.`;
  }
  return "";
}

// Longer notices explain what happened or where the message went. Keep those visible.
function deliveryMark(notice: string) {
  switch (notice) {
    case "Sending…": case "Queueing…": return "pending";
    case "Sent.": return "sent";
    case "Queued.": return "queued";
    default: return null;
  }
}

function doing(talk: Conversation, settling: string | null) {
  if (talk.status === "blocked" && !talk.stopped && talk.request && talk.request.id !== settling && talk.request.choices.length && !talk.request.answered)
    return `${talk.name}: Asking.`;
  if (!talk.canSend && !talk.canQueue) return `${talk.name} can’t take a message just now.`;
  return `${talk.name}: ${talk.status}.`;
}

/** Puts the keyboard's place back near where it was when the control that had it goes or closes. */
function useKeptPlace(box: RefObject<HTMLDivElement | null>) {
  const last = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const follow = (event: FocusEvent) => (last.current = box.current?.contains(event.target as Node) ? (event.target as HTMLElement) : null);
    document.addEventListener("focusin", follow);
    return () => document.removeEventListener("focusin", follow);
  }, [box]);
  useEffect(() => {
    const was = last.current, now = document.activeElement;
    if (!was || (now !== document.body && now !== was)) return;
    if (was.isConnected && !was.matches(":disabled") && !was.closest("[inert]")) return;
    last.current = null;
    box.current?.querySelector<HTMLElement>("summary, [role=status]")?.focus({ preventScroll: true });
  });
}

type Open = Omit<ReturnType<typeof useTalk>, "error"> & {
  talk: Conversation;
  trouble: string | null;
  address: string;
  bar: HTMLElement | null;
  keyboard: boolean;
  aloud: ReadAloudState;
};

const isAgentTurn = (turn: Line) => turn.by !== "Cami" && !turn.note && !turn.stop && !turn.gap;

const drawMessage = ({ by, text, note }: { by: string; text: string; note?: true }) => (
  <MessageBody text={text} isUser={by === "Cami" || !!note} />
);

function OpenTalk({ talk, trouble: offline, address, bar, aloud, ...now }: Open) {
  const viewport = useRef<HTMLDivElement>(null), form = useRef<HTMLFormElement>(null), under = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const portrait = useRef<HTMLImageElement>(null);
  const [file, setFile] = useState<{path: string; session: string} | null>(null);
  const [wordsOnly] = useWordsOnly(now.session);
  const closed = talk.terminalOnly || talk.readOnly || !talk.transcript || !now.session;
  // The same function from one look to the next, or every link and code block in the messages would be made again.
  const openFile = useCallback((path: string) => now.session && setFile({ path, session: now.session }), [now.session]);
  // A file closed by a change of singer stays closed, even if the first one comes back.
  const fileOpen = !!file && file.session === now.session && !closed;
  useEffect(() => {
    if (!fileOpen) setFile(null);
  }, [fileOpen]);
  const waitingPrefix = talk.status === "blocked" ? `${talk.name} is waiting.` : undefined;
  const { turnIds, latestReply } = useMemo(() => {
    const ids = new Set<string>();
    let latest: { id: string; text: string } | null = null;
    talk.turns.forEach((turn, i) => {
      if (!isAgentTurn(turn)) return;
      const id = turn.id ?? String(i);
      ids.add(id);
      if (turn.text.trim()) latest = { id, text: turn.text };
    });
    return { turnIds: ids, latestReply: latest as { id: string; text: string } | null };
  }, [talk.turns]);
  // Stop playback when the turn being read disappears or this conversation unmounts.
  useEffect(() => {
    if (aloud.readingId && aloud.readingId !== ALOUD_SAMPLE_ID && !turnIds.has(aloud.readingId)) aloud.stop();
  }, [aloud.readingId, aloud.stop, turnIds]);
  useEffect(() => () => aloud.stop(), [aloud.stop]);
  // Blur the composer before speaking so the dictation microphone cannot hear playback.
  const blurComposer = useCallback(() => {
    if (document.activeElement === box.current) box.current?.blur();
  }, []);
  const renderActions = useCallback(
    (turn: Line, id: string) =>
      isAgentTurn(turn) ? (
        <ReadAloudButton
          aloud={aloud}
          messageId={id}
          text={turn.text}
          waitingPrefix={waitingPrefix}
          wordsOnly={wordsOnly}
          onBeforeSpeak={blurComposer}
          className="mt-1 self-start"
        />
      ) : null,
    [aloud, blurComposer, waitingPrefix, wordsOnly],
  );
  // On the box when the line above it is empty of news, and above everything when there is more to read.
  const crowded =
    !!talk.queue.waiting.length ||
    !!talk.queue.aside.length ||
    (!!now.notice && !deliveryMark(now.notice)) ||
    !!unsendable(now.draft) ||
    !!hardClosed(talk) ||
    !!pausedBecause(talk, now.settling) ||
    !!now.photos.images.length ||
    now.photos.loading ||
    !!now.photos.error ||
    (talk.status === "working" && !!talk.interrupt);
  const placement: NookPlacement = crowded ? "footer" : "compose";
  const delivery = useMemo<DeliveryEvent | null>(() => (now.delivered ? { id: now.delivered, kind: "confirmed" } : null), [now.delivered]);
  // What had arrived before this was opened is no longer news.
  const opened = useRef(now.delivered);
  const seat = useNook({
    portrait: talk.face, resolvePortrait: faceUrl, threadRef: viewport, composeRef: form, fallbackPortraitRef: portrait,
    delivery: now.delivered === opened.current ? null : delivery, wordsOnly, enabled: !closed, placement,
  });
  const stage: Stage = closed || offline || wordsOnly ? "home"
    : talk.stopped ? "asleep"
    : talk.status === "blocked" && talk.request?.choices.length && !talk.request.answered && !now.settling && !now.keyboard ? "asking"
    : talk.status === "working" ? "working" : "home";
  const foldedNote = stage === "working" && talk.queue.waiting.some(item => !item.handed && !item.sending);
  const nook = { ...seat, stage, foldedNote };
  const link = useMemo(() => standLink(address), [address]);
  const loadImage = useCallback(
    (id: string, size: "small" | "large", signal: AbortSignal) => readTalkImage(address, id, size, signal),
    [address],
  );
  const src = stage === "home" && !nook.seated && !wordsOnly ? faceUrl(talk.face) : null;
  return (
    // Only the session the Mac last named, so nothing is kept while it's unsure who is here.
    <StandProvider link={link} conversation={talk.draftKey === now.session ? now.session : null} name={talk.name} left={talk.left ?? null} viewport={viewport} draw={drawMessage}>
    {bar && createPortal(<StandButton className="h-auto min-h-[44px] min-w-[44px] px-[10px]" />, bar)}
    {fileOpen && (
      <Files start={{ agent: address, path: file.path }} onClose={() => setFile(null)} />
    )}
    <Thread
      onOpenFile={closed ? undefined : openFile}
      keep
      activity={stage === "working" && <div className="stream-work flex items-center gap-2 text-sm text-muted-foreground">
        {nook.frame && <Actor pose="working" listening={now.stopping} tools={talk.toolCount} frame={nook.frame} />}
        <span aria-hidden={now.stopping || undefined}>{now.stopping ? "Stopping…" : talk.toolCount ? `${talk.toolCount} tool ${talk.toolCount === 1 ? "call" : "calls"}` : "Working…"}</span>
      </div>}
      talk={talk}
      trouble={offline}
      viewport={viewport}
      clear={nook.seated ? nook.style : undefined}
      renderPictures={(turn) =>
        turn.images?.length ? (
          <TranscriptPhotos
            key={`${now.session ?? ""}:${turn.id ?? ""}`}
            address={address}
            by={turn.by}
            images={turn.images}
            load={loadImage}
            onDenied={now.onDenied}
          />
        ) : turn.pictures ? (
          <p className="px-3 text-muted-foreground">This picture is unavailable.</p>
        ) : null
      }
      renderActions={renderActions}
    >
      <Composer
        talk={talk}
        offline={!!offline}
        closed={closed}
        nook={nook}
        under={under}
        form={form}
        box={box}
        aloud={aloud}
        latestReply={latestReply}
        waitingPrefix={waitingPrefix}
        wordsOnly={wordsOnly}
        onBeforeSpeak={blurComposer}
        {...now}
        portrait={src && <img ref={portrait} alt="" data-slot="portrait" className="pixel shrink-0 self-start" src={src} width={36} height={36} />}
      />
    </Thread>
    </StandProvider>
  );
}

type Composing = Omit<Open, "trouble" | "address" | "bar"> & {
  offline: boolean;
  closed: boolean;
  nook: ReturnType<typeof useNook>;
  portrait: ReactNode;
  under: RefObject<HTMLDivElement | null>;
  form: RefObject<HTMLFormElement | null>;
  box: RefObject<HTMLTextAreaElement | null>;
  latestReply: { id: string; text: string } | null;
  waitingPrefix?: string;
  wordsOnly: boolean;
  onBeforeSpeak: () => void;
};

function Composer({ talk, offline, closed, nook, portrait, under, form, box, aloud, latestReply, waitingPrefix, wordsOnly, onBeforeSpeak, keyboard, ...now }: Composing) {
  const { draft, photos, busy, queueing, notice, session, settling } = now;
  const { scrollToEnd } = useMessageScroller();
  const statusLine = useRef<HTMLParagraphElement>(null);
  const focusStatus = useRef(false);
  const [boxFocused, setBoxFocused] = useState(false);
  const [waitingOpen, setWaitingOpen] = useState(false);
  const heldEmpty = useRef(false);
  const [heldBoxHeight, setHeldBoxHeight] = useState<number | null>(null);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const releaseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const releaseHold = useCallback(() => {
    clearTimeout(releaseTimer.current);
    // Defer until after click/toggle finishes so shrinking the box cannot move the summary under the lift.
    releaseTimer.current = setTimeout(() => {
      releaseTimer.current = undefined;
      setHeldBoxHeight(null);
    }, 0);
  }, []);
  const holdDraftHeight = useCallback(() => {
    clearTimeout(releaseTimer.current);
    releaseTimer.current = undefined;
    const height = box.current?.offsetHeight ?? 0;
    if (!height) return;
    heldEmpty.current = !box.current?.value;
    if (box.current) box.current.style.minHeight = `${height}px`;
    setHeldBoxHeight(height);
  }, [box]);
  useEffect(() => {
    if (heldBoxHeight === null) return;
    window.addEventListener("pointerup", releaseHold);
    window.addEventListener("pointercancel", releaseHold);
    return () => {
      window.removeEventListener("pointerup", releaseHold);
      window.removeEventListener("pointercancel", releaseHold);
    };
  }, [heldBoxHeight, releaseHold]);
  useEffect(() => () => clearTimeout(releaseTimer.current), []);
  // If the box unmounts while focused, no blur event reaches React.
  useEffect(() => {
    if (!closed) return;
    clearTimeout(blurTimer.current);
    blurTimer.current = undefined;
    setBoxFocused(false);
  }, [closed]);
  useEffect(() => () => clearTimeout(blurTimer.current), []);
  const onBox = nook.seated && nook.placement === "compose", above = nook.seated && !onBox;
  const minBoxHeight = Math.max(onBox ? nook.metrics.feet + 40 : 0, heldBoxHeight ?? 0);
  const canAttach = !closed && talk.photos === true;
  useKeptPlace(under);
  // The words belong to the session in the box, so nothing goes until the page shows that one too.
  const open = !offline && talk.draftKey === session && (talk.canSend || talk.canQueue);
  const canSubmitDraft = !busy && !photos.loading && (!!draft.trim() || !!photos.images.length) && !unsendable(draft) && (!photos.images.length || talk.photos === true);
  const ready = open && canSubmitDraft;
  const showAnyway = !closed && !offline && talk.draftKey === session && talk.canSendAnyway === true;
  const anywayReady = showAnyway && canSubmitDraft;
  const request = offline || talk.terminalOnly || talk.stopped || talk.status !== "blocked" || (talk.request && talk.request.id === settling) ? null : (talk.request ?? null);
  const canAnswerRequest = !!request && request.choices.length > 0 && !request.answered;
  const showStop = !closed && !offline && !talk.stopped && talk.status === "working" && talk.draftKey === session && !!talk.interrupt;
  const handedCount = talk.queue.waiting.filter((item) => item.handed === true).length;
  const mark = deliveryMark(notice);
  const previousMark = useRef(mark);
  const [receipt, setReceipt] = useState<string | null>(null);
  useEffect(() => {
    const previous = previousMark.current;
    previousMark.current = mark;
    if (previous === mark || (mark !== "sent" && mark !== "queued")) {
      setReceipt(null);
      return;
    }
    setReceipt(session);
    const timer = setTimeout(() => setReceipt(null), 1250);
    return () => clearTimeout(timer);
  }, [mark, session]);
  const feedback = mark === "pending" || (session && receipt === session && !ready) ? mark : null;
  // Keep action notices (such as an answer outcome or failure) visible on read-only and no-transcript conversations.
  const closedNotice = !talk.terminalOnly && (talk.readOnly || !talk.transcript) && !mark && notice;
  const said =
    closedNotice ||
    hardClosed(talk, canAnswerRequest) ||
    unsendable(draft) ||
    (photos.loading && "Preparing photo…") ||
    aloud.trouble ||
    (!mark && notice) ||
    pausedBecause(talk, settling) ||
    photos.error ||
    talk.queue.problem ||
    (now.kept ? "" : "This device can’t save drafts, so this one goes when the page closes.");
  const resting = !said && (nook.stage === "working" || !settling && (talk.canSend || talk.canQueue) && ["idle", "done"].includes(talk.status));
  const hideStatus = !showStop && ((keyboard && photos.images.length > 0 && !said) || (resting && (keyboard || boxFocused || !latestReply)));
  const readingLatest = !!latestReply && aloud.readingId === latestReply.id;
  // Matches mobile/phone.js: Read latest reply yields only to the focused box, keyboard, or open waiting list.
  const hideLatest = boxFocused || keyboard || waitingOpen;
  const submitting = useRef(false);
  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!ready || submitting.current) return;
    submitting.current = true;
    try {
      aloud.stop();
      if ((await now.send(false)) && talk.canSend && !talk.canQueue) scrollToEnd({ behavior: "auto" });
    } finally {
      submitting.current = false;
    }
  }
  async function sendAnyway() {
    if (!anywayReady) return;
    aloud.stop();
    if (await now.send(true)) scrollToEnd({ behavior: "auto" });
  }
  async function choose(requestId: string, choice: number) {
    aloud.stop();
    focusStatus.current = true;
    await now.answer(requestId, choice);
  }
  async function stopTurn() {
    aloud.stop();
    focusStatus.current = true;
    await now.stop();
  }
  useEffect(() => {
    if (!focusStatus.current || busy) return;
    focusStatus.current = false;
    const active = document.activeElement;
    if (active !== box.current && (!active || active === document.body || !active.isConnected || under.current?.contains(active)))
      statusLine.current?.focus({ preventScroll: true });
  }, [busy, notice, settling, box, under]);
  async function takeBack(item: Waiting, edit: boolean) {
    if (edit && (draft.trim() || photos.images.length || photos.loading)) {
      await now.takeBack(item, edit);
      return;
    }
    aloud.stop();
    if ((await now.takeBack(item, edit)) && edit) box.current?.focus({ preventScroll: true });
  }
  return (
    <div ref={under} className={`conversation-dock relative flex shrink-0 flex-col ${above ? "chorale-nook-footer border-t border-border" : ""}`} style={above ? nook.style : undefined}>
      {above && <NookFigure nook={nook} />}
      {/* The box needs the room the keyboard takes. */}
      <div className={keyboard ? "hidden" : "contents"}>
      <ApprovalCard
        peek={nook.stage === "asking" && nook.frame && <Actor pose="asking" frame={nook.frame} />}
        request={request}
        blocked={talk.status === "blocked" && !settling}
        stopped={talk.stopped}
        closed={talk.terminalOnly}
        offline={offline}
        name={talk.name}
        busy={busy}
        onBeforeAnswer={aloud.stop}
        onChoose={(choice) => request && void choose(request.id, choice)}
      />
      <WaitingList talk={talk} session={session} busy={busy || offline} queueing={queueing} takeBack={takeBack} onSummaryPress={holdDraftHeight} onOpenChange={setWaitingOpen} />
      </div>
      <form ref={form} onSubmit={submit} className={`conversation-form relative flex shrink-0 flex-wrap items-end gap-[8px] border-t p-[8px] ${nook.seated ? "border-transparent" : "border-border"}`}>
        {/* Photos and the keyboard leave no room to say only that the singer is idle, though Stop reading always stays. */}
        <div className={hideStatus && !readingLatest ? "sr-only" : "flex w-full items-center gap-2"}>
        {!hideStatus && portrait}
        <div className={`flex min-w-0 flex-1 flex-wrap items-center gap-2 ${onBox ? "chorale-nook-beside" : ""}`} style={onBox ? nook.style : undefined}>
          <p ref={statusLine} role="status" tabIndex={-1} className={hideStatus || resting || (now.stopping && nook.stage === "working" && said === "Stopping…") ? "sr-only" : "min-h-6 min-w-0 flex-1 basis-[140px] px-1 text-sm text-muted-foreground"}>
            {said || doing(talk, settling)}
          </p>
          {showStop && (
            <StopButton
              name={talk.name}
              busy={busy}
              handedCount={handedCount}
              onBeforeStop={aloud.stop}
              onStop={() => void stopTurn()}
              className="min-w-0 max-w-full"
            />
          )}
          {latestReply && (
            <ReadAloudButton
              aloud={aloud}
              messageId={latestReply.id}
              text={latestReply.text}
              waitingPrefix={waitingPrefix}
              latest
              crowded={hideLatest}
              wordsOnly={wordsOnly}
              onBeforeSpeak={onBeforeSpeak}
              className="shrink-0"
            />
          )}
        </div>
        </div>
        {showAnyway && (
          <Button
            type="button"
            variant="outline"
            focusableWhenDisabled
            disabled={!anywayReady}
            className="h-auto min-h-[44px] w-full border-accent text-accent aria-disabled:opacity-50"
            onClick={() => void sendAnyway()}
          >
            Send anyway
          </Button>
        )}
        {!closed && (
          <>
            <PhotoTray images={photos.images} disabled={busy} onRemove={now.removePhoto} />
            <div data-empty={(heldBoxHeight === null ? !draft : heldEmpty.current) || undefined} className={`message-box w-full ${onBox ? "chorale-nook-root" : ""}`} style={onBox ? nook.style : undefined}>
              {onBox && <NookFigure nook={nook} />}
              {canAttach && <AttachButton disabled={busy || !open} count={photos.images.length} onSelect={now.attach} />}
              <textarea ref={box} aria-label={`Message ${talk.name}`} placeholder="Message" rows={1} value={draft} readOnly={busy}
                onFocus={() => {
                  clearTimeout(blurTimer.current);
                  blurTimer.current = undefined;
                  aloud.stop();
                  setBoxFocused(true);
                }}
                onBlur={() => {
                  clearTimeout(blurTimer.current);
                  blurTimer.current = setTimeout(() => {
                    blurTimer.current = undefined;
                    setBoxFocused(false);
                  }, 300);
                }}
                onChange={(event) => {
                  aloud.stop();
                  now.write(event.target.value);
                }}
                onPaste={(event) => {
                  const files = [...(event.clipboardData?.files ?? [])].filter((file) => file.type.startsWith("image/"));
                  if (!files.length) return;
                  event.preventDefault();
                  if (canAttach && open && !busy) now.attach(files);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  if (!event.repeat) void submit();
                }}
                style={minBoxHeight ? { minHeight: minBoxHeight } : undefined}
                className={`${onBox ? "chorale-nook-ledge " : ""}field-sizing-content max-h-[min(8rem,20dvh,30cqh)] min-h-[44px] min-w-0 flex-1 basis-[120px] resize-none rounded-lg border border-input bg-card px-[12px] py-2 text-base`} />
              <Button type="submit" data-delivery={feedback ?? undefined} focusableWhenDisabled className="h-auto min-h-[44px] min-w-[44px] px-[10px] aria-disabled:opacity-50" disabled={!ready} aria-label={talk.canQueue ? `Queue for ${talk.name}’s next turn` : `Send to ${talk.name}`}>
                {feedback === "pending" ? <LoaderCircleIcon className="size-[22px] motion-safe:animate-spin" />
                  : feedback === "sent" ? <CheckIcon className="size-[22px]" />
                  : feedback === "queued" ? <ListChecksIcon className="size-[22px]" />
                  : talk.canQueue ? "Queue" : <ArrowUpIcon className="size-[22px]" />}
              </Button>
            </div>
          </>
        )}
      </form>
      <span role="status" className="sr-only">{mark ? notice : ""}</span>
      <StandLedge />
    </div>
  );
}

export function Talk({ address, bar, keyboard, aloud }: { address: string; bar: HTMLElement | null; keyboard: boolean; aloud: ReadAloudState }) {
  const { talk, error, ...now } = useTalk(address);
  // This address is only there when sending is switched on, or while the singer is.
  if (error instanceof Refused && error.status === 404)
    return <p role="alert" className="p-3">That singer has gone, or sending from here is switched off. Any draft is kept.</p>;
  if (error && (!talk || error instanceof Refused)) return <p role="alert" className="p-3">{trouble(error)}</p>;
  if (!talk) return <p className="p-3">Opening the conversation…</p>;
  return (
    <OpenTalk address={address} bar={bar} keyboard={keyboard} aloud={aloud} talk={talk} trouble={error && trouble(error)} {...now} />
  );
}
