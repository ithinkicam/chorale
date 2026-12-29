// A diagram shows the words it was made from until it is drawn, so they don't count.
const undrawn = (node) => node.nodeType === Node.ELEMENT_NODE && node.matches(".wide[data-source]");
function characterBox(node, i, from = i) {
  const range = document.createRange();
  range.setStart(node, from);
  range.setEnd(node, i + 1);
  return range.getBoundingClientRect();
}
/** The first character that shows below `top`. */
function firstBelow(parent, top) {
  for (const node of parent.childNodes) {
    if (undrawn(node)) continue;
    if (node.nodeType === Node.ELEMENT_NODE) {
      const found = node.getBoundingClientRect().bottom > top && firstBelow(node, top);
      if (found) return found;
    } else if (node.length && characterBox(node, node.length - 1, 0).bottom > top) {
      let low = 0, high = node.length - 1;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (characterBox(node, middle, 0).bottom > top) high = middle;
        else low = middle + 1;
      }
      return { node, i: low };
    }
  }
  return null;
}
export function* wordsIn(parent) {
  for (const node of parent.childNodes)
    if (node.nodeType === Node.TEXT_NODE) yield node;
    else if (!undrawn(node)) yield* wordsIn(node);
}
// A place is `i` characters into a text node, and `at` characters into its row's
// words, which still finds it once the row has been drawn again. Counting a long
// reply is slow, so that waits until something is about to change.
function counted(place) {
  if (!place || place.at !== undefined) return place;
  place.at = null;
  let before = 0;
  if (place.node)
    for (const node of wordsIn(place.row)) {
      if (node === place.node) {
        place.at = before + place.i;
        break;
      }
      before += node.length;
    }
  return place;
}
function placeBox({ row, node: known, i, at }) {
  if (known?.isConnected) return characterBox(known, i);
  if (Number.isInteger(at))
    for (const node of wordsIn(row)) {
      if (at < node.length) {
        const box = characterBox(node, at);
        if (box.height) return box;
        break;
      }
      at -= node.length;
    }
  return row.getBoundingClientRect();
}

/**
 * Where she had got to, for a page that loads again in the same tab. It holds
 * a message's ID and numbers, never its words.
 */
function savedPlace(name) {
  const key = "choralePlace:" + name;
  return {
    get() {
      try {
        const { id, inside, at, lines, last } = JSON.parse(sessionStorage.getItem(key));
        return typeof id === "string" && id && (at === null || (Number.isInteger(at) && at >= 0)) && Number.isFinite(lines)
          ? { id, inside: inside === true, at, lines, last }
          : null;
      } catch {
        return null;
      }
    },
    set(spot) {
      try {
        if (spot) sessionStorage.setItem(key, JSON.stringify(spot));
        else sessionStorage.removeItem(key);
      } catch {}
    },
  };
}

/**
 * Keeps a scrolling page where its reader left it, or at the end for someone
 * who is caught up. `view.follow` says which, and outlives the page's elements.
 */
function keepPlace(view, main, { rows, latest }) {
  let lowest = main.scrollTop,
    shape = "",
    tall = main.clientHeight,
    place = null,
    touching = false;
  // Text wraps again when either of these changes, so pixels stop meaning much.
  const wrap = () =>
    [main.clientWidth, document.documentElement.style.fontSize, document.fonts.status].join(" ");
  const atEnd = () =>
    main.scrollHeight - main.clientHeight - main.scrollTop < 12;

  // How far a place is from the top, in lines of its own text, which grow with it.
  const linesTo = (place) => {
    const box = placeBox(place);
    return (box.top - main.getBoundingClientRect().top) / (box.height || 1);
  };
  // The first words on screen, and where they are. A long reply needs the very
  // words, as its parts don't all wrap alike. With no words it is the whole row.
  function look() {
    const top = main.getBoundingClientRect().top;
    for (const row of rows())
      if (row.getBoundingClientRect().bottom > top) {
        const found = { row, ...firstBelow(row, top) };
        return { ...found, lines: linesTo(found) };
      }
    return null;
  }
  // Wrapping again can leave the words partway along a line. Starting from that
  // line's first word instead would slip back a little with every change.
  const still = () => place?.row.isConnected && Math.abs(linesTo(place) - place.lines) < 0.05;
  const here = () => (still() ? place : look());
  function settle(to) {
    const box = placeBox(to);
    const by = box.top - main.getBoundingClientRect().top - to.lines * (box.height || 1);
    // Writing the same position would still stop an iPhone flick.
    if (Math.abs(by) >= 1) main.scrollTop += by;
  }
  // Only moving up is a choice to stop following. Being short of the end can
  // also mean that a picture, the keyboard or a new reply moved the end. A slow
  // drag is many tiny moves, so they are measured from the lowest point reached.
  // A page that changes height, as when the phone turns, moves by itself.
  function notice() {
    if (main.clientHeight !== tall) return;
    if (view.follow && !atEnd() && main.scrollTop < lowest - 1)
      view.follow = false;
  }
  function remember(low = main.scrollTop) {
    lowest = low;
    tall = main.clientHeight;
    shape = wrap();
    place = view.follow ? null : here();
  }
  function label() {
    latest.hidden = view.follow;
    if (view.follow) latest.textContent = "↓ Latest";
  }
  function jump() {
    view.follow = true;
    main.scrollTop = main.scrollHeight;
    remember();
    label();
  }
  /** Makes a change to the page around whatever is being read. */
  function hold(change) {
    notice();
    const wrapped = shape !== wrap();
    const was = counted(wrapped && place?.row.isConnected ? place : look());
    change();
    if (view.follow && !touching) return jump();
    if (was?.row.isConnected) settle(was);
    remember();
    label();
  }
  main.onscroll = () => {
    // A last scroll can arrive after this page has been left, when it measures as empty.
    if (!main.isConnected) return;
    const y = main.scrollTop;
    notice();
    if (atEnd()) view.follow = true;
    const right = main.scrollHeight - main.clientHeight - y < 1;
    remember(view.follow && !right ? Math.max(lowest, y) : y);
    label();
  };
  const lifted = (e) => {
    touching = e.touches.length > 0;
    // The finger can lift before the page has heard about its last move.
    notice();
    if (!touching && view.follow && !atEnd()) jump();
    else label();
  };
  main.addEventListener(
    "touchstart",
    ({ target }) => {
      touching = true;
      // The words under the finger can be redrawn, and then main never hears.
      for (const type of ["touchend", "touchcancel"])
        target.addEventListener(type, lifted, { passive: true });
    },
    { passive: true },
  );
  /** Stops following, and goes to a place that `mark` gave, if there is one. */
  function stay(mark) {
    view.follow = false;
    if (mark) settle((place = mark));
    remember();
    label();
  }
  /** What is being read, or null for someone who is caught up. */
  function mark() {
    notice();
    return view.follow ? null : counted(here());
  }
  return { hold, jump, stay, mark };
}
