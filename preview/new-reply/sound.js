// Two low notes, the second a little higher. No file is needed.
export const tones = [{ pitch: 523.25, at: 0 }, { pitch: 659.25, at: 0.18 }];
const long = 0.45, loud = 0.12;

/** Plays it, and gives back a way to cut it off. */
export function chime(context) {
  const main = context.createGain(), playing = [];
  main.connect(context.destination);
  for (const { pitch, at } of tones) {
    const from = context.currentTime + 0.02 + at, tone = context.createOscillator();
    tone.type = "sine";
    tone.frequency.value = pitch;
    const volume = context.createGain();
    // It fades in and out, so it never clicks.
    volume.gain.setValueAtTime(0, from);
    volume.gain.linearRampToValueAtTime(loud, from + 0.03);
    volume.gain.linearRampToValueAtTime(0, from + long);
    tone.connect(volume).connect(main);
    tone.start(from);
    tone.stop(from + long);
    playing.push(tone);
  }
  return () => {
    const now = context.currentTime;
    main.gain.setValueAtTime(1, now);
    main.gain.linearRampToValueAtTime(0, now + 0.03);
    for (const tone of playing) tone.stop(now + 0.04);
  };
}
