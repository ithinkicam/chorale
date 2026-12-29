// Local-only Web Speech playback ported from mobile/aloud.js. Nothing leaves the device.

export interface SpeechVoiceLike {
  voiceURI: string;
  name: string;
  lang: string;
  localService: boolean;
  default?: boolean;
}

export interface SpeechUtteranceLike {
  voice: SpeechVoiceLike | null;
  lang: string;
  rate: number;
  onend: ((event?: unknown) => void) | null;
  onerror: ((event?: unknown) => void) | null;
}

export interface SpeechSynthesisLike {
  getVoices: () => SpeechVoiceLike[];
  speak: (utterance: SpeechUtteranceLike) => void;
  cancel: () => void;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export interface SpeechReaderOptions {
  synth: SpeechSynthesisLike;
  Utterance: new (text: string) => SpeechUtteranceLike;
  language: string;
  onChange: (trouble: string) => void;
  now?: () => number;
  later?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  never?: (id: ReturnType<typeof setTimeout> | undefined) => void;
}

export interface SpeechStartOptions {
  voice?: string;
  rate?: number;
  recipient?: string | null;
}

export interface SpeechReader {
  readonly reading: string | null;
  readonly recipient: string | null;
  voices: () => SpeechVoiceLike[];
  start: (id: string, parts: readonly string[], options?: SpeechStartOptions) => void;
  stop: (trouble?: string) => void;
  stopForRecipient: (nextRecipient: string | null) => void;
  dispose: () => void;
}

interface ActiveRun {
  id: string;
  recipient: string | null;
  parts: readonly string[];
  at: number;
  voice: SpeechVoiceLike;
  rate: number;
  utterance?: SpeechUtteranceLike;
}

// Apple names a voice's kind in its URI; higher-quality local voices sort first.
const voiceKinds = [
  "voice.premium.",
  "voice.enhanced.",
  "voice.compact.",
  "voice.super-compact.",
  "",
  "speech.synthesis.",
];

// WebKit can drop events for speech started immediately after cancel().
const CANCEL_BREATH_MS = 250;

function kindOf({ voiceURI }: Pick<SpeechVoiceLike, "voiceURI">): number {
  const at = voiceKinds.findIndex((kind) => kind && voiceURI.startsWith(`com.apple.${kind}`));
  return at < 0 ? 4 : at;
}

/** Filters strictly to on-device voices matching the base language and sorts best quality first. */
export function localVoicesFor(
  all: readonly SpeechVoiceLike[],
  language: string,
): SpeechVoiceLike[] {
  const spoken = language.replace("_", "-").split("-")[0];
  return [...all]
    .filter(
      (voice) =>
        voice.localService === true &&
        voice.lang.replace("_", "-").split("-")[0] === spoken,
    )
    .sort(
      (a, b) =>
        kindOf(a) - kindOf(b) ||
        a.name.localeCompare(b.name) ||
        a.lang.localeCompare(b.lang),
    );
}

function automaticVoice(
  voices: readonly SpeechVoiceLike[],
  language: string,
): SpeechVoiceLike | undefined {
  const normalized = language.replace("_", "-");
  const near = voices.filter((voice) => voice.lang.replace("_", "-") === normalized);
  const [best, ...rest] = near.length ? near : voices;
  if (!best) return undefined;
  return (
    rest.find((voice) => voice.default && !best.default && kindOf(voice) === kindOf(best)) ??
    best
  );
}

export function createSpeechReader({
  synth,
  Utterance,
  language,
  onChange,
  now = Date.now,
  later = setTimeout,
  never = clearTimeout,
}: SpeechReaderOptions): SpeechReader {
  let run: ActiveRun | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancelledAt = -Infinity;

  function quiet(): ActiveRun | null {
    never(timer);
    timer = undefined;
    const previous = run;
    run = null;
    if (previous?.utterance) {
      previous.utterance.onend = null;
      previous.utterance.onerror = null;
      synth.cancel();
      cancelledAt = now();
    }
    return previous;
  }

  function stop(trouble = "") {
    if (quiet()) onChange(trouble);
  }

  function speak(mine: ActiveRun) {
    if (run !== mine) return;
    const text = mine.parts[mine.at];
    if (text === undefined) {
      run = null;
      never(timer);
      timer = undefined;
      onChange("");
      return;
    }
    const utterance = new Utterance(text);
    mine.utterance = utterance;
    utterance.voice = mine.voice;
    utterance.lang = mine.voice.lang;
    utterance.rate = mine.rate;
    utterance.onend = () => {
      if (run !== mine || mine.utterance !== utterance) return;
      mine.at += 1;
      speak(mine);
    };
    utterance.onerror = () => {
      if (run === mine && mine.utterance === utterance) {
        stop("Reading stopped partway.");
      }
    };
    never(timer);
    // Speech can stall without firing an event; clear Stop rather than hanging forever.
    timer = later(() => stop("Reading stopped partway."), 10000 + (text.length * 250) / mine.rate);
    synth.speak(utterance);
  }

  const reader: SpeechReader = {
    get reading() {
      return run?.id ?? null;
    },
    get recipient() {
      return run?.recipient ?? null;
    },
    voices: () => localVoicesFor(synth.getVoices(), language),
    start(id, parts, { voice = "", rate = 1, recipient = null } = {}) {
      quiet();
      const voices = reader.voices();
      const chosen = voices.find((entry) => entry.voiceURI === voice) ?? automaticVoice(voices, language);
      if (!chosen) {
        onChange("No voice is ready on this phone yet. Try again in a moment.");
        return;
      }
      if (!parts.length) {
        onChange("There are no words to read here.");
        return;
      }
      const safeRate = rate >= 0.5 && rate <= 3 ? rate : 1;
      const mine: ActiveRun = { id, recipient, parts, at: 0, voice: chosen, rate: safeRate };
      run = mine;
      const waitMs = CANCEL_BREATH_MS - (now() - cancelledAt);
      if (waitMs > 0) timer = later(() => speak(mine), waitMs);
      else speak(mine);
      onChange("");
    },
    stop,
    stopForRecipient(nextRecipient) {
      if (run && run.recipient !== nextRecipient) stop("");
    },
    dispose() {
      quiet();
    },
  };

  return reader;
}
