// The phone's singer on the ledge, rebuilt for React from mobile/attention/nook.js and nook.css.
// The drawing is the phone's own: these modules are imported, not copied.
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { glance, pixelsOf } from "../../../../../mobile/attention/glance.js";
import { brush, resting, scenes } from "../../../../../mobile/attention/ledge.js";
import { drawNook, nookSize } from "../../../../../mobile/attention/nook-art.js";
import { faceUrl } from "./face";

const { wide, tall, feet } = nookSize;
type Frame = { hold: number; rows: (string | null)[][]; skin: string | null };

/** A whole number of the screen's pixels for each of the drawing's. */
function measure() {
  const scale = Math.max(1, Math.round(1.14 * devicePixelRatio)) / devicePixelRatio;
  return { width: wide * scale, height: tall * scale, feet: feet * scale, rise: (tall - feet) * scale };
}

const lively = () => !matchMedia("(prefers-reduced-motion: reduce)").matches && !document.hidden;
const atEnd = (thread: HTMLElement) => thread.scrollHeight - thread.clientHeight - thread.scrollTop < 40;

/**
 * `face` is the agent's face address, or null when nobody may sit: a conversation that
 * can't be written to, has no transcript, or has no box on screen.
 */
export function useLedge(face: string | null, thread: RefObject<HTMLDivElement | null>) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [frames, setFrames] = useState<Frame[] | null>(null);
  const [seated, setSeated] = useState(false);
  const stop = useRef<(() => void) | null>(null);

  useEffect(() => {
    let current = true;
    setFrames(null);
    const src = face && faceUrl(resting(face));
    if (!src) return;
    const portrait = Object.assign(new Image(), { src });
    portrait.decode().then(
      () => {
        const rows = pixelsOf(portrait);
        if (current) setFrames(rows && (scenes(rows) as Frame[] | null));
      },
      () => {},
    );
    return () => void (current = false);
  }, [face]);

  // Sits down with plenty of room and leaves with little. Two limits, so it doesn't flicker.
  useEffect(() => {
    const node = thread.current;
    if (!frames || !node) return setSeated(false);
    const look = () => {
      const { rise } = measure();
      setSeated((now) => node.clientHeight >= rise * (now ? 2.2 : 2.6));
    };
    const watch = new ResizeObserver(look);
    watch.observe(node);
    look();
    return () => watch.disconnect();
  }, [frames, thread]);

  const paint = useCallback((frame: Frame) => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    context.clearRect(0, 0, wide, tall);
    drawNook(brush(context), frame);
  }, []);

  useEffect(() => {
    if (seated && frames) paint(frames[0]);
    return () => stop.current?.();
  }, [seated, frames, paint]);

  /** Looks up once. Call it only when a send has been confirmed, never on submit. */
  const acknowledge = useCallback(
    (portrait: HTMLImageElement | null) => {
      const node = thread.current;
      stop.current?.();
      if (!node || !lively() || !atEnd(node)) return;
      // With nobody on the ledge, the portrait at the top looks up instead.
      if (!seated || !frames) return void (portrait && (stop.current = glance(portrait)));
      const ends = new AbortController();
      let timer: ReturnType<typeof setTimeout>;
      let step = 0;
      const finish = () => {
        clearTimeout(timer);
        ends.abort();
        paint(frames[0]);
        canvas.current?.removeAttribute("data-looking");
      };
      const next = () => {
        if (step === frames.length) return finish();
        paint(frames[step]);
        timer = setTimeout(next, frames[step++].hold);
      };
      const { signal } = ends;
      node.addEventListener("scroll", () => atEnd(node) || finish(), { signal });
      document.addEventListener("visibilitychange", finish, { signal });
      matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", finish, { signal });
      canvas.current?.setAttribute("data-looking", "");
      stop.current = finish;
      next();
    },
    [seated, frames, paint, thread],
  );

  /** The reader started typing. */
  const settle = useCallback(() => stop.current?.(), []);

  return { canvas, seated, size: measure(), acknowledge, settle };
}
