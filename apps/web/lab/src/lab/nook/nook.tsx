import { cn } from "cn";
import { NOOK_TALL, NOOK_WIDE } from "./metrics";
import "./nook.css";
import type { NookFigureProps, NookProps } from "./types";
import { useNook } from "./use-nook";

/** Presentational canvas figure for callers that manage layout with useNook(). */
export function NookFigure({ nook, id, className, style }: NookFigureProps) {
  if (!nook.seated) return null;
  return (
    <canvas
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
  );
}

/** Reusable conversation ledge singer driven by portrait and delivery props. */
export function Nook({ id, className, style, ...options }: NookProps) {
  const nook = useNook(options);
  return <NookFigure nook={nook} id={id} className={className} style={style} />;
}
