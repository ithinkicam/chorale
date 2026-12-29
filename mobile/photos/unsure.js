// A message sent to wait whose answer was lost. The Mac ignores a name it already has, so trying again must use the same
// name, and only for the same message. The phone page and the React page share the box's words, but not its photos.
//   own     what this page sent, while only this page can tell that it is the same message
//   shared  the last one saved on the device, from either page: its name, its words and how many photos it had
//   box     what is in the box now
const same = (a, b) => a.length === b.length && a.every((item, i) => item === b[i]);

/** The other page may hear of it first. It then forgets the name and clears the words, but can't clear these photos. */
function isInBox(own, shared, { text, images, loading }) {
  const wordsGone = shared?.id !== own.id && !text && images.length > 0;
  return !loading && same(own.images, images) && (own.text === text || wordsGone);
}

/** The name to try again with, or null when what is in the box is a new message. */
export function nameToRepeat({ own, shared }, box) {
  if (own && isInBox(own, shared, box)) return own.id;
  // With photos this page doesn't have, the same words are not the same message.
  const plain = shared && shared.id !== own?.id && !shared.photos;
  return plain && !box.loading && !box.images.length && shared.text === box.text ? shared.id : null;
}

/** What to forget and what stays in the box once the Mac says which names it has. Null when it has neither. */
export function settle({ own, shared }, received, box) {
  let { text, images } = box;
  const done = { own: false, shared: false };
  if (shared && shared.id !== own?.id && received.includes(shared.id)) {
    done.shared = true;
    // Its words have gone. Photos of a message still unanswered stay.
    if (!box.loading && text === shared.text && (!images.length || (own && same(own.images, images)))) text = "";
    shared = null;
  }
  if (own && received.includes(own.id)) {
    const here = isInBox(own, shared, { ...box, text });
    // Until the other page's message is settled, these words may be its own.
    if (here || !shared || shared.id === own.id) {
      done.own = true;
      done.shared ||= shared?.id === own.id;
      if (here) [text, images] = ["", []];
    }
  }
  return done.own || done.shared ? { ...done, text, left: !!text || images.length > 0 || box.loading } : null;
}
