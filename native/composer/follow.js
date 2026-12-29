// Keep the displayed window stable while the reader's 60-entry tail rolls.
function revealEnd(state) {
  if (state.history?.items.length)
    state.scroll.scroll_to_item(
      state.history.items.length + Number(state.history.truncated),
    );
}

// A wheel gesture can arrive before GPUI publishes the new offset.
export function hold(state, deltaY) {
  if (deltaY < 0 && state.pulled) {
    resume(state);
    return true;
  }
  if (!(deltaY > 0) || state.reading || !state.history?.items.length)
    return false;
  state.reading = state.history;
  state.awaitMovement = true;
  return true;
}

export function resume(state) {
  if (state.reading && state.reading !== state.history) state.expanded.clear();
  state.reading = null;
  state.previousY = undefined;
  state.seek = true;
  state.awaitMovement = false;
  state.pulled = false;
  revealEnd(state);
}

/**
 * The page is on screen again after being out of sight. Its first layouts can
 * lose or shorten the position, and that is not Cami scrolling.
 */
export function returned(state) {
  state.returning = { left: 25, still: 0 };
  if (state.reading) return;
  state.seek = true;
  state.pulled = false;
  revealEnd(state);
}

// True while the page is still settling. The first look can see the position
// from before it was drawn, so the page must hold still for a few.
function settling(state, atEnd, layout, y) {
  const back = state.returning;
  if (!back) return false;
  const same = layout === state.layout && y === state.previousY;
  back.still = same && (atEnd || state.reading) ? back.still + 1 : 0;
  if (back.still < 3 && --back.left > 0) return true;
  state.returning = null;
  return false;
}

export function observe(state) {
  const scroll = state.scroll;
  const viewport = scroll.viewport_size().height;
  if (!(state.reading ?? state.history)?.items.length) return false;
  if (!viewport) {
    if (state.layout !== undefined && !state.returning) returned(state);
    return false;
  }
  const y = scroll.offset().y;
  const content = scroll.content_size().height;
  const bottom = content - viewport;
  // Shorter content or a taller draft can also leave the page further up.
  const layout = content + " " + viewport;
  const relaid = state.layout !== undefined && layout !== state.layout;
  const movedUp = y < state.previousY - 1 && !relaid;
  if (settling(state, bottom - y <= 3, layout, y)) {
    state.previousY = y;
    state.layout = layout;
    if (state.reading) {
      const ended = bottom - y <= 3;
      state.pulled = ended && (state.pulled || (relaid && state.reading !== state.history));
      return false;
    }
    if (bottom - y <= 3) return false;
    revealEnd(state);
    return true;
  }
  state.previousY = y;
  state.layout = layout;
  const awaiting = state.awaitMovement;
  state.awaitMovement = false;
  if (awaiting && bottom > 3 && bottom - y <= 3) return false;
  if (bottom - y <= 3) {
    if (state.reading) {
      // More room can bring a held page to its end. Newer messages still wait
      // until Cami scrolls down herself or chooses Latest.
      if (relaid && state.reading !== state.history) state.pulled = true;
      if (state.pulled) return false;
      resume(state);
      return true;
    }
    state.seek = false;
    return false;
  }
  state.pulled = false;
  if (state.reading) return false;
  if (!state.seek && movedUp) {
    state.reading = state.history;
    return true;
  }
  // GPUI reveals the smallest part of a child necessary. Aim at the
  // one-pixel marker after the last row, even if that row spans many screens.
  revealEnd(state);
  state.seek = false;
  return true;
}

const newer = "New conversation · check draft";
const unclear = "Conversation unclear · check draft";
const drafted = (state) =>
  !!state.box.value().trim() || state.images.length > 0;

/** Notes a looked-up conversation, holding a draft written for another one. */
export function seen(state, result) {
  if (!result?.path) return;
  const changed = state.conversation && state.conversation !== result.path;
  if (!drafted(state)) state.hold = null;
  else if (changed) state.hold = newer;
  state.conversation = result.path;
}

/**
 * Why this Send should wait, or "" to send, given the lookup made for it. Each
 * reason is given once, so another Send goes through.
 */
export function holdSend(state, result) {
  seen(state, result);
  const held = state.hold;
  state.hold = null;
  if (held) return held;
  const lost = !result?.path && !!state.conversation && !state.doubted;
  state.doubted = lost;
  return lost ? unclear : "";
}

export function updateHistory(state, result) {
  if (state.reading && (!result || result.path === state.reading.path)) {
    // A lookup can fail for a moment, so the page being read outlasts it.
    state.history = result;
    return;
  }
  if (result?.path !== state.history?.path || !result) {
    state.expanded.clear();
    state.history = result;
    resume(state);
    return;
  }
  observe(state);
  if (
    !state.reading &&
    result?.truncated &&
    result.items.length &&
    state.history &&
    JSON.stringify(result.items[0]) !== JSON.stringify(state.history.items[0])
  )
    state.expanded.clear();
  state.history = result;
  if (!state.reading) revealEnd(state);
}
