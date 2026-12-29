// Drawn in blocks this many CSS pixels wide, with a gap between them.
const block = 4, gap = 1;
const muted = "#8d81b8";
const known = new WeakMap();

/** The loudest sample in each of a few thousand stretches, read once per recording. */
function measure(buffer) {
  const count = Math.min(buffer.length, 8192), loudest = new Float32Array(count);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const samples = buffer.getChannelData(c);
    for (let i = 0; i < count; i++) {
      const to = Math.floor(((i + 1) * samples.length) / count);
      let most = loudest[i];
      for (let j = Math.floor((i * samples.length) / count); j < to; j++) most = Math.max(most, Math.abs(samples[j]));
      loudest[i] = most;
    }
  }
  return { loudest, columns: 0, heights: null };
}

/** Column heights from 0 to 1. A quiet recording is drawn larger, but near silence stays flat. */
function heights(buffer, columns) {
  if (!known.has(buffer)) known.set(buffer, measure(buffer));
  const kept = known.get(buffer);
  if (kept.columns === columns) return kept.heights;
  const { loudest } = kept, most = loudest.reduce((a, b) => Math.max(a, b), 0.02);
  kept.columns = columns;
  kept.heights = Float32Array.from({ length: columns }, (_, i) => {
    const from = Math.floor((i * loudest.length) / columns), to = Math.max(from + 1, Math.floor(((i + 1) * loudest.length) / columns));
    let peak = 0;
    for (let j = from; j < to; j++) peak = Math.max(peak, loudest[j]);
    return peak / most;
  });
  return kept.heights;
}

/** Times are in seconds. `position` is null when nothing is playing. */
export function drawWave(canvas, buffer, start, end, position, color) {
  const ratio = globalThis.devicePixelRatio || 1;
  const width = Math.round(canvas.clientWidth * ratio), height = Math.round(canvas.clientHeight * ratio);
  // Setting a size clears the canvas and is slow, so only when it changes.
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, width, height);
  const cell = Math.max(2, Math.round(block * ratio)), columns = Math.floor(width / cell);
  if (!buffer?.length || columns < 1 || height < 1) return;

  const bar = cell - Math.max(1, Math.round(gap * ratio)), left = Math.floor((width - columns * cell) / 2);
  const middle = height / 2, steps = Math.max(1, Math.floor(middle / cell));
  const at = (seconds) => Math.min(1, Math.max(0, seconds / buffer.duration)) * columns;
  const first = Math.min(columns - 1, Math.floor(at(start))), last = Math.max(first + 1, Math.ceil(at(end)));
  heights(buffer, columns).forEach((peak, i) => {
    const chosen = i >= first && i < last;
    const half = Math.max(cell / 2, Math.round(peak * steps) * cell);
    ctx.fillStyle = chosen ? color : muted;
    ctx.fillRect(left + i * cell, Math.round(middle - half), bar, Math.round(half * 2));
  });
  if (position === null || position === undefined) return;
  // Clear on both sides, so the white cursor shows against any color.
  const line = Math.max(2, Math.round(3 * ratio)), space = Math.round(2 * ratio);
  const x = Math.min(width - line, Math.max(0, Math.round(left + at(position) * cell - line / 2)));
  ctx.clearRect(x - space, 0, line + space * 2, height);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(x, 0, line, height);
}
