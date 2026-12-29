import { useLayoutEffect, useMemo, useRef } from "react";
import { picture } from "../../../../../return/page/pictures.js";

/** A project's drawing, or its first letter while it has none. */
export function Picture({ id, title }: { id: string; title: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const rows = useMemo(() => picture(id) as (string | null)[][] | null, [id]);
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || !rows) return;
    el.width = Math.max(...rows.map((row) => row.length));
    el.height = rows.length;
    const pen = el.getContext("2d")!;
    rows.forEach((row, y) => row.forEach((color, x) => {
      if (!color) return;
      pen.fillStyle = color;
      pen.fillRect(x, y, 1, 1);
    }));
  }, [rows]);
  return (
    <span aria-hidden="true" className="grid size-[3em] shrink-0 place-items-center">
      {rows ? <canvas ref={canvas} className="pixel max-h-full max-w-full" style={{ height: "3em" }} /> : <span className="text-[1.4em] leading-none text-accent">{[...title.trim()][0]?.toUpperCase()}</span>}
    </span>
  );
}
