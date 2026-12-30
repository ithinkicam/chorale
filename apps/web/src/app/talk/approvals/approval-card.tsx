// Permission approval card and blocked-attention fallback using existing shadcn Card and Button primitives.
// Deliberately avoids TanStack AI / AI Elements binary Approve/Deny state because Herdr prompts carry 0..N arbitrary
// terminal-key choices, distinct press outcomes, and no streaming run graph.
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { APPROVAL_SETTLE_MS, lastingChoice, reasonText } from "./model.js";
import type { ApprovalRequest } from "./types";

export type ApprovalCardProps = {
  peek?: React.ReactNode;
  request: ApprovalRequest | null;
  blocked: boolean;
  stopped: boolean;
  closed: boolean;
  offline: boolean;
  name: string;
  busy: boolean;
  onChoose: (choice: number) => void;
  onBeforeAnswer?: () => void;
};

export function ApprovalCard({
  peek,
  request,
  blocked,
  stopped,
  closed,
  offline,
  name,
  busy,
  onChoose,
  onBeforeAnswer,
}: ApprovalCardProps) {
  const face = request ? `${request.id}:${request.answered}` : "";
  const [settledFace, setSettledFace] = useState("");
  useEffect(() => {
    if (!face) {
      setSettledFace("");
      return;
    }
    const timer = setTimeout(() => setSettledFace(face), APPROVAL_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [face]);
  const ready = !!face && settledFace === face;

  if (closed || stopped || offline) return null;

  if (request) {
    return (
      <div
        tabIndex={request.choices.length ? undefined : 0}
        className="max-h-[40cqh] shrink-0 overflow-y-auto px-2 pt-2"
      >
        {peek}
        <Card role="region" aria-label={`Request from ${name}`} size="sm" className="border border-(--c-waiting) ring-0">
          <CardHeader>
            <CardTitle className="wrap-anywhere">
              <h2>{request.heading}</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {request.text && <p className="text-base break-words whitespace-pre-wrap">{request.text}</p>}
            {!request.choices.length ? (
              <p className="text-sm text-muted-foreground">
                {request.answered ? "Already answered. If it’s still here, check Terminal." : reasonText(request.reason)}
              </p>
            ) : (
              <>
                {request.cut && (
                  <p className="text-sm text-muted-foreground">
                    Part of this request may be off the screen. Check Terminal if it looks cut short.
                  </p>
                )}
                <div className="flex flex-col gap-2">
                  {request.choices.map((label, index) => {
                    const lasting = lastingChoice(label);
                    return (
                      <Button
                        key={`${request.id}:${index}`}
                        type="button"
                        variant="outline"
                        disabled={busy || !ready}
                        focusableWhenDisabled
                        className={`h-auto min-h-[44px] w-full flex-col items-start justify-center gap-0.5 py-2 text-left whitespace-normal wrap-anywhere aria-disabled:opacity-50 ${lasting ? "border-(--c-waiting)" : ""}`}
                        onPointerDown={() => onBeforeAnswer?.()}
                        onClick={() => {
                          onBeforeAnswer?.();
                          onChoose(index);
                        }}
                      >
                        <span className="block w-full">{label}</span>
                        {lasting && <span className="block text-xs font-normal text-(--c-waiting)">Lasts beyond this request</span>}
                      </Button>
                    );
                  })}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!blocked) return null;

  return (
    <details className="mx-2 mt-2 max-h-[30cqh] shrink-0 overflow-y-auto rounded-lg border border-border bg-card px-3">
      <summary className="flex min-h-[44px] cursor-pointer items-center text-sm font-medium text-(--c-waiting)">
        {name} is waiting
      </summary>
      <p className="pb-2 text-sm text-muted-foreground">
        Couldn’t read a prompt right now, or phone approvals are off for this singer. Look in Terminal. Your words stay in the box.
      </p>
    </details>
  );
}
