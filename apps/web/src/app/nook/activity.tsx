import { useLayoutEffect, useRef } from "react";
import { book, brush, paintRows, inks } from "../../../../../mobile/attention/ledge.js";
import type { NookFrame } from "./types";

export type Stage = "home" | "working" | "asking" | "asleep";

// Draw from the same portrait as the seated singer. Coordinates are sprite pixels.
export function Actor({ frame, pose, tools = 0, listening = false }: { listening?: boolean; tools?: number; frame: NookFrame; pose: Exclude<Stage, "home"> }) {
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
      if (listening) {
        // Lift the eyes, keep a finger in the book and pause with the pencil up.
        for (const x of [16, 28]) {
          box(x, 20, 2, 4, skin);
          box(x + 1, 19, 2, 3, inks.ink);
        }
        box(28, 16, 4, 1, inks.ink);
        box(32, 17, 1, 1, inks.ink);
        book(box, skin);
        for (let i = 0; i < 15; i++) {
          const x = 33 + Math.floor(i * .85);
          box(x, 41 - i, 3, 1, inks.ink);
          box(x + 1, 41 - i, 2, 1, i < 2 ? inks.ink : "#ffcc76");
        }
        box(45, 25, 3, 3, inks.pink);
        hand(35, 34);
        return;
      }
      // A single gesture per change. Only the wrist moves with the pencil.
      const still = matchMedia("(prefers-reduced-motion: reduce)");
      const draw = (step: number) => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        paintRows(box, frame.rows.slice(0, 33));
        box(9, 33, 29, 7, inks.iris);
        box(10, 33, 27, 6, inks.fabric);
        if (!tools) {
          book(box, skin);
          // A leaf settling across the spine.
          if (step > 0 && step < 5) {
            const edge = 33 - step * 4;
            box(Math.min(edge, 23), 30, Math.abs(edge - 23), 2, inks.fabric);
            box(edge, 29, 1, 4, inks.pleat);
          }
          return;
        }
        box(10, 32, 27, 15, inks.iris);
        box(11, 32, 25, 13, inks.fabric);
        for (let i = 0; i < 2; i++) box(15, 35 + 3*i, 12 - i, 1, inks.pleat);
        hand(8, 37);
        const tip = 19 + step;
        box(15, 41, tip - 15, 1, inks.iris);
        for (let i = 0; i < 12; i++) box(tip+i-1, 41-i, 4, 3, inks.ink);
        for (let i = 1; i < 12; i++) box(tip+i, 41-i, 2, 2, "#ffcc76");
        box(tip+11, 30, 2, 2, inks.pink);
        hand(tip+4, 34);
      };
      draw(still.matches ? 6 : 0);
      if (still.matches) return;
      const timers = [90, 160, 230, 390, 460, 530].map((delay, i) =>
        window.setTimeout(() => draw(i+1), delay));
      return () => timers.forEach(id => clearTimeout(id));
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
  }, [frame, pose, tools, listening]);
  return <canvas aria-hidden="true" ref={ref} data-actor={pose} data-action={listening ? "listening" : pose === "working" ? tools ? "writing" : "reading" : pose} width={50} height={pose === "asking" ? 28 : pose === "working" ? 48 : 41} />;
}
