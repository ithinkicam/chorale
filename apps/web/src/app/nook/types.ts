import type { CSSProperties, RefObject } from "react";

/** Pixel frame produced by mobile/attention/ledge.js scenes(). */
export type NookFrame = {
  hold: number;
  lift: number;
  rows: (string | null)[][];
  skin: string | null;
};

/** Delivery lifecycle event passed via props. Only confirmed/delivered trigger a look. */
export type DeliveryKind = "submitted" | "queued" | "confirmed" | "delivered";

export type DeliveryEvent = {
  id: string | number;
  kind: DeliveryKind;
};

/** Where the figure anchors relative to the composer or stacked footer rows. */
export type NookPlacement = "compose" | "footer";

/** Pixel-snapped geometry derived from mobile/attention/nook-art.js nookSize. */
export type NookMetrics = {
  width: number;
  height: number;
  feet: number;
  rise: number;
  clearance: number;
  ledgeBorder: number;
  scale: number;
};

export type UseNookOptions = {
  /** Agent face path such as api/faces/<id>-working-<robe>.svg, or null to unseat. */
  portrait: string | null;
  /** Maps a resting face path to a fetchable URL or data URL. Defaults to identity. */
  resolvePortrait?: (restingFace: string) => string | null;
  /** Scrollable thread container observed for short-viewport hysteresis and scroll end. */
  threadRef: RefObject<HTMLElement | null>;
  /** Optional composer container listened on for input events to end a look. */
  composeRef?: RefObject<HTMLElement | null>;
  /** Optional portrait image that glances when the singer cannot sit on the ledge. */
  fallbackPortraitRef?: RefObject<HTMLImageElement | null>;
  /** Latest delivery event; triggers a single look per event id on confirmed/delivered. */
  delivery?: DeliveryEvent | null;
  /** Disables the ledge figure and fallback glances while keeping layout clean. */
  wordsOnly?: boolean;
  /** Enables seating (e.g. writable conversation, transcript present, composer visible). */
  enabled?: boolean;
  /** Explicit follow state; when omitted, inferred from thread scroll position. */
  following?: boolean;
  /** Anchor mode: directly over the composer or above stacked footer rows. */
  placement?: NookPlacement;
  /** Horizontal offset in CSS pixels from the anchor edge. */
  left?: number;
  /** Notifies parent when the figure mounts or leaves the ledge. */
  onSeatedChange?: (seated: boolean) => void;
  /** Notifies parent when a look animation starts or ends. */
  onLookingChange?: (looking: boolean) => void;
};

export type UseNookResult = {
  frame?: NookFrame;
  foldedNote?: boolean;
  stage?: import("./activity").Stage;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  seated: boolean;
  looking: boolean;
  placement: NookPlacement;
  metrics: NookMetrics;
  style: CSSProperties;
  clearancePx: number;
  ledgeBorderPx: number;
  settle: () => void;
  acknowledge: (fallbackPortrait?: HTMLImageElement | null) => void;
};

export type NookFigureProps = {
  nook: UseNookResult;
  id?: string;
  className?: string;
  style?: CSSProperties;
};

export type NookProps = UseNookOptions & {
  id?: string;
  className?: string;
  style?: CSSProperties;
};
