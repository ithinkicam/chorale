import { useLayoutEffect, useRef } from "react";
import { scenery } from "../../../../../mobile/attention/nook-art.js";
import { brush } from "../../../../../mobile/attention/ledge.js";
import { Actor } from "./activity";
import { cn } from "cn";
import { NOOK_TALL, NOOK_WIDE } from "./metrics";
import "./nook.css";
import type { NookFigureProps, NookProps } from "./types";
import { useNook } from "./use-nook";

/** Presentational canvas figure for callers that manage layout with useNook(). */
export function NookFigure({ nook, id, className, style }: NookFigureProps) {
  const backdrop = useRef<HTMLCanvasElement>(null);
  const previous = useRef(nook.stage);
  useLayoutEffect(() => {
    const ctx = backdrop.current?.getContext("2d");
    if (ctx) scenery(brush(ctx));
  }, [nook.seated]);
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = nook.stage;
    const actor = nook.canvasRef.current;
    if (!actor || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const leaving = from === "home" && nook.stage === "working";
    if (!leaving && !(from === "working" && nook.stage === "home")) return;
    const walk = actor.animate([
      { transform: "translate(0,0)", opacity: 1 },
      { transform: "translate(28px,-9px)", opacity: 1 },
      { transform: "translate(110px,-3px)", opacity: 1 },
    ], { duration: 180, direction: leaving ? "normal" : "reverse" });
    return () => walk.cancel();
  }, [nook.stage, nook.canvasRef]);
  if (!nook.seated) return null;
  return (
    <>
    <canvas ref={backdrop} aria-hidden="true" width={NOOK_WIDE} height={NOOK_TALL}
      className={cn("chorale-nook-figure", nook.placement === "footer" && "chorale-nook-figure--footer")}
      style={{ ...nook.style, ...style }} />
    {nook.stage === "asleep" && nook.frame && <Actor pose="asleep" frame={nook.frame} />}
    <canvas
      data-stage={nook.stage}
      ref={nook.canvasRef}
      id={id}
      data-slot="nook"
      data-placement={nook.placement}
      data-looking={nook.looking ? "" : undefined}
      aria-hidden="true"
      width={NOOK_WIDE}
      height={NOOK_TALL}
      style={{ ...nook.style, ...style }}
      className={cn(
        "chorale-nook-figure",
        nook.placement === "footer" && "chorale-nook-figure--footer",
        className,
      )}
    />
    </>
  );
}

/** Reusable conversation ledge singer driven by portrait and delivery props. */
export function Nook({ id, className, style, ...options }: NookProps) {
  const nook = useNook(options);
  return <NookFigure nook={nook} id={id} className={className} style={style} />;
}
