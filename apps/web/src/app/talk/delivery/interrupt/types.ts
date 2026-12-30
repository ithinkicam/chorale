export type InterruptState = {
  turn: number;
};

export type InterruptOutcome = "stopped" | "exited" | "still_working" | "unknown";

export type InterruptResult = {
  ok?: boolean;
  key?: "esc" | "ctrl+c" | null;
  outcome?: InterruptOutcome;
  held?: boolean;
};

export type OutgoingInterrupt = {
  key: string;
  draftKey: string;
  id: string;
  turn: number;
};
