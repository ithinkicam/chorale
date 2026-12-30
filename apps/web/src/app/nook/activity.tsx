import { useLayoutEffect, useRef } from "react";
import { brush, paintRows, inks } from "../../../../../mobile/attention/ledge.js";
import type { NookFrame } from "./types";

export type Stage = "home" | "working" | "asking" | "asleep";

// Draw from the same portrait as the seated singer. Coordinates are sprite pixels.
export function Actor({ frame, pose }: { frame: NookFrame; pose: Exclude<Stage, "home"> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!ctx || !canvas) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const box = brush(ctx);
    const skin = frame.skin ?? inks.fabric;
    const hand = (x: number, y: number) => {
      box(x, y, 7, 5, inks.ink);
      box(x + 1, y, 5, 4, skin);
    };
    paintRows(box, frame.rows.slice(0, pose === "asking" ? 25 : 41));
    if (pose === "asking") {
      hand(7, 23); hand(32, 23);
      box(43, 12, 3, 1, inks.pleat); box(44, 8, 1, 3, inks.pleat);
    } else if (pose === "working") {
      box(11, 33, 25, 14, inks.iris);
      box(12, 33, 23, 12, inks.fabric);
      for (let i = 0; i < 3; i++) box(16, 35 + 3*i, 10 - i, 1, inks.pleat);
      hand(8, 37);
      for (let i = 0; i < 12; i++) box(25+i, 40-i, 2, 2, i ? "#ffcc76" : inks.ink);
      hand(30, 33);
    } else {
      for (const x of [16, 28]) {
        box(x, 21, 2, 3, skin);
        box(x-1, 23, 4, 1, inks.ink);
      }
      box(6, 35, 35, 6, inks.pleat);
      box(9, 34, 29, 5, inks.shoe);
      hand(16, 32); hand(21, 32);
      for (const [x,y] of [[39,10],[45,3]]) {
        box(x,y,4,1,inks.pleat); box(x,y+4,4,1,inks.pleat);
        for (let i=1;i<4;i++) box(x+3-i,y+i,1,1,inks.pleat);
      }
    }
  }, [frame, pose]);
  return <canvas aria-hidden="true" ref={ref} data-actor={pose} width={50} height={pose === "asking" ? 28 : pose === "working" ? 48 : 41} />;
}
