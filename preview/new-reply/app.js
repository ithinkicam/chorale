const byId = (id) => document.getElementById(id);
const synth = window.speechSynthesis, box = byId("box");
const replies = [
  "The pantry list is sorted by shelf. We have four jars of cinnamon.",
  "I found the good scissors. They were in the baking drawer.",
  "The spice labels are printed, and none of them are crooked.",
  "There is a jar with no label. I think it is fennel.",
];
const messages = [["Cami", "Nell, could you sort the pantry list?"], ["Nell", "On it. I’ll start with the top shelf."]];
let way = "words", sent = 0, coming = [], news = null, watch, rested = -Infinity, waited = false;
let context, silence, late, reading = false;

const heard = (words) => (byId("heard").textContent = words);
function draw() {
  byId("messages").replaceChildren(...messages.slice(-4).map(([by, words]) => {
    const item = document.createElement("li"), who = document.createElement("p"), text = document.createElement("p");
    who.className = "who";
    who.textContent = by;
    text.textContent = words;
    item.append(who, text);
    return item;
  }));
  byId("read").textContent = reading ? "Stop reading" : "Read the latest reply";
  for (const button of document.querySelectorAll("[data-way]"))
    button.setAttribute("aria-pressed", button.dataset.way === way);
}

// The live page's own reader, with the voice it picks when none is chosen in Settings.
const speech = synth && reader({
  synth, language: navigator.language || "en-US",
  Utterance: function (words) {
    const one = new SpeechSynthesisUtterance(words);
    one.onstart = () => {
      if (speech.reading !== "news") return;
      clearTimeout(late);
      heard("The page said “New reply”." + after());
    };
    return one;
  },
  changed(trouble) {
    if (reading && speech.reading !== "reply") rested = Date.now();
    reading = speech.reading === "reply";
    if (trouble) heard(trouble);
    draw();
  },
});
/** An iPhone allows sound only once a tap has asked for some. */
function allow() {
  try {
    context ??= new AudioContext();
    context.resume();
  } catch {}
  if (synth && !synth.speaking) synth.speak(Object.assign(new SpeechSynthesisUtterance(" "), { volume: 0 }));
}
/** Cuts off the news, by voice or by sound, but not a reading. */
function hush() {
  clearTimeout(late);
  silence?.();
  silence = null;
  if (speech?.reading === "news") speech.stop();
}

const after = () => (waited ? " It waited until you were free." : "");
const ways = {
  words() {
    if (!speech) return heard("A reply came, but this browser can’t speak.");
    hush();
    speech.start("news", ["New reply"], {});
    if (speech.reading !== "news") return heard("A reply came, but the phone has no voice ready.");
    late = setTimeout(() => {
      hush();
      heard("A reply came, but the phone didn’t let the page speak.");
    }, 3000);
  },
  sound() {
    if (context?.state !== "running") return heard("A reply came, but the phone didn’t let the page play a sound.");
    silence = chime(context);
    heard("The page played the soft sound." + after() + " If you heard nothing, the phone may be on silent.");
  },
};
function look() {
  const now = Date.now(), busy = reading || document.activeElement === box;
  const what = decide({ way, hidden: document.hidden, busy, rested: now - rested, latest: now - news.latest, first: now - news.first });
  if (what === "wait") return void (waited ||= busy);
  clearInterval(watch);
  news = null;
  if (what === "tell") ways[way]();
  else heard("A reply came, and the page stayed quiet.");
}
function arrive() {
  messages.push(["Nell", replies[sent++ % replies.length]]);
  draw();
  const now = Date.now();
  if (!news) {
    waited = false;
    watch = setInterval(look, 200);
  }
  news = { first: news?.first ?? now, latest: now };
}
function send(times) {
  allow();
  box.blur();
  coming.forEach(clearTimeout);
  coming = times.map((ms) => setTimeout(arrive, ms));
  heard("A reply is on its way.");
}

byId("read").onclick = () => {
  if (reading) return speech.stop();
  if (!speech) return heard("This browser can’t read aloud.");
  hush();
  speech.start("reply", [messages.findLast(([by]) => by === "Nell")[1]], {});
};
box.onfocus = () => {
  hush();
  speech?.stop();
};
box.onblur = () => (rested = Date.now());
byId("one").onclick = () => send([5000]);
byId("three").onclick = () => send([5000, 6500, 8000]);
for (const button of document.querySelectorAll("[data-way]"))
  button.onclick = () => {
    way = button.dataset.way;
    hush();
    draw();
  };
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) return;
  hush();
  speech?.stop();
  if (!coming.length && !news) return;
  coming.forEach(clearTimeout);
  coming = [];
  clearInterval(watch);
  news = null;
  heard("The page was out of sight, so it couldn’t tell you anything.");
});
draw();
