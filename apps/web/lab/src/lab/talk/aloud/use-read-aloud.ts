import { useCallback, useEffect, useRef, useState } from "react";
import { useAloudPreferences, type AloudPreferences } from "./preferences";
import {
  createSpeechReader,
  type SpeechReader,
  type SpeechSynthesisLike,
  type SpeechUtteranceLike,
  type SpeechVoiceLike,
} from "./speech";
import { buildSpokenQueue } from "./spoken";

export const ALOUD_SAMPLE_ID = "sample";
export const ALOUD_SAMPLE_TEXT = "This is how replies will sound.";

interface WakeLockSentinelLike {
  release: () => Promise<void> | void;
}

export interface UseReadAloudOptions {
  /** Stable conversation/recipient key; changing it immediately stops active speech. */
  recipient: string | null;
  /** Optional guard that cancels active speech whenever it turns true (e.g. pending request or drawer open). */
  stopWhen?: boolean;
  /** Injectable speech synthesis override for tests. */
  synth?: SpeechSynthesisLike;
  /** Injectable utterance constructor override for tests. */
  Utterance?: new (text: string) => SpeechUtteranceLike;
  /** BCP-47 language tag (defaults to navigator.language or en-US). */
  language?: string;
}

export interface ReadAloudState {
  supported: boolean;
  enabled: boolean;
  readingId: string | null;
  trouble: string;
  voices: SpeechVoiceLike[];
  preferences: AloudPreferences;
  updatePreferences: (patch: Partial<AloudPreferences>) => void;
  start: (id: string, text: string, options?: { waitingPrefix?: string }) => void;
  startSample: () => void;
  toggle: (id: string, text: string, options?: { waitingPrefix?: string }) => void;
  stop: () => void;
  stopSample: () => void;
}

function defaultSynth(): SpeechSynthesisLike | undefined {
  return typeof window === "undefined"
    ? undefined
    : (window.speechSynthesis as unknown as SpeechSynthesisLike | undefined);
}

function defaultUtterance(): (new (text: string) => SpeechUtteranceLike) | undefined {
  return typeof window === "undefined"
    ? undefined
    : (window.SpeechSynthesisUtterance as unknown as (new (text: string) => SpeechUtteranceLike) | undefined);
}

export function useReadAloud({
  recipient,
  stopWhen = false,
  synth: givenSynth,
  Utterance: givenUtterance,
  language,
}: UseReadAloudOptions): ReadAloudState {
  const [preferences, savePreferences] = useAloudPreferences();
  const [readingId, setReadingId] = useState<string | null>(null);
  const [trouble, setTrouble] = useState("");
  const [voices, setVoices] = useState<SpeechVoiceLike[]>([]);
  const readerRef = useRef<SpeechReader | null>(null);
  const wakeLockRef = useRef<{ held?: WakeLockSentinelLike | null } | null>(null);
  const recipientRef = useRef(recipient);
  recipientRef.current = recipient;

  const synth = givenSynth ?? defaultSynth();
  const Utterance = givenUtterance ?? defaultUtterance();
  const supported = Boolean(synth && Utterance);
  const lang = language ?? (typeof navigator !== "undefined" ? navigator.language : "") ?? "en-US";

  const releaseWakeLock = useCallback(() => {
    const current = wakeLockRef.current;
    wakeLockRef.current = null;
    void current?.held?.release?.();
  }, []);

  const acquireWakeLock = useCallback(() => {
    if (wakeLockRef.current || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    const mine: { held?: WakeLockSentinelLike | null } = {};
    wakeLockRef.current = mine;
    navigator.wakeLock
      .request("screen")
      .then((held) => {
        if (wakeLockRef.current === mine) mine.held = held;
        else void held?.release?.();
      })
      .catch(() => {
        if (wakeLockRef.current === mine) wakeLockRef.current = null;
      });
  }, []);

  useEffect(() => {
    if (!synth || !Utterance) {
      readerRef.current = null;
      setVoices([]);
      setReadingId(null);
      return;
    }
    const reader = createSpeechReader({
      synth,
      Utterance,
      language: lang || "en-US",
      onChange(nextTrouble) {
        setTrouble(nextTrouble);
        setReadingId(reader.reading);
        if (reader.reading !== null) acquireWakeLock();
        else releaseWakeLock();
      },
    });
    readerRef.current = reader;
    const refreshVoices = () => setVoices(reader.voices());
    refreshVoices();
    synth.addEventListener?.("voiceschanged", refreshVoices);

    const onVisibility = () => {
      if (document.hidden) reader.stop("");
    };
    const onPageHide = () => reader.stop("");
    document.addEventListener("visibilitychange", onVisibility);
    addEventListener("pagehide", onPageHide);

    return () => {
      synth.removeEventListener?.("voiceschanged", refreshVoices);
      document.removeEventListener("visibilitychange", onVisibility);
      removeEventListener("pagehide", onPageHide);
      reader.dispose();
      readerRef.current = null;
      releaseWakeLock();
    };
  }, [synth, Utterance, lang, acquireWakeLock, releaseWakeLock]);

  // Recipient isolation: switching conversations cancels active speech and clears stale trouble.
  useEffect(() => {
    setTrouble("");
    readerRef.current?.stopForRecipient(recipient);
  }, [recipient]);

  useEffect(() => {
    if (stopWhen) readerRef.current?.stop("");
  }, [stopWhen]);

  const stop = useCallback(() => {
    setTrouble("");
    readerRef.current?.stop("");
  }, []);

  const stopSample = useCallback(() => {
    if (readerRef.current?.reading === ALOUD_SAMPLE_ID) {
      setTrouble("");
      readerRef.current.stop("");
    }
  }, []);

  const updatePreferences = useCallback(
    (patch: Partial<AloudPreferences>) => {
      savePreferences(patch);
      setTrouble("");
      readerRef.current?.stop("");
    },
    [savePreferences],
  );

  const start = useCallback(
    (id: string, text: string, options?: { waitingPrefix?: string }) => {
      const reader = readerRef.current;
      if (!reader) return;
      const parts = buildSpokenQueue(text, options);
      reader.start(id, parts, {
        voice: preferences.voice,
        rate: preferences.rate,
        recipient: recipientRef.current,
      });
    },
    [preferences.rate, preferences.voice],
  );

  const startSample = useCallback(() => {
    const reader = readerRef.current;
    if (!reader) return;
    if (reader.reading === ALOUD_SAMPLE_ID) {
      reader.stop("");
      return;
    }
    reader.start(ALOUD_SAMPLE_ID, [ALOUD_SAMPLE_TEXT], {
      voice: preferences.voice,
      rate: preferences.rate,
      recipient: null,
    });
  }, [preferences.rate, preferences.voice]);

  const toggle = useCallback(
    (id: string, text: string, options?: { waitingPrefix?: string }) => {
      if (readerRef.current?.reading === id) stop();
      else start(id, text, options);
    },
    [start, stop],
  );

  return {
    supported,
    enabled: supported && preferences.on,
    readingId,
    trouble,
    voices,
    preferences,
    updatePreferences,
    start,
    startSample,
    toggle,
    stop,
    stopSample,
  };
}
