// Guarded transcript photos for talk mode only. Fetches verified JPEG bytes over connect-src
// as `data:` URLs so the React route's `img-src data:` CSP remains unchanged.
import { useQuery } from "@tanstack/react-query";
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
  address: string;
  id: string;
  label: string;
  load: LoadTalkImage;
  onDenied?: () => void;
};

/** One size of one photo, tried again once by itself. It is let go as soon as nothing shows it. */
function useTalkPhoto(address: string, id: string, size: "small" | "large", load: LoadTalkImage, enabled: boolean) {
  const photo = useQuery({
    queryKey: ["talk-photo", address, id, size],
    queryFn: ({ signal }) => load(id, size, signal),
    enabled,
    networkMode: "always",
    staleTime: Infinity,
    gcTime: 0,
    retry: (failures, error) => failures < 1 && statusOf(error) !== 403 && !REFUSED_WORDS[statusOf(error)],
    retryDelay: 3000,
    refetchOnWindowFocus: false,
  });
  const status = photo.isFetching ? 0 : statusOf(photo.error);
  return {
    src: photo.data,
    failed: photo.isError && !photo.isFetching,
    denied: status === 403,
    why: status === 403 ? "not available" : (REFUSED_WORDS[status] ?? ""),
    again: () => void photo.refetch(),
  };
}

type ViewerProps = Omit<PictureProps, "onDenied"> & { small: string; onClose: () => void; onDenied: () => void };

/** There only while it is open, so closing it drops the large picture, loaded or not. */
function Viewer({ address, id, label, load, small, onClose, onDenied }: ViewerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const large = useTalkPhoto(address, id, "large", load, true);

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  useEffect(() => {
    if (large.denied) onDenied();
  }, [large.denied]);

  return (
    <dialog
      ref={dialogRef}
      className="chorale-photos-dialog"
      aria-label={label}
      onClose={onClose}
    >
      <div className="chorale-photos-dialog-bar">
        <p role="status">
          {large.src ? "" : !large.failed ? "Opening it larger…" : large.why ? `The larger picture is ${large.why}.` : "The larger picture didn’t load."}
        </p>
        {large.failed && !large.why && (
          <button type="button" className="chorale-photos-dialog-close" onClick={() => {
            // This button goes, and the keyboard needs somewhere to be.
            closeRef.current?.focus();
            large.again();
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
        <img src={large.src ?? small} alt={label} className="chorale-photos-dialog-img" />
      </div>
    </dialog>
  );
}

function TranscriptPicture({ address, id, label, load, onDenied }: PictureProps) {
  const [open, setOpen] = useState(false);
  const [near, setNear] = useState(false);
  const [refused, setRefused] = useState(false);
  const waitingRef = useRef<HTMLSpanElement>(null);
  const small = useTalkPhoto(address, id, "small", load, near);

  // The Mac draws two at a time, so a long conversation asks only for the ones on screen.
  useEffect(() => {
    if (near || !waitingRef.current) return;
    const watch = new IntersectionObserver((seen) => seen.some((entry) => entry.isIntersecting) && setNear(true));
    watch.observe(waitingRef.current);
    return () => watch.disconnect();
  }, [near]);

  useEffect(() => {
    if (small.denied) onDenied?.();
  }, [small.denied]);

  if (refused || (small.failed && small.why)) {
    return <span className="chorale-photos-gone">{`Image · ${small.why || "not available"}`}</span>;
  }

  if (small.failed) {
    return (
      <button type="button" className="chorale-photos-retry" aria-label={`${label}. It didn’t load. Try again`} onClick={(event) => {
          // This button goes too.
          event.currentTarget.closest<HTMLElement>("[data-slot=transcript-photos]")?.focus();
          small.again();
        }}>
        Image · didn’t load. Try again
      </button>
    );
  }

  if (!small.src) {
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
        <img src={small.src} alt="" className="chorale-photos-turn-img" />
      </button>
      {open && (
        <Viewer address={address} id={id} label={label} load={load} small={small.src} onClose={() => setOpen(false)}
          onDenied={() => {
            setRefused(true);
            onDenied?.();
          }} />
      )}
    </>
  );
}

type Props = {
  address: string;
  by: string;
  images: string[];
  load: LoadTalkImage;
  onDenied?: () => void;
};

export function TranscriptPhotos({ address, by, images, load, onDenied }: Props) {
  const valid = images.filter(isImageId);
  if (!valid.length) return null;
  const sentByCami = by === "Cami";
  return (
    <div
      data-slot="transcript-photos"
      tabIndex={-1}
      className={`chorale-photos-turn ${sentByCami ? "chorale-photos-turn-small" : ""}`}
    >
      {valid.map((id, index) => {
        const label = sentByCami ? `Image ${index + 1} you sent` : `Image from ${by}`;
        return <TranscriptPicture key={id} address={address} id={id} label={label} load={load} onDenied={onDenied} />;
      })}
    </div>
  );
}
