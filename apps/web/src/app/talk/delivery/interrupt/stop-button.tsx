// Explicit Stop button shown only while the server confirms a working turn on a status-reporting harness.
import { SquareIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

export type StopButtonProps = {
  name: string;
  busy: boolean;
  handedCount?: number;
  onStop: () => void;
  onBeforeStop?: () => void;
  className?: string;
};

export function StopButton({ name, busy, handedCount = 0, onStop, onBeforeStop, className = "" }: StopButtonProps) {
  const handedNote =
    handedCount === 1
      ? `${name} already has a queued message and will read it when stopped.`
      : handedCount > 1
        ? `${name} already has ${handedCount} queued messages and will read them when stopped.`
        : "";
  return (
    <div className={`flex min-w-0 max-w-full flex-wrap items-center gap-2 ${className}`}>
      <Button
        type="button"
        variant="outline"
        disabled={busy}
        focusableWhenDisabled
        aria-label={handedNote ? `Stop ${name}. ${handedNote}` : `Stop ${name}`}
        className="h-auto min-h-[44px] min-w-[44px] shrink-0 gap-1.5 border-(--c-waiting) px-3 text-(--c-waiting) aria-disabled:opacity-50"
        onPointerDown={() => onBeforeStop?.()}
        onClick={() => {
          onBeforeStop?.();
          onStop();
        }}
      >
        <SquareIcon className="size-4 fill-current" aria-hidden="true" />
        <span>Stop</span>
      </Button>
      {handedNote && (
        <span data-slot="handed-warning" className="min-w-0 max-w-full break-words text-sm text-(--c-waiting)">
          {handedNote}
        </span>
      )}
    </div>
  );
}
