// Reads a reply with the phone's own voices. Nothing leaves the phone.
// Apple names a voice's kind in its address. The old ones there are mostly jokes.
const kinds = ["voice.premium.", "voice.enhanced.", "voice.compact.", "voice.super-compact.", "", "speech.synthesis."];
const kindOf = ({ voiceURI }) => {
  const at = kinds.findIndex((kind) => kind && voiceURI.startsWith("com.apple." + kind));
  return at < 0 ? 4 : at;
};
function voicesOf(all, language) {
  const spoken = language.split("-")[0];
  return [...all]
    .filter((v) => v.localService === true && v.lang.replace("_", "-").split("-")[0] === spoken)
    .sort((a, b) => kindOf(a) - kindOf(b) || a.name.localeCompare(b.name) || a.lang.localeCompare(b.lang));
}
// WebKit can lose the events of speech that starts straight after a cancel.
const breath = 250;
function reader({ synth, Utterance, language, changed, now = Date.now, later = setTimeout, never = clearTimeout }) {
  let run = null, timer, cancelled = -Infinity;
  function quiet() {
    never(timer);
    const was = run;
    run = null;
    if (was?.utterance) {
      was.utterance.onend = was.utterance.onerror = null;
      synth.cancel();
      cancelled = now();
    }
    return was;
  }
  function stop(trouble = "") {
    if (quiet()) changed(trouble);
  }
  // WebKit marks every voice as the default, so that only helps elsewhere.
  function automatic(voices) {
    const near = voices.filter((v) => v.lang.replace("_", "-") === language);
    const [best, ...rest] = near.length ? near : voices;
    return rest.find((v) => v.default && !best.default && kindOf(v) === kindOf(best)) ?? best;
  }
  function speak(mine) {
    if (run !== mine) return;
    const text = mine.parts[mine.at];
    if (text === undefined) {
      run = null;
      never(timer);
      return changed("");
    }
    const utterance = (mine.utterance = new Utterance(text));
    Object.assign(utterance, { voice: mine.voice, lang: mine.voice.lang, rate: mine.rate });
    utterance.onend = () => {
      if (run !== mine || mine.utterance !== utterance) return;
      mine.at++;
      speak(mine);
    };
    utterance.onerror = () => {
      if (run === mine && mine.utterance === utterance) stop("Reading stopped partway.");
    };
    never(timer);
    // Speech can die without an event, which would leave Stop up for good.
    timer = later(() => stop("Reading stopped partway."), 10000 + (text.length * 250) / mine.rate);
    synth.speak(utterance);
  }
  return {
    get reading() {
      return run?.id ?? null;
    },
    voices: () => voicesOf(synth.getVoices(), language),
    /** Call this from the tap. iOS won't speak otherwise. */
    start(id, parts, { voice, rate = 1 }) {
      quiet();
      const voices = this.voices();
      const chosen = voices.find((v) => v.voiceURI === voice) ?? automatic(voices);
      if (!chosen) return changed("No voice is ready on this phone yet. Try again in a moment.");
      if (!parts.length) return changed("There are no words to read here.");
      const mine = (run = { id, parts, at: 0, voice: chosen, rate });
      const rest = breath - (now() - cancelled);
      if (rest > 0) timer = later(() => speak(mine), rest);
      else speak(mine);
      changed("");
    },
    stop,
  };
}

/** Settings, and the one reader that every conversation shares. */
function readAloud(changed) {
  const synth = window.speechSynthesis, key = "choraleAloud", sample = "sample";
  const wanted = { on: false, voice: "", rate: 1 };
  let trouble = "", lock = null;
  try {
    const saved = JSON.parse(localStorage.getItem(key)) ?? {};
    wanted.on = saved.on === true;
    if (typeof saved.voice === "string") wanted.voice = saved.voice;
    if (saved.rate >= 0.5 && saved.rate <= 3) wanted.rate = saved.rate;
  } catch {}
  if (!synth || !window.SpeechSynthesisUtterance)
    return { on: false, reading: null, trouble, stop() {}, start() {} };
  // The screen locking by itself would cut a long reply short.
  async function awake() {
    const mine = {};
    lock = mine;
    const held = await navigator.wakeLock?.request("screen").catch(() => null);
    if (lock === mine) lock.held = held;
    else held?.release();
  }
  const speech = reader({
    synth, Utterance: SpeechSynthesisUtterance, language: navigator.language || "en-US",
    changed(words) {
      trouble = words;
      if (speech.reading !== null && !lock) awake();
      else if (speech.reading === null && lock) {
        lock.held?.release();
        lock = null;
      }
      paint();
      changed();
    },
  });
  const [box, on, choices, voice, rate, hear, note] = ["aloud", "aloudOn", "aloudChoices", "aloudVoice", "aloudRate", "aloudTry", "aloudNote"].map((id) => document.getElementById(id));
  function paint() {
    choices.hidden = !wanted.on;
    write(hear, speech.reading === sample ? "Stop" : "Try this voice");
    write(note, $("#options").open ? trouble : "");
  }
  function voices() {
    const list = speech.voices();
    voice.replaceChildren(new Option(list.length ? "Automatic" : "No voices found yet", ""),
      ...list.map((v) => new Option(v.name + " · " + v.lang, v.voiceURI)));
    voice.value = list.some((v) => v.voiceURI === wanted.voice) ? wanted.voice : "";
  }
  function keep(change) {
    Object.assign(wanted, change);
    try {
      localStorage.setItem(key, JSON.stringify(wanted));
    } catch {}
    speech.stop();
    paint();
    changed();
  }
  const start = (id, parts) => speech.start(id, parts, wanted);
  box.hidden = false;
  on.checked = wanted.on;
  rate.value = String(wanted.rate);
  on.onchange = () => keep({ on: on.checked });
  voice.onchange = () => keep({ voice: voice.value });
  rate.onchange = () => keep({ rate: Number(rate.value) });
  hear.onclick = () => (speech.reading === sample ? speech.stop() : start(sample, ["This is how replies will sound."]));
  $("#options").addEventListener("close", () => speech.reading === sample && speech.stop());
  synth.addEventListener?.("voiceschanged", voices);
  // It would otherwise carry on by itself when the phone is unlocked.
  document.addEventListener("visibilitychange", () => document.hidden && speech.stop());
  addEventListener("pagehide", () => speech.stop());
  voices();
  paint();
  return {
    get on() { return wanted.on; },
    get reading() { return speech.reading; },
    get trouble() { return trouble; },
    start,
    stop() {
      trouble = "";
      speech.stop();
    },
  };
}
