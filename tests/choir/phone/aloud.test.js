import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const code = readFileSync(new URL("../../../mobile/aloud.js", import.meta.url), "utf8");
const { reader, voicesOf } = new Function(code + "\nreturn { reader, voicesOf };")();
const voice = (name, extra = {}) => ({ name, voiceURI: name, lang: "en-US", localService: true, default: false, ...extra });

// Stands in for the phone's speech. It keeps to one utterance, as WebKit does.
function stage({ voices = [voice("Ada")] } = {}) {
  const log = [], timers = new Map();
  let now = 1000, next = 1;
  const synth = {
    now: null,
    getVoices: () => voices,
    speak(u) { log.push(u.text); synth.now = u; },
    cancel() { log.push("cancel"); const u = synth.now; synth.now = null; u?.onerror?.({ error: "canceled" }); },
  };
  const changes = [];
  const it = reader({
    synth, Utterance: function (text) { this.text = text; }, language: "en-US", now: () => now,
    later: (work, ms) => (timers.set(next, { work, at: now + ms }), next++), never: (id) => timers.delete(id),
    changed: (trouble) => changes.push(trouble),
  });
  const end = () => { const u = synth.now; synth.now = null; u.onend(); };
  const pass = (ms) => { now += ms; for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.work(); } };
  return { it, synth, log, end, pass, changes, voices, timers };
}

test("A reply is read piece by piece from the tap itself, then the reader rests", () => {
  const { it, log, end, timers } = stage();
  it.start("a", ["One.", "Two."], {});
  assert.deepEqual(log, ["One."], "iOS wants the first words inside the tap");
  assert.equal(it.reading, "a");
  end();
  end();
  assert.deepEqual([log, it.reading, timers.size], [["One.", "Two."], null, 0]);
});

test("Stop is immediate, and nothing left over speaks afterwards", () => {
  const { it, synth, log, pass } = stage();
  it.start("a", ["One.", "Two."], {});
  const { onend } = synth.now;
  it.stop();
  assert.deepEqual([log, it.reading], [["One.", "cancel"], null]);
  onend();
  pass(600000);
  assert.deepEqual(log, ["One.", "cancel"]);
});

test("Starting another reply replaces the first, after the moment WebKit needs", () => {
  const { it, log, pass, end } = stage();
  it.start("a", ["One.", "Two."], {});
  it.start("b", ["Three."], {});
  assert.deepEqual([log, it.reading], [["One.", "cancel"], "b"]);
  pass(300);
  end();
  assert.deepEqual([log, it.reading], [["One.", "cancel", "Three."], null]);
  it.start("a", ["One."], {});
  it.start("b", ["Three."], {});
  it.stop();
  pass(300);
  assert.equal(log.at(-1), "cancel", "a stop in that moment holds");
});

test("Speech that dies without a word is noticed, and an error is said plainly", () => {
  const { it, synth, pass, changes } = stage();
  it.start("a", ["One.", "Two."], {});
  pass(120000);
  assert.equal(it.reading, null);
  assert.match(changes.at(-1), /stopped partway/);
  it.start("a", ["One."], {});
  pass(300);
  synth.now.onerror({ error: "synthesis-failed" });
  assert.equal(it.reading, null);
  assert.match(changes.at(-1), /stopped partway/);
});

test("Only voices already on the phone are used, and a voice is always named", () => {
  const cloud = voice("Cloud", { localService: false, default: true }), french = voice("Zoé", { lang: "fr-FR" });
  assert.deepEqual(voicesOf([cloud, french, voice("Bea"), voice("Ada")], "en-US").map((v) => v.name), ["Ada", "Bea"]);
  const { it, synth, voices } = stage({ voices: [cloud, voice("Ada"), voice("Bea", { default: true })] });
  it.start("a", ["One."], { voice: "Ada", rate: 1.5 });
  assert.deepEqual([synth.now.voice.name, synth.now.rate, synth.now.lang], ["Ada", 1.5, "en-US"]);
  it.stop();
  voices.splice(1, 1);
  const { it: other, synth: s } = stage({ voices });
  other.start("a", ["One."], { voice: "Ada" });
  assert.equal(s.now.voice.name, "Bea", "a voice that was removed gives way to the phone's own choice");
  const none = stage({ voices: [cloud] });
  none.it.start("a", ["One."], {});
  assert.deepEqual([none.log, none.it.reading], [[], null]);
  assert.match(none.changes.at(-1), /No voice is ready/);
});

test("The automatic voice is a natural one in Cami's language, though WebKit calls every voice the default", () => {
  const apple = (name, uri, lang = "en-US") => voice(name, { voiceURI: "com.apple." + uri, lang, default: true });
  const all = [
    apple("Albert", "speech.synthesis.voice.Albert"), apple("Arthur", "voice.premium.en-GB.Arthur", "en-GB"),
    apple("Eddy", "eloquence.en-US.Eddy"), apple("Samantha", "voice.super-compact.en-US.Samantha"),
  ];
  const chosen = (voices) => {
    const { it, synth } = stage({ voices });
    it.start("a", ["One."], {});
    return synth.now.voice.name;
  };
  assert.equal(chosen(all), "Samantha");
  assert.equal(chosen([...all, apple("Ava", "voice.enhanced.en-US.Ava")]), "Ava");
  assert.deepEqual(voicesOf(all, "en-US").map((v) => v.name), ["Arthur", "Samantha", "Eddy", "Albert"], "joke voices come last");
});
