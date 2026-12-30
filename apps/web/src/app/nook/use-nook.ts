import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { glance } from "../../../../../mobile/attention/glance.js";
import { drawNookFrame, getCachedFrames, loadNookFrames, restingFaceOf } from "./frames";
import {
  NOOK_DEFAULT_LEFT,
  hasRoomForNook,
  isAtThreadEnd,
  measureNook,
  nookCssVars,
  prefersReducedMotion,
} from "./metrics";
import type { NookFrame, UseNookOptions, UseNookResult } from "./types";

const MAX_ACKED_IDS = 100;

function recordAck(acked: Set<string | number>, id: string | number) {
  acked.add(id);
  if (acked.size > MAX_ACKED_IDS) {
    const oldest = acked.values().next().value;
    if (oldest !== undefined) acked.delete(oldest);
  }
}

/**
 * Coordinates the ledge singer's resting portrait, short-viewport seating,
 * words-only mode, reduced-motion handling, and one-shot delivery looks.
 */
export function useNook(options: UseNookOptions): UseNookResult {
  const {
    portrait,
    resolvePortrait,
    threadRef,
    composeRef,
    fallbackPortraitRef,
    delivery = null,
    wordsOnly = false,
    enabled = true,
    following,
    placement = "compose",
    left = NOOK_DEFAULT_LEFT,
    onSeatedChange,
    onLookingChange,
  } = options;

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const ackedIdsRef = useRef<Set<string | number>>(new Set());
  const pinnedToEndRef = useRef(true);
  const wasSeatedRef = useRef(false);
  const followingRef = useRef(following);
  followingRef.current = following;

  const restingFace = enabled && !wordsOnly ? restingFaceOf(portrait) : null;
  const [frames, setFrames] = useState<NookFrame[] | null>(() => getCachedFrames(restingFace) ?? null);
  const [metrics, setMetrics] = useState(() => measureNook());
  const [hasRoom, setHasRoom] = useState(false);
  const [looking, setLooking] = useState(false);
  const seated = Boolean(enabled && !wordsOnly && frames && hasRoom);

  const setLookingState = useCallback(
    (next: boolean) => {
      setLooking(next);
      onLookingChange?.(next);
    },
    [onLookingChange],
  );

  const settle = useCallback(() => {
    stopRef.current?.();
  }, []);

  // Load and cache resting portrait frames once per resting face key.
  useEffect(() => {
    let active = true;
    stopRef.current?.();
    if (!restingFace) {
      setFrames(null);
      return;
    }
    const cached = getCachedFrames(restingFace);
    if (cached !== undefined) {
      setFrames(cached);
      return;
    }
    setFrames(null);
    void loadNookFrames(restingFace, resolvePortrait).then((loaded) => {
      if (active) setFrames(loaded);
    });
    return () => {
      active = false;
    };
  }, [restingFace, resolvePortrait]);

  // Observe thread height with hysteresis so short viewports unseat cleanly without flicker.
  useEffect(() => {
    const node = threadRef.current;
    if (!enabled || wordsOnly || !frames || !node) {
      setHasRoom(false);
      return;
    }
    const measure = () => {
      const next = measureNook();
      setMetrics(next);
      const height = window.visualViewport?.height ?? window.innerHeight;
      const compact = height < 450 && placement === "compose";
      setHasRoom((was) => height >= 300 && (compact
        ? node.clientHeight >= next.rise + (was ? 54 : 76)
        : hasRoomForNook(node.clientHeight, next.rise, was)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    window.visualViewport?.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.visualViewport?.removeEventListener("resize", measure);
    };
  }, [enabled, wordsOnly, frames, threadRef, placement]);

  useEffect(() => {
    onSeatedChange?.(seated);
  }, [seated, onSeatedChange]);

  // Track whether the reader is following the bottom before seating adds clearance padding.
  useEffect(() => {
    const node = threadRef.current;
    if (!node) return;
    const sync = () => {
      pinnedToEndRef.current = isAtThreadEnd(node);
    };
    sync();
    node.addEventListener("scroll", sync, { passive: true });
    return () => node.removeEventListener("scroll", sync);
  }, [threadRef]);

  // Keep the final line clear of the figure when seating adds clearance for a reader at the end.
  useLayoutEffect(() => {
    const node = threadRef.current;
    const satDown = seated && !wasSeatedRef.current;
    wasSeatedRef.current = seated;
    if (satDown && node && (followingRef.current ?? pinnedToEndRef.current)) {
      node.scrollTop = node.scrollHeight;
    }
  }, [seated, threadRef]);

  // Paint the resting frame whenever seated or moved, as each place has its own canvas, and always end any look on unmount or change.
  useEffect(() => {
    if (seated && frames?.[0]) drawNookFrame(canvasRef.current, frames[0]);
    return () => {
      stopRef.current?.();
    };
  }, [seated, frames, placement]);

  // Stop an active look immediately if the caller stops following or disables the nook.
  useEffect(() => {
    if (following === false || wordsOnly || !enabled) stopRef.current?.();
  }, [following, wordsOnly, enabled]);

  const acknowledge = useCallback(
    (fallbackEl?: HTMLImageElement | null) => {
      stopRef.current?.();
      const thread = threadRef.current;
      const isFollowing = followingRef.current ?? isAtThreadEnd(thread);
      const hidden = typeof document !== "undefined" && document.hidden;
      if (!enabled || wordsOnly || !isFollowing || hidden || prefersReducedMotion()) return;

      if (!seated || !frames?.length) {
        const img = fallbackEl ?? fallbackPortraitRef?.current ?? null;
        if (!(img instanceof HTMLImageElement) || !img.complete || !img.naturalWidth) return;
        const stopGlance = glance(img);
        setLookingState(true);
        const timer = setTimeout(() => {
          if (stopRef.current === finish) finish();
        }, 900);
        const finish = () => {
          if (stopRef.current !== finish) return;
          stopRef.current = null;
          clearTimeout(timer);
          stopGlance();
          setLookingState(false);
        };
        stopRef.current = finish;
        return;
      }

      const ends = new AbortController();
      const { signal } = ends;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
      let timer: ReturnType<typeof setTimeout> | undefined;
      let step = 0;

      const finish = () => {
        if (stopRef.current !== finish) return;
        stopRef.current = null;
        clearTimeout(timer);
        ends.abort();
        drawNookFrame(canvasRef.current, frames[0]);
        setLookingState(false);
      };

      const next = () => {
        if (stopRef.current !== finish) return;
        if (step >= frames.length) return finish();
        drawNookFrame(canvasRef.current, frames[step]);
        timer = setTimeout(next, frames[step++].hold);
      };

      thread?.addEventListener(
        "scroll",
        () => {
          if (followingRef.current === false || !isAtThreadEnd(thread)) finish();
        },
        { signal },
      );
      // Only after React has heard the typing too. Drawing again before that puts the box's old words back.
      composeRef?.current?.addEventListener("input", () => setTimeout(finish), { signal });
      document.addEventListener("visibilitychange", finish, { signal });
      reduced.addEventListener("change", finish, { signal });

      stopRef.current = finish;
      setLookingState(true);
      next();
    },
    [enabled, wordsOnly, seated, frames, threadRef, composeRef, fallbackPortraitRef, setLookingState],
  );

  // Trigger a one-shot look when a confirmed or delivered event arrives with a new id.
  useEffect(() => {
    if (!delivery) return;
    if (delivery.kind !== "confirmed" && delivery.kind !== "delivered") return;
    if (ackedIdsRef.current.has(delivery.id)) return;
    recordAck(ackedIdsRef.current, delivery.id);
    acknowledge();
  }, [delivery, acknowledge]);

  const style = useMemo(() => (seated ? nookCssVars(metrics, left) : {}), [seated, metrics, left]);

  return {
    frame: frames?.[0],
    canvasRef,
    seated,
    looking,
    placement,
    metrics,
    style,
    clearancePx: seated ? metrics.clearance : 0,
    ledgeBorderPx: seated && placement === "compose" ? metrics.ledgeBorder : 0,
    settle,
    acknowledge,
  };
}
