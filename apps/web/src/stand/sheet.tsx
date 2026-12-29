import { useLayoutEffect, useRef, type ReactNode, type SyntheticEvent } from "react";
import { cn } from "cn";

type Props = {
  title: string;
  onClose: () => void;
  /** While true, Escape waits: closing part way wouldn't stop what was asked. */
  busy?: boolean;
  /** Focus and scrolling go back to the title when this changes, as the sheet then shows something else. */
  page?: string;
  /** Only focus goes back when this changes, for when the button that had it has gone. */
  dropped?: number;
  /** What just happened, kept in sight however far down the reader is. */
  said: string;
  className?: string;
  bar?: ReactNode;
  children: ReactNode;
};

/** A native modal dialog: the page behind it is inert, Escape closes it and focus returns to what opened it. */
export function Sheet({ title, onClose, busy, page, dropped, said, className, bar, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null), heading = useRef<HTMLHeadingElement>(null), top = useRef<HTMLDivElement>(null);
  // Closed before it leaves the page, or the browser wouldn't put focus back.
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  // Before any page's own effect, which may want to scroll to a passage.
  useLayoutEffect(() => void (dialog.current!.scrollTop = 0), [page]);
  useLayoutEffect(() => heading.current!.focus({ preventScroll: true }), [page, dropped]);
  // At very large text a long line here could leave no room to scroll in. Then it is shown once, and scrolls away.
  useLayoutEffect(() => {
    const bar = top.current!, sheet = dialog.current!;
    bar.style.position = "";
    if (bar.offsetHeight < sheet.clientHeight * 0.4) return;
    bar.style.position = "static";
    if (said) sheet.scrollTop = 0;
  }, [said, page]);
  const cancel = (event: SyntheticEvent) => {
    event.preventDefault();
    if (!busy) onClose();
  };
  return (
    <dialog ref={dialog} aria-label={title} onCancel={cancel} 
      // The event comes a moment after closing, and StrictMode has opened the sheet again by then.
      onClose={(event) => event.currentTarget.open || onClose()}
      className={cn("@container arrive fixed m-auto max-h-[92dvh] w-full max-w-[720px] overflow-y-auto border border-accent bg-card text-base text-foreground backdrop:bg-black/60", className)}>
      <div ref={top} data-sheet-top className="sticky top-0 z-10 border-b border-border bg-card px-2 py-2 @min-[16rem]:px-4">
        <div className="flex min-h-11 flex-wrap items-center gap-2">
          <h2 ref={heading} tabIndex={-1} className="min-w-0 flex-1 basis-[5em] text-base font-semibold wrap-break-word @min-[16rem]:text-lg">{title}</h2>
          {bar}
        </div>
        <p role="status" className="empty:hidden">{said}</p>
      </div>
      {children}
    </dialog>
  );
}
