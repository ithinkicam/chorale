import { pixelsOf } from "../../../../../mobile/attention/glance.js";
import { brush, resting, scenes } from "../../../../../mobile/attention/ledge.js";
import { drawNook, nookSize } from "../../../../../mobile/attention/nook-art.js";
import type { NookFrame } from "./types";

// Meet the director’s eyes, lift the book with both hands, then read across the page.
const reading = [
  { hold: 60, gaze: [0, 1], lean: 0, lift: 0 },
  { hold: 340, gaze: [1, -1], lean: 1, lift: 0 },
  { hold: 90, gaze: [-1, 1], lean: 0, lift: 2 },
  { hold: 550, gaze: [-1, 1], lean: 0, lift: 4 },
  { hold: 260, gaze: [0, 1], lean: 0, lift: 4 },
  { hold: 620, gaze: [1, 1], lean: 0, lift: 4 },
  { hold: 110, gaze: [0, 1], lean: 0, lift: 2 },
];

const frameCache = new Map<string, NookFrame[] | null>();
const pending = new Map<string, Promise<NookFrame[] | null>>();

const identity = (src: string) => src;

/**
 * Resolves a portrait path to its resting variant and decodes noticing frames once.
 * Returns null for unknown/non-resting portraits or faces scenes() cannot draw.
 */
export function restingFaceOf(portrait: string | null): string | null {
  return resting(portrait);
}

export function getCachedFrames(restingFace: string | null): NookFrame[] | null | undefined {
  return restingFace ? frameCache.get(restingFace) : undefined;
}

export async function loadNookFrames(
  restingFace: string,
  resolvePortrait: (face: string) => string | null = identity,
): Promise<NookFrame[] | null> {
  if (frameCache.has(restingFace)) return frameCache.get(restingFace) ?? null;
  const active = pending.get(restingFace);
  if (active) return active;

  const src = resolvePortrait(restingFace);
  if (!src) return null;

  const task = (async () => {
    try {
      const portrait = Object.assign(new Image(), { src });
      await portrait.decode();
      const rows = pixelsOf(portrait);
      if (!rows) return null;
      const poses = scenes(rows, reading) as NookFrame[] | null;
      const drawn = poses?.map((pose, i) => ({ ...pose, lift: reading[i].lift })) ?? null;
      frameCache.set(restingFace, drawn);
      return drawn;
    } catch {
      return null;
    } finally {
      pending.delete(restingFace);
    }
  })();

  pending.set(restingFace, task);
  return task;
}

export function drawNookFrame(canvas: HTMLCanvasElement | null, frame: NookFrame): void {
  const context = canvas?.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, nookSize.wide, nookSize.tall);
  drawNook(brush(context), frame, frame.lift);
}
