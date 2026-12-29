// One list of choices that only Cami can make. Nothing here starts a singer,
// approves a request or decides for her.
const parts = { question: "a question", suggests: "a suggestion", why: "a reason", carriesOn: "what carries on", waits: "what waits" };
const find = (list, id) => list.find((one) => one.id === id && !one.back);
const swap = (list, old, next) => list.map((one) => (one === old ? next : one));

/** Adds a choice. The same one again joins it, or updates it for whoever asked first. */
export function add(list, ask) {
  const missing = Object.keys(parts).find((part) => !ask[part]?.trim());
  if (missing) return { list, problem: "A choice needs " + parts[missing] + "." };
  if (!(ask.options?.length > 1)) return { list, problem: "A choice needs at least two options." };
  if (!ask.options.includes(ask.suggests)) return { list, problem: "The suggestion has to be one of the options." };
  const { by, ...words } = ask;
  const old = find(list, ask.id);
  if (!old) return { list: [...list, { ...words, askers: [by], also: [], given: [], version: 1 }] };
  const answered = old.answer && !old.answer.later;
  // What she put away stays away, marked if the words are new.
  const next = (more) => ({ list: swap(list, old, { ...old, ...more, version: old.version + 1, ...(old.answer ? { changed: true } : {}) }) });
  if (old.askers[0] === by) {
    if (["question", "options", "suggests", "why", "carriesOn", "waits", "lasts"].every((part) => String(old[part]) === String(ask[part]))) return { list };
    return answered ? { list, problem: "She has already answered this." } : next({ lasts: undefined, ...words });
  }
  if (String(old.options) !== String(ask.options)) return { list, problem: "That is a different question. Give it its own name." };
  const lasts = ask.lasts === old.lasts ? undefined : ask.lasts;
  if (answered) {
    if (lasts) return { list, problem: "She answered before she knew this. Give it its own name." };
    return { list: swap(list, old, { ...old, askers: [...new Set([...old.askers, by])] }), joined: true };
  }
  const askers = [...new Set([...old.askers, by])];
  const mine = { by, waits: ask.waits, lasts }, before = old.also.find((one) => one.by === by);
  if (!before && ask.waits === old.waits && !lasts) return { list: swap(list, old, { ...old, askers }), joined: true };
  if (before?.waits === mine.waits && before.lasts === lasts) return { list, joined: true };
  return { ...next({ askers, also: [...old.also.filter((one) => one !== before), mine] }), joined: true };
}

/** Takes a choice, her own words, or not now, for the version she was reading. */
export function answer(list, id, { choice, words, later }, version) {
  const old = find(list, id);
  if (!old) return { list, problem: "This no longer needs you." };
  if (old.version !== version) return { list, problem: "This changed while you were reading. Please look again." };
  if (old.given.length) return { list, problem: "A singer already has your answer." };
  const said = words?.trim();
  if (!later && !said && !old.options.includes(choice)) return { list, problem: "There is no answer here yet." };
  return { list: swap(list, old, { ...old, changed: undefined, answer: later ? { later } : said ? { words: said } : { choice } }) };
}

/** Undoes an answer nobody has read, or brings back what she put away. */
export function putBack(list, id) {
  const old = find(list, id);
  if (!old) return { list, problem: "This no longer needs you." };
  if (old.given.length) return { list, problem: "A singer already has your answer. Tell them in their conversation." };
  return { list: swap(list, old, { ...old, changed: undefined, answer: undefined }) };
}

/** What a singer finds when they look. Not now and silence are never here. */
export function collect(list, by) {
  const answers = [];
  const next = list.map((one) => {
    if (one.back || !one.answer || one.answer.later || !one.askers.includes(by) || one.given.includes(by)) return one;
    answers.push({ id: one.id, question: one.question, ...one.answer });
    return { ...one, given: [...one.given, by] };
  });
  return { list: next, answers };
}

/**
 * Takes back a choice that is `gone`, or that she had already `said`. Waiting,
 * "not now" and her being away are never a reason, so there is no way to say so.
 */
export function withdraw(list, id, by, { gone, said } = {}) {
  const old = find(list, id);
  if (!old?.askers.includes(by)) return { list, problem: "Only a singer who asked can take this back." };
  if (old.answer && !old.answer.later) return { list, problem: "She has already answered this." };
  if (!gone?.trim() === !said?.trim()) return { list, problem: "Say either what is gone, or where she said it." };
  if (said && [old, ...old.also].some((one) => one.lasts)) return { list, problem: "This one lasts, so she answers it herself." };
  return { list: swap(list, old, { ...old, back: gone ? { gone: gone.trim() } : { said: said.trim() }, backBy: by }) };
}

export const look = (list) => ({
  open: list.filter((one) => !one.back && !one.answer),
  answered: list.filter((one) => !one.back && one.answer && !one.answer.later),
  away: list.filter((one) => !one.back && one.answer?.later),
  gone: list.filter((one) => one.back),
});
/** After she has closed the page, what was taken back doesn't come back. */
export const seen = (list) => list.filter((one) => !one.back);
