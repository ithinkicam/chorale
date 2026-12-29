import { useMemo } from "react";
import { camiMarks, reactionDefs, reactionInks } from "../../../../../shared/choir/room/reaction-marks.js";
import { isCamiAuthor } from "../../../../../mobile/room/note.js";
import { Button } from "@/components/ui/button";
import type { Note } from "./hall";

const defs = reactionDefs as Record<string, { label: string; rows: string[] }>;
const inks = reactionInks as Record<string, string>;

function Mark({ mark }: { mark: string }) {
  const dots = useMemo(
    () => defs[mark]!.rows.flatMap((row, y) => [...row].map((ink, x) => inks[ink] && <rect key={`${x} ${y}`} x={x} y={y} width="1" height="1" fill={inks[ink]} />)),
    [mark],
  );
  return <svg viewBox="0 0 12 12" width="24" height="24" shapeRendering="crispEdges" aria-hidden="true" className="shrink-0">{dots}</svg>;
}

export const markLabel = (mark: string) => defs[mark]!.label;
export const herMark = (note?: Note) => note?.reactions.find(({ author }) => isCamiAuthor(author))?.mark ?? null;

/** Each one as a whole sentence, with no counts. */
export function Reactions({ note }: { note: Note }) {
  if (!note.reactions.length) return null;
  return (
    <ul aria-label="Reactions" className="flex flex-col gap-1">
      {note.reactions.map(({ mark, says, author }) => (
        <li key={author.key + mark} className="flex items-center gap-2 text-sm text-muted-foreground"><Mark mark={mark} /><span className="min-w-0">{author.name} {says}</span></li>
      ))}
    </ul>
  );
}

/** Cami's three. Pressing the one she has takes it back. */
export function Picker({ note, onPick }: { note: Note; onPick: (mark: string | null) => void }) {
  const mine = herMark(note);
  return (
    <div role="group" aria-label="Pick a reaction" data-slot="picker" className="grid gap-2">
      {camiMarks.map((mark) => (
        <Button key={mark} variant="outline" aria-pressed={mine === mark} onClick={() => onPick(mine === mark ? null : mark)}
          className="h-auto min-h-[48px] justify-start gap-3 text-left whitespace-normal aria-pressed:border-accent aria-pressed:bg-secondary">
          <Mark mark={mark} />{markLabel(mark)}
        </Button>
      ))}
    </div>
  );
}
