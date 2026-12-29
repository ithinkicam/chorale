/**
 * Plays two or more chosen sounds, each in a slot of its own. `onChange` is
 * called whenever something starts or stops. Everything is kept inside this
 * function, because the page embeds it whole.
 */
export function makeTransport(onChange = () => {}) {
  const slots = new Map();
  let context;

  function sound() {
    context ??= new (globalThis.AudioContext ?? globalThis.webkitAudioContext)();
    return context;
  }
  function slotOf(id) {
    if (!slots.has(id)) slots.set(id, { buffer: null, loading: null, playing: null, turn: 0 });
    return slots.get(id);
  }
  const within = (value, usual, most) => (Number.isFinite(value) ? Math.min(Math.max(value, 0), most) : usual);

  /** Silences a slot and calls off a start still on its way. True when it was playing. */
  function halt(slot) {
    slot.turn++;
    const { playing } = slot;
    if (!playing) return false;
    slot.playing = null;
    playing.source.onended = null;
    playing.source.stop();
    playing.source.disconnect();
    playing.volume.disconnect();
    return true;
  }

  /** What was there stays until the new file is ready, and stays if it can't be read. */
  function load(id, file) {
    const slot = slotOf(id);
    const loading = (slot.loading = (async () => {
      let buffer;
      try {
        buffer = await sound().decodeAudioData(await file.arrayBuffer());
      } catch (error) {
        if (slot.loading !== loading) return slot.loading;
        throw error;
      }
      // A newer file was chosen meanwhile, so both answers are that one.
      if (slot.loading !== loading) return slot.loading;
      const stopped = halt(slot);
      slot.buffer = buffer;
      if (stopped) onChange();
      return buffer;
    })());
    return loading;
  }

  /** True once it plays, or false when a stop or a newer play came first. */
  async function play(id, { start, end, loop = false, gain } = {}) {
    const slot = slotOf(id), { buffer } = slot;
    if (!buffer) throw new Error("Choose a sound first");
    const from = within(start, 0, buffer.duration), to = within(end, buffer.duration, buffer.duration);
    if (to <= from) throw new RangeError("The end must come after the start");
    const audio = sound();
    // An iPhone only allows this during the tap itself, so nothing may be awaited before it.
    const ready = audio.state === "running" ? null : audio.resume();
    const stopped = halt(slot), { turn } = slot;
    if (ready) {
      if (stopped) onChange();
      await ready;
      if (slot.turn !== turn) return false;
      if (audio.state !== "running") throw new Error("Sound is not allowed yet");
    }
    const source = audio.createBufferSource(), volume = audio.createGain();
    source.buffer = buffer;
    volume.gain.value = within(gain, 1, 1);
    source.connect(volume);
    volume.connect(audio.destination);
    const playing = { source, volume, from, to, loop, at: audio.currentTime };
    source.onended = () => {
      if (slot.playing !== playing) return;
      slot.playing = null;
      source.disconnect();
      volume.disconnect();
      onChange();
    };
    if (loop) {
      source.loop = true;
      source.loopStart = from;
      source.loopEnd = to;
      source.start(0, from);
    } else source.start(0, from, to - from);
    slot.playing = playing;
    onChange();
    return true;
  }

  function stop(id) {
    if (slots.has(id) && halt(slots.get(id))) onChange();
  }

  function stopAll() {
    if ([...slots.values()].map(halt).some(Boolean)) onChange();
  }

  /** Seconds from the start of the file, or null when stopped. */
  function position(id) {
    const playing = slots.get(id)?.playing;
    if (!playing) return null;
    const { from, to, loop, at } = playing, gone = context.currentTime - at;
    return loop ? from + (gone % (to - from)) : Math.min(from + gone, to);
  }

  function assign(id,buffer) {
    const slot=slotOf(id);
    stop(id);
    slot.buffer=buffer;
  }
  return { load, play, stop, stopAll, position, assign };
}
