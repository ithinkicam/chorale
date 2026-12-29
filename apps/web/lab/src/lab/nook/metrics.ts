import type { CSSProperties } from "react";
import { nookSize } from "../../../../../../mobile/attention/nook-art.js";
import type { NookMetrics } from "./types";

export const NOOK_WIDE = nookSize.wide;
export const NOOK_TALL = nookSize.tall;
export const NOOK_FEET = nookSize.feet;
export const NOOK_CLEARANCE_GAP = 10;
export const NOOK_DEFAULT_LEFT = 12;

const SIT_THRESHOLD = 2.6;
const STAY_THRESHOLD = 2.2;
const END_THRESHOLD_PX = 40;

/** Snaps each drawing pixel to a whole number of physical screen pixels. */
export function measureNook(devicePixelRatio?: number): NookMetrics {
  const dpr = devicePixelRatio ?? (typeof window === "undefined" ? 1 : window.devicePixelRatio || 1);
  const scale = Math.max(1, Math.round(1.14 * dpr)) / dpr;
  const feet = NOOK_FEET * scale;
  const rise = (NOOK_TALL - NOOK_FEET) * scale;
  return {
    width: NOOK_WIDE * scale,
    height: NOOK_TALL * scale,
    feet,
    rise,
    clearance: rise + NOOK_CLEARANCE_GAP,
    ledgeBorder: Math.max(0, feet - 4),
    scale,
  };
}

/** Uses two height thresholds so sitting down does not immediately force leaving. */
export function hasRoomForNook(threadHeight: number, rise: number, wasSeated: boolean): boolean {
  return threadHeight >= rise * (wasSeated ? STAY_THRESHOLD : SIT_THRESHOLD);
}

/** Scoped CSS custom properties for the figure, thread clearance, ledge border, and notice offset. */
export function nookCssVars(metrics: NookMetrics, left = NOOK_DEFAULT_LEFT): CSSProperties {
  return {
    "--nook-left": `${left}px`,
    "--nook-width": `${metrics.width}px`,
    "--nook-height": `${metrics.height}px`,
    "--nook-feet": `${metrics.feet}px`,
    "--nook-rise": `${metrics.clearance}px`,
  } as CSSProperties;
}

/** Matches mobile/attention/ledge.tsx scroll-end check. */
export function isAtThreadEnd(thread: HTMLElement | null, threshold = END_THRESHOLD_PX): boolean {
  if (!thread) return false;
  return thread.scrollHeight - thread.clientHeight - thread.scrollTop < threshold;
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
