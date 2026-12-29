// Guarded transcript photos for talk mode only. Fetches verified JPEG bytes over connect-src
// as `data:` URLs so the React route's `img-src data:` CSP remains unchanged.
import { useEffect, useRef, useState } from "react";
import { isImageId } from "./encode.js";
import "./photos.css";

const REFUSED_WORDS: Record<number, string> = {
  404: "not available",
  413: "too large to show here",
  415: "too thin to show here",
  422: "damaged",
};

const statusOf = (error: unknown) => (error as { status?: number } | null)?.status ?? 0;

export type LoadTalkImage = (id: string, size: "small" | "large", signal: AbortSignal) => Promise<string>;

type PictureProps = {
  id: string;
  label: string;
  load: LoadTalkImage;
  onDenied?: () => void;
};

type PictureState =
  | { kind: "loading" }
  | { kind: "ready"; src: string }
  | { kind: "gone"; why: string }
  | { kind: "retry" };

function TranscriptPicture({ id, label, load, onDenied }: PictureProps) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<PictureState>({ kind: "loading" });
  const [open, setOpen] = useState(false);
  const [largeSrc, setLargeSrc] = useState<string | null>(null);
  const [largeTrouble, setLargeTrouble] = useState<{ why: string } | null>(null);
  const [largeAttempt, setLargeAttempt] = useState(0);
  const [near, setNear] = useState(false);
  const waitingRef = useRef<HTMLSpanElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const deniedRef = useRef(onDenied);
  deniedRef.current = onDenied;

  // The Mac draws two at a time, so a long conversation asks only for the ones on screen.
  useEffect(() => {
    if (near || !waitingRef.current) return;
    const watch = new IntersectionObserver((seen) => seen.some((entry) => entry.isIntersecting) && setNear(true));
    watch.observe(waitingRef.current);
    return () => watch.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near) return;
    if (!isImageId(id)) {
      setState({ kind: "gone", why: "not available" });
      return;
    }
    const controller = new AbortController();
    let retried = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setState({ kind: "loading" });

    const run = async () => {
      try {
        const src = await load(id, "small", controller.signal);
        if (!controller.signal.aborted) setState({ kind: "ready", src });
      } catch (error) {
        if (controller.signal.aborted) return;
        const status = statusOf(error);
        if (status === 403) {
          setOpen(false);
          setLargeSrc(null);
          setState({ kind: "gone", why: "not available" });
          deniedRef.current?.();
          return;
        }
        const why = REFUSED_WORDS[status];
        if (why) {
          setState({ kind: "gone", why });
          return;
        }
        if (!retried) {
          retried = true;
          timer = setTimeout(() => void run(), 3000);
          return;
        }
        setState({ kind: "retry" });
      }
    };
    void run();

    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [id, load, attempt, near]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!open) {
      if (dialog.open) dialog.close();
      setLargeSrc(null);
      return;
    }
    if (!dialog.open) dialog.showModal();
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    setLargeTrouble(null);
    const run = async (last: boolean) => {
      try {
        const src = await load(id, "large", controller.signal);
        if (!controller.signal.aborted) setLargeSrc(src);
      } catch (error) {
        if (controller.signal.aborted) return;
        const status = statusOf(error);
        if (status === 403) {
          setOpen(false);
          setLargeSrc(null);
          setState({ kind: "gone", why: "not available" });
          deniedRef.current?.();
        } else if (REFUSED_WORDS[status] || last) setLargeTrouble({ why: REFUSED_WORDS[status] ?? "" });
        else timer = setTimeout(() => void run(true), 3000);
      }
    };
    void run(false);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [open, id, load, largeAttempt]);

  if (state.kind === "gone") {
    return <span className="chorale-photos-gone">{`Image · ${state.why}`}</span>;
  }

  if (state.kind === "retry") {
    return (
      <button
        type="button"
        className="chorale-photos-retry"
        aria-label={`${label}. It didn’t load. Try again`}
        onClick={() => setAttempt((count) => count + 1)}
      >
        Image · didn’t load. Try again
      </button>
    );
  }

  if (state.kind === "loading") {
    return (
      <span ref={waitingRef} className="chorale-photos-waiting" aria-label={`${label}. Opening image`}>
        Opening image…
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        className="chorale-photos-open"
        aria-label={`${label}. Open it larger`}
        onClick={() => setOpen(true)}
      >
        <img src={state.src} alt="" className="chorale-photos-turn-img" />
      </button>
      <dialog
        ref={dialogRef}
        className="chorale-photos-dialog"
        aria-label={label}
        onClose={() => {
          setOpen(false);
          setLargeSrc(null);
        }}
      >
        <div className="chorale-photos-dialog-bar">
          <p role="status">
            {largeSrc ? "" : !largeTrouble ? "Opening it larger…" : largeTrouble.why ? `The larger picture is ${largeTrouble.why}.` : "The larger picture didn’t load."}
          </p>
          {largeTrouble && !largeTrouble.why && (
            <button type="button" className="chorale-photos-dialog-close" onClick={() => {
              // This button goes, and the keyboard needs somewhere to be.
              closeRef.current?.focus();
              setLargeAttempt((count) => count + 1);
            }}>
              Try again
            </button>
          )}
          <button
            type="button"
            ref={closeRef}
            className="chorale-photos-dialog-close"
            onClick={() => dialogRef.current?.close()}
          >
            Close
          </button>
        </div>
        <div className="chorale-photos-dialog-body">
          {open && <img src={largeSrc ?? state.src} alt={label} className="chorale-photos-dialog-img" />}
        </div>
      </dialog>
    </>
  );
}

type Props = {
  by: string;
  images: string[];
  load: LoadTalkImage;
  onDenied?: () => void;
};

export function TranscriptPhotos({ by, images, load, onDenied }: Props) {
  const valid = images.filter(isImageId);
  if (!valid.length) return null;
  const sentByCami = by === "Cami";
  return (
    <div
      data-slot="transcript-photos"
      className={`chorale-photos-turn ${sentByCami ? "chorale-photos-turn-small" : ""}`}
    >
      {valid.map((id, index) => {
        const label = sentByCami ? `Image ${index + 1} you sent` : `Image from ${by}`;
        return <TranscriptPicture key={id} id={id} label={label} load={load} onDenied={onDenied} />;
      })}
    </div>
  );
}
