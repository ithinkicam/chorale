import { useEffect, useId, useRef, useState } from "react";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress";
import { Face } from "./face";
import type { Block, Parsed } from "./view-spec";

function Choice({ label, options }: { label: string; options: string[] }) {
  const [chosen, setChosen] = useState(-1);
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-2">{label}</legend>
      {options.map((option, i) => (
        <Button key={i} variant={chosen === i ? "default" : "outline"} aria-pressed={chosen === i}
          className="h-auto min-h-11 justify-start py-2 text-left whitespace-normal" onClick={() => setChosen(i)}>
          {option}
        </Button>
      ))}
    </fieldset>
  );
}

function Piece({ block }: { block: Block }) {
  const id = useId();
  switch (block.type) {
    case "text":
      return <p>{block.text}</p>;
    case "singer":
      return (
        <div className="flex items-center gap-3">
          <Face name={block.name} />
          <p className="min-w-0 text-muted-foreground"><strong className="text-accent">{block.name}</strong> {block.caption}</p>
        </div>
      );
    case "checklist":
      return (
        <fieldset className="flex min-w-0 flex-col">
          <legend className="mb-1">{block.label}</legend>
          {block.items.map((item, i) => (
            <label key={i} htmlFor={`${id}-${i}`} className="flex min-h-11 items-center gap-3">
              <Checkbox id={`${id}-${i}`} className="size-6" />
              <span className="min-w-0">{item}</span>
            </label>
          ))}
        </fieldset>
      );
    case "choice":
      return <Choice label={block.label} options={block.options} />;
    case "progress":
      return (
        <Progress value={block.value}>
          <ProgressLabel className="text-base">{block.label}</ProgressLabel>
          <ProgressValue className="text-base" />
        </Progress>
      );
  }
}

/** Shown beside the conversation and forgotten on close. Its answers go nowhere. */
export function SingerView({ parsed, onClose }: { parsed: Parsed; onClose: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [parsed]);
  return (
    <aside aria-labelledby="view-title" onKeyDown={(event) => event.key === "Escape" && onClose()}
      className="arrive max-h-[55%] shrink-0 overflow-y-auto border-t border-border p-2 min-[900px]:max-h-none min-[900px]:w-96 min-[900px]:border-t-0 min-[900px]:border-l">
      <Card className="text-base">
        <CardHeader className="flex items-start justify-between gap-2">
          <h2 id="view-title" ref={heading} tabIndex={-1} className="min-w-0 pt-2 text-base font-semibold">
            {parsed.ok ? parsed.view.title : "This view can’t be shown"}
          </h2>
          <Button variant="ghost" className="size-11 shrink-0" onClick={onClose}>
            <XIcon /><span className="sr-only">Close view</span>
          </Button>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          {parsed.ok ? (
            <>
              <p className="text-sm text-muted-foreground">Made by {parsed.view.by} for now. Nothing here is saved or sent.</p>
              {parsed.view.blocks.map((block, i) => <Piece key={`${parsed.view.title}-${i}`} block={block} />)}
            </>
          ) : (
            <p>{parsed.reason} The conversation is unchanged.</p>
          )}
        </CardContent>
      </Card>
    </aside>
  );
}
